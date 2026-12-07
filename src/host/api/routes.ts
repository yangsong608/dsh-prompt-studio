/**
 * 路由分派：全部走 guard；错误归一为 {error, message?}。
 * 编排：normalize → match → resolve → compose → override → LLM → validate → record → (refill)。
 */

import { randomUUID } from 'node:crypto'
import type { OptimizeRequest, OverrideRecord, Spec } from '../../shared/model.js'
import { API_PREFIX } from '../../shared/model.js'
import { buildIndex, matchInput } from '../match/engine.js'
import { interpolate, restAfterTrigger } from '../match/vars.js'
import { composeSystem, detectOverridesFromDraft } from '../compose/composer.js'
import { validateOutput } from '../validate/conformance.js'
import { canRefill, buildRefillMessage } from '../validate/refill.js'
import { draftDomain } from '../generate/bootstrap.js'
import { propose } from '../evolve/propose.js'
import type { Registry } from '../registry/resolve.js'
import type { RecordsStore } from '../store/records.js'
import type { DigestStore } from '../evolve/digest.js'
import type { EvolveScheduler } from '../evolve/scheduler.js'
import { checkGuard } from './guard.js'

export interface Req { url?: string; method?: string; headers?: Record<string, unknown>; on: (event: string, cb: (chunk?: Buffer) => void) => unknown }
export interface Res { writeHead: (code: number, headers: Record<string, string>) => void; end: (body?: string) => void }

export interface RouteServices {
  personalDir: string
  directory: {
    get(force?: boolean): Promise<{
      ok: boolean
      all: Set<string>
      main: Set<string>
      sessionWorkspace: Map<string, string>
      sessionCwd: Map<string, string>
      at: number
    }>
  }
  titles: { resolve(sessionIds: string[], limit?: number, concurrency?: number): Promise<number> }
  registry: Registry
  records: RecordsStore
  digests: DigestStore
  scheduler: EvolveScheduler
  optimize: (request: OptimizeRequest, history: unknown[], composed: { system: string; used: unknown; reason: string }) => Promise<{ result: { optimized: string; rationale: string; assumptions: string[]; questions: string[]; rubric: Record<string, string>; usedHistory: string[]; composed?: unknown }; usedRoute: { provider: string; model: string } }>
  submit: (sessionId: string, text: string) => Promise<{ ok: boolean; reason?: string }>
  callLLM: (input: string, system: string, sessionId?: string) => Promise<string>
  model: { provider: string; model: string }
  log: (message: string) => void
}

/** 会话名：session/title 事件 → 首条用户消息首行 → id 前缀。 */
function sessionLabel(
  sessionId: string,
  entry: { firstUserText?: string },
  records: { getTitle(sessionId: string): string | undefined },
): string {
  const fromEvent = records.getTitle(sessionId)
  if (fromEvent !== undefined) return fromEvent
  const raw = entry.firstUserText
  if (raw !== undefined) {
    const stripped = raw
      .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
      .replace(/<[^>]{1,40}>[\s\S]*?<\/[^>]{1,40}>/g, '')
      .trim()
    const lines = stripped.split('\n').map(text => text.trim()).filter(text => text !== '' && !text.startsWith('<'))
    // 跳过「【角色 · 职能】」这类频道头，取真正的任务描述
    const isChannel = (text: string): boolean => /^[【\[][^】\]]{2,30}[】\]]$/.test(text)
    const task = lines.find(text => !isChannel(text) && text.length >= 4)
    const channel = lines.find(isChannel)
    const picked = task !== undefined && task !== '' ? task : channel
    if (picked !== undefined) {
      const text = picked.replace(/^[#>*\-\s]+/, '').replace(/[。，,、;；:：]+$/, '')
      return text.length > 36 ? `${text.slice(0, 36)}…` : text
    }
  }
  return sessionId.slice(0, 8)
}

function send(res: Res, code: number, payload: unknown): void {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(payload))
}

