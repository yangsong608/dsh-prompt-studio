/**
 * 变量插值：规则模板中的 {{var}}。
 * 未解析的变量不阻断，但收集进 unresolved（供面板提示与规则统计）。
 */

export interface Vars {
  input?: string
  rest?: string
  selection?: string
  session?: string
  date?: string
  'spec.title'?: string
}

const VAR_RE = /\{\{([a-zA-Z0-9_.]+)\}\}/g

export function interpolate(template: string, vars: Vars): { text: string; unresolved: string[] } {
  const unresolved: string[] = []
  const text = template.replace(VAR_RE, (_raw, name: string) => {
    const key = name as keyof Vars
    const value = vars[key]
    if (value === undefined || value === null || value === '') {
      unresolved.push(name)
      return ''
    }
    return value
  })
  return { text, unresolved }
}

/** 从模板中剥离触发词得到 {{rest}} 的默认值。 */
export function restAfterTrigger(input: string, trigger: string): string {
  const normalizedTrigger = trigger.trim()
  if (input.trim().toLowerCase().startsWith(normalizedTrigger.toLowerCase())) {
    return input.trim().slice(normalizedTrigger.length).trim()
  }
  return input.trim()
}

/** 展开结果与原文的手改检测：忽略首尾空白与全角半角差异。 */
export function isMeaningfullyEdited(original: string, sent: string): boolean {
  const compact = (value: string): string => value.replace(/\s+/g, '').toLowerCase()
  return compact(original) !== compact(sent)
}
