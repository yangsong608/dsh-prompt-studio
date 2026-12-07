/**
 * 数据存储：提示词采集记录（library.json）、产出（outputs.jsonl）、
 * 覆盖事件（overrides.jsonl）、统计（stats.json）、提案（proposals.json）、
 * 摘要（digests.json）、调度状态（state/scheduler.json）。
 *
 * 双写约定：overrides.jsonl 是平铺事件流（聚合真源），OutputRecord.overrides 是快照。
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  EvolveProposal, OutputRecord, OverrideRecord, PromptRecord, RollingDigest, RuleStat, Stats,
} from '../../shared/model.js'
import { atomicWrite, createDebouncer, textHash } from '../util.js'

export function dataDir(): string {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  return join(home, 'prompt-studio')
}

export { textHash }

const MAX_PROMPT_RECORDS = 20_000
const MAX_OUTPUTS = 20_000

interface LibraryFile {
  version: 1
  records: Record<string, PromptRecord>
  armed: Record<string, boolean>
  /** sessionId → 标题（来自 session/title 事件，含 DSH 的 fallback 生成） */
  titles: Record<string, string>
  createdAt: string
}

export class RecordsStore {
  readonly dir: string
  private readonly file: string
  private library: LibraryFile
  private outputs: OutputRecord[] = []
  private overridesCount: Record<string, number> = {}
  private stats: Stats = { rules: {}, coverage: {}, ambiguousPicks: {} }
  private proposals: EvolveProposal[] = []
  private digests: RollingDigest[] = []
  private saveLibrary: ReturnType<typeof createDebouncer>
  private saveStats: ReturnType<typeof createDebouncer>

  constructor(dir = dataDir()) {
    this.dir = dir
    this.file = join(dir, 'library.json')
    this.library = this.loadLibrary()
    this.loadOutputs()
    this.loadStats()
    this.loadProposals()
    this.loadDigests()
    this.saveLibrary = createDebouncer(() => this.flushLibrary())
    this.saveStats = createDebouncer(() => this.flushStats())
  }

  /* ---------------- 提示词采集记录（v1 兼容接口） ---------------- */