function readBody(req: Req): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk?: Buffer) => {
      if (chunk === undefined) return
      size += chunk.length
      if (size > 1_048_576) { reject(new Error('body too large')); return }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw.trim() === '') return resolve({})
      try { resolve(JSON.parse(raw)) } catch (cause) { reject(new Error(`bad json: ${String(cause)}`)) }
    })
    req.on('error', (error?: unknown) => reject(error instanceof Error ? error : new Error(String(error))))
  })
}

function pickSpec(services: RouteServices, query: { kind?: string; domain?: string; text?: string; specIds?: string[] }): Spec | undefined {
  if (query.specIds !== undefined && query.specIds.length > 0) {
    for (const id of query.specIds) {
      const spec = services.registry.getSpec(id)
      if (spec !== undefined) return spec
    }
  }
  const pool = services.registry.listSpecs(query.domain)
  if (query.kind !== undefined && query.kind !== '') {
    const target = query.kind.toLowerCase().replace(/\s+/g, '')
    const found = pool.find(spec =>
      spec.id.toLowerCase() === target
      || spec.title.replace(/\s+/g, '').toLowerCase() === target
      || spec.aliases.some(alias => alias.toLowerCase().replace(/\s+/g, '') === target))
    if (found !== undefined) return found
  }
  if (query.text !== undefined && query.text.trim() !== '') {
    const text = query.text.toLowerCase()
    let best: { spec: Spec; score: number } | undefined
    for (const spec of pool) {
      let score = 0
      for (const alias of spec.aliases) if (text.includes(alias.toLowerCase())) score += 3
      if (text.includes(spec.title.toLowerCase())) score += 3
      if (best === undefined || score > best.score) best = { spec, score }
    }
    if (best !== undefined && best.score > 0) return best.spec
  }
  return pool[0]
}

