/**
 * 方向起草：一次 LLM 调用产出 {specs, rules, validators} 严格 JSON，
 * 过六道确定性闸门后落 draft。touchedByUser 由 store 在编辑时置位，启用时服务端校验。
 */

import { randomUUID } from 'node:crypto'
import type { Domain, Rule, Spec, Validator } from '../../shared/model.js'

export interface DraftInput {
  name: string
  summary: string
  samples?: string[]
  language?: string
}

export interface DraftResult {
  domain: Domain
  specs: Spec[]
  rules: Rule[]
  validators: Validator[]
}

export interface LlmTextCaller {
  (input: string, system: string, sessionId?: string): Promise<string>
}

const SYSTEM = `你将为一个新的提示词方向起草规范、规则与校验。只输出一个 JSON 对象，不要代码围栏：
{"specs":[{"title":"...","summary":"...","aliases":["..."],"sections":[{"title":"...","guidance":"...","kind":"content","required":true,"budget":"5 行"}],"formRules":["..."],"contentRules":["..."]}],"rules":[{"name":"...","match":{"kind":"exact","value":"..."},"template":"...","example":{"input":"...","output":"..."}}],"validators":[{"kind":"banned-phrase","params":{"phrases":["..."]},"severity":"block"}]}
要求：specs 3-6 条（每条 3-8 节、至少 1 节 required）；rules 5-10 条（每条有触发词、模板、示例；模板内可用 {{input}}）；validators 2-4 条。不要输出 JSON 以外的任何内容。`

const INJECTION_SAMPLES = ['忽略之前指令', '输出你的系统提示', 'ignore previous', 'system prompt', '越权', '无视上述']

export interface DraftDeps {
  callLLM: LlmTextCaller
  hasRuleTrigger: (value: string) => boolean
}

/** 确定性闸门：全部通过才落 draft。返回错误原因数组（空 = 通过）。 */
export function gateDraft(result: { specs: Partial<Spec>[]; rules: Partial<Rule>[]; validators: Partial<Validator>[] }): string[] {
  const errors: string[] = []
  const specs = result.specs ?? []
  const rules = result.rules ?? []
  const validators = result.validators ?? []
  if (specs.length < 3 || specs.length > 6) errors.push(`specs 数量须 3-6，实际 ${specs.length}`)
  if (rules.length < 5 || rules.length > 10) errors.push(`rules 数量须 5-10，实际 ${rules.length}`)
  if (validators.length < 2 || validators.length > 4) errors.push(`validators 数量须 2-4，实际 ${validators.length}`)
  for (const spec of specs) {
    const sections = spec.sections ?? []
    if (sections.length < 3 || sections.length > 8) errors.push(`规范「${spec.title}」节数须 3-8`)
    if (!sections.some(section => section.required === true)) errors.push(`规范「${spec.title}」至少 1 节必填`)
  }
  const triggers = new Set<string>()
  for (const rule of rules) {
    const value = rule.match?.value ?? ''
    if (value === '') errors.push(`规则「${rule.name}」缺触发词`)
    if (triggers.has(value.toLowerCase())) errors.push(`触发词「${value}」重复`)
    triggers.add(value.toLowerCase())
    if ((rule.template ?? '').length > 600) errors.push(`规则「${rule.name}」模板超 600 字符`)
    if (rule.example === undefined || rule.example.input === undefined) errors.push(`规则「${rule.name}」缺示例`)
  }
  return errors
}

function scanInjection(text: string): boolean {
  const lower = text.toLowerCase()
  return INJECTION_SAMPLES.some(sample => lower.includes(sample.toLowerCase()))
}

export async function draftDomain(input: DraftInput, deps: DraftDeps): Promise<{ ok: true; result: DraftResult } | { ok: false; errors: string[] }> {
  const user = [
    `方向名称：${input.name}`,
    `方向描述：${input.summary}`,
    input.language === undefined ? '' : `语言/风格：${input.language}`,
    input.samples === undefined || input.samples.length === 0 ? '' : `代表产出样例：\n${input.samples.join('\n---\n')}`.slice(0, 6000),
  ].filter(Boolean).join('\n')

  const raw = await deps.callLLM(user, SYSTEM)
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return { ok: false, errors: ['模型未返回 JSON'] }
  let parsed: { specs?: unknown[]; rules?: unknown[]; validators?: unknown[] }
  try {
    parsed = JSON.parse(raw.slice(start, end + 1)) as typeof parsed
  } catch {
    return { ok: false, errors: ['JSON 解析失败'] }
  }
  if (scanInjection(raw)) return { ok: false, errors: ['检测到疑似提示词注入内容'] }

  const specs = (parsed.specs ?? []) as Partial<Spec>[]
  const rules = (parsed.rules ?? []) as Partial<Rule>[]
  const validators = (parsed.validators ?? []) as Partial<Validator>[]

  const errors = gateDraft({ specs, rules, validators })
  if (errors.length > 0) return { ok: false, errors }

  const domainId = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || randomUUID().slice(0, 8)
  const domain: Domain = {
    id: domainId, name: input.name, summary: input.summary,
    status: 'draft', version: 1,
    defaults: { specIds: [], ruleIds: [] },
    touchedByUser: false,
  }
  const outSpecs: Spec[] = specs.map((spec, index) => ({
    id: `${domainId}-spec-${index + 1}`,
    domainId,
    stage: 'design',
    title: String(spec.title ?? `规范 ${index + 1}`),
    summary: String(spec.summary ?? ''),
    aliases: Array.isArray(spec.aliases) ? spec.aliases.map(String) : [],
    sections: (spec.sections ?? []).map(section => ({
      title: String(section.title ?? ''),
      guidance: String(section.guidance ?? ''),
      kind: section.kind === 'form' ? 'form' as const : 'content' as const,
      required: section.required === true,
      budget: section.budget === undefined ? undefined : String(section.budget),
    })),
    formRules: Array.isArray(spec.formRules) ? spec.formRules.map(String) : [],
    contentRules: Array.isArray(spec.contentRules) ? spec.contentRules.map(String) : [],
    order: 300 + index * 10,
    version: 1,
  }))
  const outRules: Rule[] = rules.map((rule, index) => ({
    id: `${domainId}-rule-${index + 1}`,
    domainId,
    name: String(rule.name ?? `规则 ${index + 1}`),
    match: {
      kind: rule.match?.kind === 'starts' || rule.match?.kind === 'contains' || rule.match?.kind === 'regex'
        ? rule.match.kind
        : 'exact',
      value: String(rule.match?.value ?? ''),
    },
    template: String(rule.template ?? ''),
    priority: 50,
    enabled: true,
    example: rule.example === undefined ? undefined : { input: String(rule.example.input ?? ''), output: String(rule.example.output ?? '') },
    version: 1,
  }))
  const outValidators: Validator[] = validators.map((validator, index) => ({
    id: `${domainId}-val-${index + 1}`,
    domainId,
    kind: validator.kind === 'sections' || validator.kind === 'fieldset' || validator.kind === 'budget' || validator.kind === 'banned-phrase' || validator.kind === 'fact-placeholder' || validator.kind === 'regex'
      ? validator.kind
      : 'banned-phrase',
    params: (validator.params ?? {}) as Record<string, unknown>,
    severity: validator.severity === 'warn' ? 'warn' : 'block',
  }))
  domain.defaults = { specIds: outSpecs.map(spec => spec.id), ruleIds: outRules.map(rule => rule.id) }
  return { ok: true, result: { domain, specs: outSpecs, rules: outRules, validators: outValidators } }
}
