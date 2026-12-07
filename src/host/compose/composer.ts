/**
 * 五段式装配：底线 → 规范正文 → 硬约束 → 模型适配 → 输出契约（+P3 few-shot）。
 * 确定性：同一键的装配结果逐字节一致——不读时间/随机/会话状态。
 */

import { createHash } from 'node:crypto'
import type { AssetSource, Spec } from '../../shared/model.js'
import { BASE_DOCTRINE, OUTPUT_CONTRACT } from '../../shared/doctrine.js'
import { applyOverrides, detectOverrideIntent } from './override.js'
import type { OverrideRecord } from '../../shared/model.js'

export interface ComposeOptions {
  spec: Spec
  specSource: AssetSource
  model?: string
  mode?: 'normal' | 'slim' | 'expand'
  ruleId?: string
  overrides?: OverrideRecord[]
  fewShot?: Array<{ id: string; text: string }>
}

export interface Composed {
  system: string
  used: { id: string; title: string; version: number; source: AssetSource }
  reason: string
  notice: string
  overridden: string[]
  trimmed: string[]
  overrideHash: string
}

const TOKEN_BUDGET = 1500

/** 粗估 token：CJK 1 字 ≈ 1.2 token，其余 3 字符 ≈ 1 token。 */
function estimateTokens(text: string): number {
  let cjk = 0
  let other = 0
  for (const char of text) {
    if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(char)) cjk++
    else other++
  }
  return Math.ceil(cjk * 1.2 + other / 3)
}

function cacheKey(options: ComposeOptions, overrideHash: string): string {
  return createHash('sha256').update([
    options.spec.id, String(options.spec.version), options.specSource,
    options.model ?? '', options.mode ?? 'normal', options.ruleId ?? '', overrideHash,
    (options.fewShot ?? []).map(entry => entry.id).join(','),
  ].join('|')).digest('hex')
}

const cache = new Map<string, Composed>()

export function composeSystem(options: ComposeOptions): Composed {
  const overrideRecords = options.overrides ?? []
  const overrideHash = createHash('sha256')
    .update(JSON.stringify(overrideRecords.map(record => [record.source, record.clauses, record.reason])))
    .digest('hex')
    .slice(0, 16)
  const key = cacheKey(options, overrideHash)
  const cached = cache.get(key)
  if (cached !== undefined) return cached

  const compiled = applyOverrides(options.spec, overrideRecords)
  const trimmed: string[] = []
  const model = (options.model ?? '').toLowerCase()

  // ② 规范正文
  const sectionLines = compiled.sections.map((section, index) => {
    const marks = [section.required === true ? '必填' : '可选', section.budget].filter(Boolean).join('，')
    return `${index + 1}. **${section.title}**（${marks}）：${section.guidance}`
  })

  // ③ 硬约束
  const constraintLines: string[] = []
  for (const rule of compiled.formRules) constraintLines.push(`- ${rule}`)
  for (const rule of compiled.contentRules) constraintLines.push(`- ${rule}`)

  // ④ 模型适配
  const hintLines: string[] = []
  for (const hint of options.spec.modelHints ?? []) {
    const needle = hint.match.trim().toLowerCase()
    if (needle === '' || model.includes(needle)) hintLines.push(`- ${hint.hint}`)
  }

  // 组装
  const parts: string[] = [BASE_DOCTRINE]
  parts.push([
    `## 规范：${options.spec.title}（${options.spec.id} v${options.spec.version}）`,
    options.spec.summary,
    '### 必须包含的章节',
    sectionLines.join('\n'),
    '### 硬约束',
    constraintLines.join('\n'),
  ].join('\n'))
  if (hintLines.length > 0) parts.push(`## 当前模型需要注意\n${hintLines.join('\n')}`)
  if (options.fewShot !== undefined && options.fewShot.length > 0) {
    parts.push([
      '## 参考示例（你本人认可的历史产出，模仿其结构与口径，不要照抄内容）',
      ...options.fewShot.map(entry => `<example id="${entry.id}">\n${entry.text.slice(0, 1200)}\n</example>`),
    ].join('\n'))
  }
  parts.push(OUTPUT_CONTRACT)

  let system = parts.join('\n\n')

  // 预算裁剪：可选 form 章节 guidance → modelHints → summary；必填/contentRules/底线永不裁
  if (estimateTokens(system) > TOKEN_BUDGET) {
    const lines = sectionLines
    for (let index = 0; index < compiled.sections.length && estimateTokens(system) > TOKEN_BUDGET; index++) {
      const section = compiled.sections[index]!
      if (section.required === true) continue
      const original = lines[index]!
      lines[index] = original.split('：')[0] + '：按该节主题简要说明。'
      trimmed.push(`section:${index} guidance`)
    }
    parts[1] = [
      `## 规范：${options.spec.title}（${options.spec.id} v${options.spec.version}）`,
      options.spec.summary,
      '### 必须包含的章节',
      lines.join('\n'),
      '### 硬约束',
      constraintLines.join('\n'),
    ].join('\n')
    system = parts.join('\n\n')
  }
  if (estimateTokens(system) > TOKEN_BUDGET && hintLines.length > 0) {
    parts.splice(parts.findIndex(part => part.startsWith('## 当前模型需要注意')), 1)
    trimmed.push('modelHints')
    system = parts.join('\n\n')
  }
  if (estimateTokens(system) > TOKEN_BUDGET) {
    parts[1] = parts[1]!.replace(options.spec.summary + '\n', '')
    trimmed.push('spec.summary')
    system = parts.join('\n\n')
  }

  const composed: Composed = {
    system,
    used: { id: options.spec.id, title: options.spec.title, version: options.spec.version, source: options.specSource },
    reason: options.ruleId === undefined ? 'spec' : `rule:${options.ruleId}`,
    notice: compiled.notice,
    overridden: compiled.overridden,
    trimmed,
    overrideHash,
  }
  if (cache.size > 200) cache.clear()
  cache.set(key, composed)
  return composed
}

/** 便捷：从草稿文本自动识别覆盖意图（utterance/declaration 白名单）。 */
export function detectOverridesFromDraft(draft: string): OverrideRecord | undefined {
  const intent = detectOverrideIntent(draft)
  if (intent.source === undefined) return undefined
  return {
    id: `ovr:${Date.now().toString(36)}`,
    at: new Date().toISOString(),
    source: intent.source,
    clauses: [],
    reason: intent.reason,
  }
}
