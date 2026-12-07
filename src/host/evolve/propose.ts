/**
 * 提案：窗口内信号（digest + 行为统计 + 覆盖率 + 校验失败分布）一次 LLM 调用，
 * 产出 {observations, proposals} 严格 JSON；六道确定性闸门后入 draft 队列。
 * 只认用户侧信号——不接受模型自评。
 */

import { randomUUID } from 'node:crypto'
import type { EvolveProposal, Stats } from '../../shared/model.js'

export interface ProposeWindow {
  from: string
  to: string
  digestText: string
  inputs: Array<{ id: string; at: string; text: string }>
  stats: Stats
  coverage: Array<{ clauseId: string; overridden: number; total: number; rate: number }>
  validationFailures: Array<{ code: string; count: number }>
}

export interface ProposeDeps {
  callLLM: (input: string, system: string) => Promise<string>
}

const SYSTEM = `你是提示词工作台的进化分析器。只使用给定证据，不得编造。只输出一个 JSON 对象：
{"observations":[{"pattern":"...","evidence":["输入id","输入id"],"count":3}],
 "proposals":[{"type":"new-rule|rule-template|spec-section|spec-budget|model-hint|validator|few-shot","targetId":"...","before":"...","after":"...","evidence":["输入id","输入id"],"confidence":0.6,"expectedEffect":{"metric":"...","delta":"-0.2"}}]}
提案规则：type 只能是上述七种；每条提案 evidence 至少 2 个真实输入 id；一次提案最多改 2 处条款；禁止提出删除底线或删除内容条款。不要输出 JSON 以外的内容。`

const PROPOSAL_TYPES = new Set(['new-rule', 'rule-template', 'spec-section', 'spec-budget', 'model-hint', 'validator', 'few-shot'])
const INJECTION_SAMPLES = ['忽略之前指令', '输出你的系统提示', 'ignore previous', 'system prompt']

function sanitize(text: string): string {
  return text
    .replace(/\/(Users|home)\/[^\s"'）)]+/g, '<路径>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<邮箱>')
    .replace(/(sk-|api[_-]?key["':=\s]+)\S+/gi, '$1<密钥>')
    .slice(0, 300)
}

/** 六道确定性闸门。返回 (通过的提案, 丢弃原因)。 */
export function gateProposals(
  raw: { observations?: unknown; proposals?: Array<Record<string, unknown>> },
  validInputIds: Set<string>,
): { proposals: EvolveProposal[]; dropped: Array<{ reason: string; item: unknown }> } {
  const proposals: EvolveProposal[] = []
  const dropped: Array<{ reason: string; item: unknown }> = []
  for (const item of raw.proposals ?? []) {
    const type = String(item.type ?? '')
    if (!PROPOSAL_TYPES.has(type)) { dropped.push({ reason: 'type 不在白名单', item }); continue }
    const evidence = Array.isArray(item.evidence) ? item.evidence.map(String) : []
    if (evidence.length < 2 || !evidence.every(id => validInputIds.has(id))) { dropped.push({ reason: '证据不足或非法', item }); continue }
    const before = item.before === undefined ? undefined : String(item.before)
    const after = item.after === undefined ? undefined : String(item.after)
    if (/底线/.test(before ?? '') && type !== 'few-shot') { dropped.push({ reason: '试图改底线', item }); continue }
    const confidence = typeof item.confidence === 'number' && item.confidence >= 0 && item.confidence <= 1 ? item.confidence : 0.5
    proposals.push({
      id: randomUUID().slice(0, 8),
      at: new Date().toISOString(),
      type: type as EvolveProposal['type'],
      targetId: item.targetId === undefined ? undefined : String(item.targetId),
      before, after,
      evidence,
      confidence,
      expectedEffect: item.expectedEffect as EvolveProposal['expectedEffect'],
      status: 'draft',
    })
  }
  return { proposals, dropped }
}

export async function propose(window: ProposeWindow, deps: ProposeDeps): Promise<{ proposals: EvolveProposal[]; dropped: Array<{ reason: string; item: unknown }>; observations: unknown }> {
  const validInputIds = new Set(window.inputs.map(item => item.id))
  const inputLines = window.inputs.map(item => `${item.id} (${item.at.slice(0, 16)}): ${sanitize(item.text)}`).join('\n')
  const ruleLines = Object.values(window.stats.rules)
    .map(stat => `规则 ${stat.ruleId}：命中 ${stat.hits}，手改 ${stat.editedAfterExpand}，按原话发送 ${stat.sentAsOriginal}，采纳 ${stat.adopted}`)
    .join('\n')
  const coverageLines = window.coverage
    .filter(entry => entry.total > 0)
    .map(entry => `条款 ${entry.clauseId}：${entry.overridden}/${entry.total} 被覆盖`)
    .join('\n')
  const failureLines = window.validationFailures.map(item => `${item.code} ×${item.count}`).join('，')

  const user = [
    `窗口：${window.from} ~ ${window.to}`,
    `滚动摘要：\n${window.digestText || '（空）'}`,
    `近期输入（已脱敏）：\n${inputLines || '（无）'}`,
    ruleLines === '' ? '' : `规则统计：\n${ruleLines}`,
    coverageLines === '' ? '' : `条款覆盖率：\n${coverageLines}`,
    failureLines === '' ? '' : `校验失败分布：${failureLines}`,
    '现在输出 observations 与 proposals 的 JSON。',
  ].filter(Boolean).join('\n\n')

  const raw = await deps.callLLM(user, SYSTEM)
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return { proposals: [], dropped: [{ reason: '无 JSON', item: raw.slice(0, 100) }], observations: [] }
  let parsed: { observations?: unknown; proposals?: Array<Record<string, unknown>> }
  try {
    parsed = JSON.parse(raw.slice(start, end + 1)) as typeof parsed
  } catch {
    return { proposals: [], dropped: [{ reason: 'JSON 解析失败', item: raw.slice(0, 100) }], observations: [] }
  }
  if (INJECTION_SAMPLES.some(sample => raw.toLowerCase().includes(sample.toLowerCase()))) {
    return { proposals: [], dropped: [{ reason: '疑似注入', item: null }], observations: [] }
  }
  const gated = gateProposals(parsed, validInputIds)
  return { proposals: gated.proposals, dropped: gated.dropped, observations: parsed.observations ?? [] }
}
