/**
 * 匹配引擎：exact/starts/regex/contains 四级索引，纯函数。
 * 顺序：exact → starts → regex → contains；contains 必须过 guards 且排最后。
 * 同层并列第一 → 返回 ambiguous（面板让用户选，不猜）。
 */

import type { Rule } from '../../shared/model.js'

export interface RuleHit { kind: 'hit'; rule: Rule; matchedBy: 'exact' | 'starts' | 'regex' | 'contains' }
export interface AmbiguousHit { kind: 'ambiguous'; candidates: Rule[]; matchedBy: 'exact' | 'starts' | 'regex' | 'contains' }
export interface NoHit { kind: 'none' }
export type MatchResult = RuleHit | AmbiguousHit | NoHit

export interface RuleIndex {
  exact: Map<string, Rule[]>
  starts: Array<{ token: string; rule: Rule }>
  regex: Array<{ re: RegExp; rule: Rule }>
  contains: Array<{ token: string; rule: Rule }>
}

/** 归一化只用于匹配：小写、去首尾空白、全角转半角、去结尾标点。展开时用原文。 */
export function normalize(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[\uFF01-\uFF5E]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0))
    .replace(/[。！？!?.]+$/g, '')
    .trim()
}

function guardsPass(rule: Rule, input: string): boolean {
  const guards = rule.match.guards
  if (guards === undefined) return false // contains 无 guards 一律不命中
  if (guards.minChars !== undefined && input.length < guards.minChars) return false
  if (guards.maxChars !== undefined && input.length > guards.maxChars) return false
  if (guards.mustInclude !== undefined && !guards.mustInclude.some(token => input.includes(token))) return false
  if (guards.mustNotInclude !== undefined && guards.mustNotInclude.some(token => input.includes(token))) return false
  return true
}

export function buildIndex(rules: Rule[]): RuleIndex {
  const index: RuleIndex = { exact: new Map(), starts: [], regex: [], contains: [] }
  for (const rule of rules) {
    const value = normalize(rule.match.value)
    if (rule.match.kind === 'exact') {
      const list = index.exact.get(value) ?? []
      list.push(rule)
      index.exact.set(value, list)
    } else if (rule.match.kind === 'starts') {
      index.starts.push({ token: value, rule })
    } else if (rule.match.kind === 'regex') {
      try {
        index.regex.push({ re: new RegExp(rule.match.value, rule.match.flags ?? 'i'), rule })
      } catch {
        // 非法正则不入索引
      }
    } else {
      index.contains.push({ token: value, rule })
    }
  }
  index.starts.sort((a, b) => b.token.length - a.token.length)
  return index
}

function rank(rules: Rule[]): Rule[] {
  return [...rules].sort((a, b) =>
    b.priority - a.priority
    || (a.domainId === '*' ? 1 : 0) - (b.domainId === '*' ? 1 : 0),
  )
}

/** 单层命中集合（先到先得：更优先的匹配层胜出）。 */
function pickLayer(index: RuleIndex, input: string, enabledOnly: boolean): { layer: 'exact'|'starts'|'regex'|'contains'; rules: Rule[] } | undefined {
  const live = (rule: Rule): boolean => !enabledOnly || rule.enabled
  const normalized = normalize(input)

  const exact = (index.exact.get(normalized) ?? []).filter(live)
  if (exact.length > 0) return { layer: 'exact', rules: rank(exact) }

  const start = index.starts.filter(entry => normalized.startsWith(entry.token) && live(entry.rule)).map(entry => entry.rule)
  if (start.length > 0) return { layer: 'starts', rules: rank(start) }

  const regex = index.regex.filter(entry => {
    try { return entry.re.test(input) && live(entry.rule) } catch { return false }
  }).map(entry => entry.rule)
  if (regex.length > 0) return { layer: 'regex', rules: rank(regex) }

  const contains = index.contains
    .filter(entry => normalized.includes(entry.token) && live(entry.rule) && guardsPass(entry.rule, input))
    .map(entry => entry.rule)
  if (contains.length > 0) return { layer: 'contains', rules: rank(contains) }

  return undefined
}

export function matchInput(input: string, index: RuleIndex, enabledOnly = true): MatchResult {
  if (input.trim() === '') return { kind: 'none' }
  const picked = pickLayer(index, input, enabledOnly)
  if (picked === undefined) return { kind: 'none' }
  if (picked.rules.length === 1) return { kind: 'hit', rule: picked.rules[0]!, matchedBy: picked.layer }
  // 并列第一（同优先级同精度）→ 歧义
  const top = picked.rules[0]!
  const tied = picked.rules.filter(rule => rule.priority === top.priority && (rule.domainId === '*') === (top.domainId === '*'))
  if (tied.length > 1) return { kind: 'ambiguous', candidates: tied, matchedBy: picked.layer }
  return { kind: 'hit', rule: top, matchedBy: picked.layer }
}