export function createRouteHandler(services: RouteServices) {
  return async function handler(req: Req, res: Res): Promise<void> {
    const denied = checkGuard(req)
    if (denied !== null) {
      send(res, 403, { error: 'forbidden', reason: denied })
      return
    }
    const url = new URL(req.url ?? '/', 'http://dsh.internal')
    const path = url.pathname.slice(API_PREFIX.length) || '/'
    const method = (req.method ?? 'GET').toUpperCase()
    try {
      if (method === 'GET' && (path === '/state' || path === '/')) {
        const prompts = services.records.listPrompts()
        interface SessionAgg { lastAt: string; userCount: number; systemCount: number; firstUserText?: string; firstUserAt?: string; firstUserHuman?: boolean }
        const sessions = new Map<string, SessionAgg>()
        for (const record of prompts) {
          if (record.sessionId === undefined) continue
          const entry: SessionAgg = sessions.get(record.sessionId) ?? { lastAt: record.at, userCount: 0, systemCount: 0 }
          if (record.at > entry.lastAt) entry.lastAt = record.at
          if (record.surface === 'user' || record.surface === 'user-draft') entry.userCount += 1
          if (record.surface === 'system') entry.systemCount += 1
          // 标题兜底素材：优先真人输入（meta.source === 'user'），其次是注入消息
          if (record.surface === 'user') {
            const kind = typeof record.meta?.source === 'string' ? record.meta.source : ''
            const human = kind === 'user' || kind === ''
            const currentHuman = entry.firstUserHuman === true
            const better = human && !currentHuman
            const earlier = entry.firstUserAt !== undefined && record.at < entry.firstUserAt
            if (entry.firstUserAt === undefined || better || (earlier && human === currentHuman)) {
              entry.firstUserAt = record.at
              entry.firstUserText = record.text
              entry.firstUserHuman = human
            }
          }
          sessions.set(record.sessionId, entry)
        }
        const armed: Record<string, boolean> = {}
        for (const sessionId of sessions.keys()) armed[sessionId] = services.records.isArmed(sessionId)

        // 与 DSH 真实会话库对账：删除的会话不再出现在选择器里
        const force = url.searchParams.get('refresh') === '1'
        const directory = await services.directory.get(force)
        let stale = 0
        let hiddenSubagent = 0
        const visible = [...sessions.entries()].filter(([sessionId]) => {
          if (!directory.ok) return true
          if (directory.main.has(sessionId)) return true
          if (directory.all.has(sessionId)) { hiddenSubagent += 1 } else { stale += 1 }
          return false
        })

        const visibleIds = visible.map(([sessionId]) => sessionId)
        // 手动刷新时同步补全标题（用户愿意等）；自动轮询时后台渐进补全
        if (force) await services.titles.resolve(visibleIds, 200, 6)
        else void services.titles.resolve(visibleIds, 8, 4)
        // 解析之后统计，数字才是响应发出时的真实待办量
        const pendingTitles = visibleIds.filter(sessionId => services.records.getTitle(sessionId) === undefined).length

        send(res, 200, {
          version: 1,
          directory: { ok: directory.ok, total: directory.all.size, at: directory.at, stale, hiddenSubagent, pendingTitles },
          sessions: visible.map(([sessionId, entry]) => ({
            sessionId,
            title: sessionLabel(sessionId, entry, services.records),
            titleSource: services.records.getTitle(sessionId) !== undefined
              ? 'event'
              : entry.firstUserText === undefined ? 'id' : 'excerpt',
            workspace: directory.sessionWorkspace.get(sessionId),
            cwd: directory.sessionCwd.get(sessionId),
            lastAt: entry.lastAt,
            userCount: entry.userCount,
            systemCount: entry.systemCount,
          })).sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)),
          records: prompts.slice(0, 500),
          outputs: services.records.listOutputs().slice(0, 200),
          armed,
          stats: {
            records: prompts.length,
            outputs: services.records.listOutputs().length,
            sessions: sessions.size,
            chars: prompts.reduce((sum, record) => sum + record.chars, 0),
          },
          proposals: services.records.listProposals(),
          coverage: services.records.coverage(),
        })
        return
      }
      if (method === 'GET' && path === '/specs') {
        send(res, 200, { specs: services.registry.listSpecs(url.searchParams.get('domain') ?? undefined) })
        return
      }
      if (method === 'GET' && path === '/rules') {
        send(res, 200, { rules: services.registry.listRules(url.searchParams.get('domain') ?? undefined) })
        return
      }
      if (method === 'GET' && path === '/domains') {
        send(res, 200, { domains: services.registry.listDomains() })
        return
      }
      if (method === 'GET' && path === '/proposals') {
        send(res, 200, { proposals: services.records.listProposals(), coverage: services.records.coverage() })
        return
      }
      if (method === 'GET' && path === '/report') {
        const outputs = services.records.listOutputs()
        const groups = new Map<string, { specId: string; model: string; count: number; passed: number; missing: Record<string, number> }>()
        for (const output of outputs) {
          const key = `${output.specId}@${output.specVersion}|${output.model.provider}/${output.model.model}`
          const entry = groups.get(key) ?? { specId: output.specId, model: `${output.model.provider}/${output.model.model}`, count: 0, passed: 0, missing: {} }
          entry.count += 1
          if (output.validation.passed) entry.passed += 1
          for (const failure of output.validation.failures) {
            if (failure.code === 'missing-section') {
              const section = failure.message.replace('缺少必填章节「', '').replace('」', '')
              entry.missing[section] = (entry.missing[section] ?? 0) + 1
            }
          }
          groups.set(key, entry)
        }
        send(res, 200, { groups: [...groups.values()] })
        return
      }
      send(res, 404, { error: 'not_found', path })
    } catch (cause) {
      services.log(`${method} ${path} 失败：${String(cause)}`)
      send(res, 500, { error: 'internal', message: String((cause as Error)?.message ?? cause) })
    }
  }
}
