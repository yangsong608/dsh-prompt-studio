/**
 * 覆盖：条款二分编译 + 三源识别。
 *
 * 语义（架构 §8.3，检查裁定 2026-11-25）：
 *  - 形态条款（form 章节、formRules）可被用户关闭；
 *  - 内容条款（contentRules）只降级为「建议」，不可删；
 *  - 底线（BASE_DOCTRINE）与「不写前言后语」是编译期常量，类型上不可达。
 *  - utterance（模板/格式白名单短语）与 attachment 关闭全部 form 条款；
 *    declaration（"用表格"）只关闭 formRules + budget（保留章节标题）。
 */

import type { OverrideRecord, Spec } from '../../shared/model.js'

/** 触发「全部 form 条款让位」的白名单短语（确定性匹配，不做自由理解）。 */
export const TEMPLATE_PHRASES = [
  '按我的模板', '按我给的模板', '按附件模板', '按这个模板', '按这个文件',
  '忽略格式', '忽略格式要求', '不要按规范格式', '按我的格式', '以我的为准',
]

/** 触发「仅 formRules + budget 让位」的格式声明短语。 */
export const FORMAT_PHRASES = [
  '输出 json', '输出json', '用表格', '用 5 段', '用五段', '分5段', '分 5 段',
  '用 markdown', '用markdown', '只要要点', '只要结论',
]

export function detectOverrideIntent(text: string): { source: OverrideRecord['source'] | undefined; reason: string } {
  const lower = text.toLowerCase()
  for (const phrase of TEMPLATE_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) return { source: 'utterance', reason: `你的话「${phrase}」` }
  }
  for (const phrase of FORMAT_PHRASES) {
    if (lower.includes(phrase.toLowerCase())) return { source: 'declaration', reason: `格式声明「${phrase}」` }
  }
  return { source: undefined, reason: '' }
}

export interface CompiledSpec {
  /** 覆盖后仍要求出现的章节（form 被关闭时降级为内容清单） */
  sections: Spec['sections']
  formRules: string[]
  contentRules: string[]
  notice: string
  overridden: string[]
}

/**
 * 把覆盖记录应用到规范上：返回编译后的条款集合。
 * 未提供 records 时返回原始条款（total 计数仍由调用方记入覆盖率）。
 */
export function applyOverrides(spec: Spec, records: OverrideRecord[] = []): CompiledSpec {
  if (records.length === 0) {
    return { sections: spec.sections, formRules: spec.formRules, contentRules: spec.contentRules, notice: '', overridden: [] }
  }

  const overridden: string[] = []
  let closeAllForm = false
  let closeFormRules = false
  let closeBudget = false
  const sources: string[] = []

  for (const record of records) {
    sources.push(record.reason)
    if (record.source === 'attachment' || record.source === 'utterance') {
      closeAllForm = true
      closeFormRules = true
      closeBudget = true
      for (let index = 0; index < spec.sections.length; index++) {
        if (spec.sections[index]!.kind === 'form') overridden.push(`section:${index}`)
      }
      for (let index = 0; index < spec.formRules.length; index++) overridden.push(`form:${index}`)
    } else {
      closeFormRules = true
      closeBudget = true
      for (let index = 0; index < spec.formRules.length; index++) overridden.push(`form:${index}`)
    }
  }

  const sections = spec.sections.filter(section => {
    if (section.kind !== 'form') return true
    return !closeAllForm
  }).map(section => {
    if (closeBudget && section.budget !== undefined) {
      return { ...section, budget: undefined }
    }
    return section
  })

  const formRules = closeFormRules ? [] : spec.formRules
  const contentRules = spec.contentRules.map(rule => `建议：${rule}`)

  const closed: string[] = []
  if (closeAllForm) closed.push('章节标题与顺序')
  if (closeBudget) closed.push('篇幅限制')
  if (closeFormRules) closed.push('格式硬约束')
  const kept = '不编造、必须有验收口径、不写前言后语'
  const notice = `本次已关闭：${closed.length > 0 ? closed.join('、') : '无'}（来源：${sources.join('；')}）· 仍生效：${kept}`

  return { sections, formRules, contentRules, notice, overridden }
}
