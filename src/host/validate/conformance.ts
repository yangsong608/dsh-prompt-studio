/**
 * 产出校验：五步短路——底线（不可覆盖）→ 章节齐全 → 字段口径 → 篇幅 → 事实占位。
 * 判据全部来自 Validator 数据与 Spec 结构，不在代码里写死某条规范的章节名。
 */

import type { Spec, ValidationFailure, ValidationReport } from '../../shared/model.js'
import { applyOverrides } from '../compose/override.js'
import type { OverrideRecord } from '../../shared/model.js'

const BANNED_PHRASES = ['以下是', '希望对你有帮助', '希望对你有所帮助', '希望这能帮到你']

export interface ValidateOptions {
  spec: Spec
  overrides?: OverrideRecord[]
  validators?: Array<{ id: string; kind: string; params: Record<string, unknown>; severity: 'block' | 'warn' }>
}

function fail(code: string, message: string, severity: 'block' | 'warn', where?: string): ValidationFailure {
  return { code, message, severity, where }
}

export function validateOutput(text: string, options: ValidateOptions): ValidationReport {
  const failures: ValidationFailure[] = []
  const warnings: ValidationFailure[] = []
  const push = (item: ValidationFailure): void => {
    if (item.severity === 'block') failures.push(item)
    else warnings.push(item)
  }

  // ① 底线：前言后语 / 外层代码围栏（不受覆盖影响）
  const head = text.trim().slice(0, 60)
  for (const phrase of BANNED_PHRASES) {
    if (text.includes(phrase)) {
      push(fail('banned-phrase', `出现禁用表述「${phrase}」`, 'block'))
      break
    }
  }
  if (text.trimStart().startsWith('```')) {
    push(fail('fence-wrap', '整个产出被代码围栏包裹；应直接输出 Markdown', 'block'))
  }

  // 覆盖后的有效条款集合
  const compiled = applyOverrides(options.spec, options.overrides ?? [])
  const overrideActive = (options.overrides ?? []).length > 0
  const normalizeTitle = (value: string): string => value.replace(/\s+/g, '').toLowerCase()

  // ② 章节齐全：必填 content 节始终检查；form 节仅在未被覆盖时检查
  for (let index = 0; index < options.spec.sections.length; index++) {
    const section = options.spec.sections[index]!
    if (section.required !== true) continue
    const isFormOverridden = overrideActive && section.kind === 'form'
    if (isFormOverridden) continue
    if (!text.includes(section.title)) {
      push(fail(
        'missing-section',
        `缺少必填章节「${section.title}」`,
        section.kind === 'content' ? 'block' : 'warn',
        `section:${index}`,
      ))
    }
  }

  // ③ 字段口径：validators.fieldset 声明的表头集合
  for (const validator of options.validators ?? []) {
    if (validator.kind === 'fieldset' && !overrideActive) {
      const columns = Array.isArray(validator.params.columns) ? validator.params.columns.map(String) : []
      if (columns.length > 0) {
        const header = text.split('\n').find(line => line.includes('|') && columns.some(column => line.includes(column)))
        if (header === undefined) {
          push(fail('fieldset', `字段表缺少标准列（${columns.join('/')}）`, validator.severity))
        }
      }
    }
    if (validator.kind === 'banned-phrase') {
      const phrases = Array.isArray(validator.params.phrases) ? validator.params.phrases.map(String) : []
      for (const phrase of phrases) {
        if (text.includes(phrase)) push(fail('banned-phrase', `命中禁用表述「${phrase}」`, validator.severity))
      }
    }
    if (validator.kind === 'regex' && typeof validator.params.pattern === 'string') {
      try {
        if (new RegExp(validator.params.pattern, 'i').test(text)) {
          push(fail('regex', String(validator.params.message ?? '命中自定义禁则'), validator.severity))
        }
      } catch { /* 非法正则忽略 */ }
    }
  }

  // ④ 篇幅：budget ±50%（被覆盖时跳过）
  if (!overrideActive) {
    for (let index = 0; index < options.spec.sections.length; index++) {
      const section = options.spec.sections[index]!
      const budget = section.budget
      if (budget === undefined) continue
      const lineMatch = budget.match(/(\d+)\s*行/)
      const rowMatch = budget.match(/≤\s*(\d+)\s*条/)
      const limit = lineMatch !== undefined && lineMatch !== null ? Number(lineMatch[1]) : rowMatch !== undefined && rowMatch !== null ? Number(rowMatch[1]) : undefined
      if (limit === undefined || Number.isNaN(limit)) continue
      const start = text.indexOf(section.title)
      if (start < 0) continue
      const nextTitle = options.spec.sections.slice(index + 1).find(entry => text.indexOf(entry.title, start) >= 0)
      const end = nextTitle === undefined ? text.length : text.indexOf(nextTitle.title, start)
      const bodyLines = text.slice(start, end < 0 ? undefined : end).split('\n').filter(line => line.trim() !== '').length
      if (bodyLines > limit * 2 + 2) {
        push(fail('budget', `「${section.title}」约 ${bodyLines} 行，超出 budget（${budget}）`, 'warn', `section:${index}`))
      }
    }
  }

  // ⑤ 事实占位
  const placeholderCount = (text.match(/待确认|TODO/g) ?? []).length
  if (text.length > 200 && placeholderCount / Math.max(1, text.length / 500) > 4) {
    push(fail('fact-placeholder', `「待确认/TODO」出现 ${placeholderCount} 次，占比偏高`, 'warn'))
  }

  return { passed: failures.length === 0, failures, warnings }
}