  private loadLibrary(): LibraryFile {
    const empty: LibraryFile = { version: 1, records: {}, armed: {}, titles: {}, createdAt: new Date().toISOString() }
    if (!existsSync(this.file)) return empty
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<LibraryFile>
      if (parsed.version !== 1 || parsed.records === undefined) return empty
      return {
        version: 1,
        records: parsed.records,
        armed: parsed.armed ?? {},
        titles: parsed.titles ?? {},
        createdAt: parsed.createdAt ?? empty.createdAt,
      }
    } catch (cause) {
      console.warn(`[prompt-studio] library.json 读取失败，按空库启动：${String(cause)}`)
      return empty
    }
  }

  private flushLibrary(): void {
    try {
      atomicWrite(this.file, JSON.stringify(this.library))
    } catch (cause) {
      console.warn(`[prompt-studio] library.json 写入失败：${String(cause)}`)
    }
  }

  put(record: PromptRecord): boolean {
    if (this.library.records[record.id] !== undefined) return false
    this.library.records[record.id] = record
    this.trimLibrary()
    this.saveLibrary.schedule()
    return true
  }

  private trimLibrary(): void {
    const ids = Object.keys(this.library.records)
    if (ids.length <= MAX_PROMPT_RECORDS) return
    ids.sort((a, b) => (this.library.records[a]!.at < this.library.records[b]!.at ? -1 : 1))
    for (const id of ids.slice(0, ids.length - MAX_PROMPT_RECORDS)) delete this.library.records[id]
  }

  patchRecord(id: string, patch: Partial<PromptRecord>): PromptRecord | undefined {
    const current = this.library.records[id]
    if (current === undefined) return undefined
    const next = { ...current, ...patch }
    this.library.records[id] = next
    this.saveLibrary.schedule()
    return next
  }

  removeRecord(id: string): boolean {
    if (this.library.records[id] === undefined) return false
    delete this.library.records[id]
    this.saveLibrary.schedule()
    return true
  }

  isArmed(sessionId: string): boolean {
    return this.library.armed[sessionId] === true
  }

  setArmed(sessionId: string, armed: boolean): void {
    this.library.armed[sessionId] = armed
    this.saveLibrary.schedule()
  }

  setTitle(sessionId: string, title: string): void {
    const cleaned = title.replace(/\s+/g, ' ').trim()
    if (cleaned === '' || this.library.titles[sessionId] === cleaned) return
    this.library.titles[sessionId] = cleaned.slice(0, 120)
    this.saveLibrary.schedule()
  }

  getTitle(sessionId: string): string | undefined {
    return this.library.titles[sessionId]
  }

  listPrompts(): PromptRecord[] {
    return Object.values(this.library.records).sort((a, b) => (a.at < b.at ? 1 : -1))
  }

  /* ---------------- 产出与覆盖 ---------------- */

  private loadOutputs(): void {
    const file = join(this.dir, 'outputs.jsonl')
    if (!existsSync(file)) return
    try {
      const lines = readFileSync(file, 'utf8').split('\n').filter(line => line.trim() !== '')
      this.outputs = lines.map(line => JSON.parse(line) as OutputRecord)
    } catch (cause) {
      console.warn(`[prompt-studio] outputs.jsonl 读取失败：${String(cause)}`)
    }
  }

  private appendLine(file: string, value: unknown): void {
    const lines = existsSync(file) ? readFileSync(file, 'utf8') : ''
    atomicWrite(file, `${lines}${lines.endsWith('\n') || lines === '' ? '' : '\n'}${JSON.stringify(value)}\n`)
  }

  addOutput(record: OutputRecord): void {
    this.outputs.push(record)
    if (this.outputs.length > MAX_OUTPUTS) this.outputs = this.outputs.slice(-MAX_OUTPUTS)
    this.appendLine(join(this.dir, 'outputs.jsonl'), record)
  }

  updateOutput(id: string, patch: Partial<OutputRecord>): OutputRecord | undefined {
    const current = this.outputs.find(record => record.id === id)
    if (current === undefined) return undefined
    Object.assign(current, patch)
    this.rewriteOutputs()
    return current
  }

  findOutput(id: string): OutputRecord | undefined {
    return this.outputs.find(record => record.id === id)
  }

  listOutputs(): OutputRecord[] {
    return [...this.outputs].sort((a, b) => (a.at < b.at ? 1 : -1))
  }

  private rewriteOutputs(): void {
    atomicWrite(join(this.dir, 'outputs.jsonl'), this.outputs.map(record => JSON.stringify(record)).join('\n') + '\n')
  }

  addOverrideEvent(record: OverrideRecord): void {
    this.appendLine(join(this.dir, 'overrides.jsonl'), record)
    for (const clause of record.clauses) {
      this.overridesCount[clause] = (this.overridesCount[clause] ?? 0) + 1
      const entry = this.stats.coverage[clause] ?? { clauseId: clause, overridden: 0, total: 0 }
      entry.overridden += 1
      this.stats.coverage[clause] = entry
    }
    this.saveStats.schedule()
  }

  markCoverageSeen(clauses: string[]): void {
    for (const clause of clauses) {
      const entry = this.stats.coverage[clause] ?? { clauseId: clause, overridden: 0, total: 0 }
      entry.total += 1
      this.stats.coverage[clause] = entry
    }
    this.saveStats.schedule()
  }

  coverage(): Array<{ clauseId: string; overridden: number; total: number; rate: number }> {
    return Object.values(this.stats.coverage).map(entry => ({
      ...entry,
      rate: entry.total === 0 ? 0 : entry.overridden / entry.total,
    }))
  }

  /* ---------------- 规则统计 ---------------- */

  ruleStat(ruleId: string): RuleStat {
    return this.stats.rules[ruleId] ?? {
      ruleId, hits: 0, editedAfterExpand: 0, sentAsOriginal: 0, adopted: 0, lastAt: '',
    }
  }

  bumpRule(ruleId: string, field: 'hits' | 'editedAfterExpand' | 'sentAsOriginal' | 'adopted'): void {
    const stat = this.ruleStat(ruleId)
    stat[field] += 1
    stat.lastAt = new Date().toISOString()
    this.stats.rules[ruleId] = stat
    this.saveStats.schedule()
  }

  bumpAmbiguousPick(ruleId: string): void {
    this.stats.ambiguousPicks[ruleId] = (this.stats.ambiguousPicks[ruleId] ?? 0) + 1
    this.saveStats.schedule()
  }

  getStats(): Stats {
    return JSON.parse(JSON.stringify(this.stats)) as Stats
  }

  private loadStats(): void {
    const file = join(this.dir, 'stats.json')
    if (!existsSync(file)) return
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Stats
      this.stats = {
        rules: parsed.rules ?? {}, coverage: parsed.coverage ?? {}, ambiguousPicks: parsed.ambiguousPicks ?? {},
      }
    } catch (cause) {
      console.warn(`[prompt-studio] stats.json 读取失败：${String(cause)}`)
    }
  }

  private flushStats(): void {
    try {
      atomicWrite(join(this.dir, 'stats.json'), JSON.stringify(this.stats, null, 2))
    } catch (cause) {
      console.warn(`[prompt-studio] stats.json 写入失败：${String(cause)}`)
    }
  }

  /* ---------------- 提案与摘要 ---------------- */

  loadProposals(): void {
    const file = join(this.dir, 'proposals.json')
    if (!existsSync(file)) return
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { proposals?: EvolveProposal[] }
      this.proposals = Array.isArray(parsed.proposals) ? parsed.proposals : []
    } catch (cause) {
      console.warn(`[prompt-studio] proposals.json 读取失败：${String(cause)}`)
    }
  }

  listProposals(): EvolveProposal[] {
    return [...this.proposals]
  }

  addProposal(proposal: EvolveProposal): void {
    this.proposals.push(proposal)
    this.flushProposals()
  }

  updateProposal(id: string, patch: Partial<EvolveProposal>): EvolveProposal | undefined {
    const current = this.proposals.find(item => item.id === id)
    if (current === undefined) return undefined
    Object.assign(current, patch)
    this.flushProposals()
    return current
  }

  findProposalByContent(type: string, targetId: string | undefined, before: string | undefined, after: string | undefined): EvolveProposal | undefined {
    return this.proposals.find(item => item.type === type && item.targetId === targetId && item.before === before && item.after === after)
  }

  private flushProposals(): void {
    try {
      atomicWrite(join(this.dir, 'proposals.json'), JSON.stringify({ version: 1, proposals: this.proposals }, null, 2))
    } catch (cause) {
      console.warn(`[prompt-studio] proposals.json 写入失败：${String(cause)}`)
    }
  }

  loadDigests(): void {
    const file = join(this.dir, 'digests.json')
    if (!existsSync(file)) return
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { digests?: RollingDigest[] }
      this.digests = Array.isArray(parsed.digests) ? parsed.digests : []
    } catch (cause) {
      console.warn(`[prompt-studio] digests.json 读取失败：${String(cause)}`)
    }
  }

  getDigest(kind: 'domain' | 'session', id: string): RollingDigest | undefined {
    return this.digests.find(item => item.scope.kind === kind && item.scope.id === id)
  }

  putDigest(digest: RollingDigest): void {
    const index = this.digests.findIndex(item => item.scope.kind === digest.scope.kind && item.scope.id === digest.scope.id)
    if (index >= 0) this.digests[index] = digest
    else this.digests.push(digest)
    try {
      atomicWrite(join(this.dir, 'digests.json'), JSON.stringify({ version: 1, digests: this.digests }, null, 2))
    } catch (cause) {
      console.warn(`[prompt-studio] digests.json 写入失败：${String(cause)}`)
    }
  }

  clearDigests(): void {
    this.digests = []
    try {
      atomicWrite(join(this.dir, 'digests.json'), JSON.stringify({ version: 1, digests: [] }, null, 2))
    } catch { /* 忽略 */ }
  }
}
