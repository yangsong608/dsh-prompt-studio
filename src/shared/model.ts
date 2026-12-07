/**
 * 宿主与浏览器两半共享的纯类型与常量。
 * 约束：不得 import 任何运行时模块；记录结构落盘即外部接口，改动带版本迁移。
 */

/** 提示词所在的「面」——所有权维度，每个面只允许一处写入。 */
export type PromptSurface =
  | 'system'
  | 'user'
  | 'user-draft'
  | 'subagent'
  | 'persona'

/** 规范条款类型：覆盖只作用于 form；content 只能降级；底线是编译期常量不在此列。 */
export type ClauseKind = 'form' | 'content'
export type SpecStage = 'discovery' | 'design' | 'build' | 'verify' | 'release' | 'operate'
export type AssetSource = 'builtin' | 'personal' | 'project'

export interface SpecSection {
  title: string
  guidance: string
  kind: ClauseKind
  required?: boolean
  budget?: string
}

export interface ModelHint { match: string; hint: string }

export interface Spec {
  id: string
  domainId: string
  stage: SpecStage
  title: string
  summary: string
  aliases: string[]
  sections: SpecSection[]
  formRules: string[]
  contentRules: string[]
  modelHints?: ModelHint[]
  order: number
  version: number
  disabled?: boolean
}

export interface RuleGuards {
  minChars?: number
  maxChars?: number
  mustInclude?: string[]
  mustNotInclude?: string[]
}

export interface RuleMatch {
  kind: 'exact' | 'starts' | 'contains' | 'regex'
  value: string
  flags?: string
  /** contains 必填：防误伤 */
  guards?: RuleGuards
}

export interface Rule {
  id: string
  domainId: string | '*'
  name: string
  match: RuleMatch
  template: string
  require?: { selection?: boolean; session?: boolean }
  priority: number
  enabled: boolean
  example?: { input: string; output: string }
  version: number
  disabled?: boolean
}

export interface Domain {
  id: string
  name: string
  summary: string
  status: 'draft' | 'active' | 'archived'
  version: number
  defaults: { specIds: string[]; ruleIds: string[] }
  /** 启用闸门：草稿任一条目被编辑（diff 非空）即置位，服务端启用时校验 */
  touchedByUser?: boolean
  source?: AssetSource
  disabled?: boolean
}

export type ValidatorKind = 'sections' | 'fieldset' | 'budget' | 'banned-phrase' | 'fact-placeholder' | 'regex'
export interface Validator {
  id: string
  domainId: string
  kind: ValidatorKind
  params: Record<string, unknown>
  severity: 'block' | 'warn'
}

export type OverrideSource = 'utterance' | 'attachment' | 'declaration'
export interface OverrideRecord {
  id: string
  at: string
  source: OverrideSource
  /** 被关闭的条款：section:<id>/<index> 或 form:<index> */
  clauses: string[]
  reason: string
}

export interface ValidationFailure {
  code: string
  message: string
  where?: string
  severity: 'block' | 'warn'
}
export interface ValidationReport {
  passed: boolean
  failures: ValidationFailure[]
  warnings: ValidationFailure[]
  refilled?: boolean
}

export interface OutputRecord {
  id: string
  at: string
  domainId: string
  specId: string
  specVersion: number
  specSource: AssetSource
  ruleId?: string
  model: { provider: string; model: string }
  sessionId?: string
  inputChars: number
  outputChars: number
  optimized?: string
  validation: ValidationReport
  overrides?: OverrideRecord[]
  feedback?: 'adopted' | 'edited' | 'discarded' | 'pending'
}

export interface RuleStat {
  ruleId: string
  hits: number
  editedAfterExpand: number
  sentAsOriginal: number
  adopted: number
  lastAt: string
}
export interface ClauseCoverage { clauseId: string; overridden: number; total: number }
export interface Stats {
  rules: Record<string, RuleStat>
  coverage: Record<string, ClauseCoverage>
  ambiguousPicks: Record<string, number>
}

export type ProposalType =
  | 'new-rule' | 'rule-template' | 'spec-section' | 'spec-budget' | 'model-hint' | 'validator' | 'few-shot'

export interface EvolveProposal {
  id: string
  at: string
  windowFrom?: string
  windowTo?: string
  type: ProposalType
  targetId?: string
  before?: string
  after?: string
  evidence: string[]
  confidence: number
  expectedEffect?: { metric: string; delta: string }
  status: 'draft' | 'accepted' | 'rejected'
  shadow?: { samples: number; basePassRate: number; candidatePassRate: number; verdict?: string }
}

export interface RollingDigest {
  scope: { kind: 'domain' | 'session'; id: string }
  text: string
  lastInputId?: string
  updatedAt: string
}

export interface PromptRecord {
  id: string
  surface: PromptSurface
  sessionId?: string
  at: string
  seq?: number
  turn?: number
  step?: number
  text: string
  chars: number
  hash: string
  meta?: Record<string, unknown>
  tags?: string[]
  outcome?: 'adopted' | 'edited' | 'discarded' | 'pending'
}

export interface OptimizeRequest {
  draft: string
  goal?: string
  historyIds?: string[]
  sessionId?: string
  mode?: 'normal' | 'slim' | 'expand'
  kind?: string
  domain?: string
  specIds?: string[]
}

export interface ComposedMeta {
  used: Array<{ id: string; title: string; version: number; source: AssetSource }>
  reason: string
  notice?: string
  overridden?: string[]
  trimmed?: string[]
  fewShot?: string[]
}

export interface OptimizeResult {
  optimized: string
  rationale: string
  assumptions: string[]
  questions: string[]
  rubric: Record<string, string>
  usedHistory: string[]
  composed?: ComposedMeta
  cost?: { inputChars: number; outputChars: number }
}

export interface SessionEntry { sessionId: string; lastAt: string; userCount: number; systemCount: number }

export interface StudioState {
  version: 1
  sessions: SessionEntry[]
  records: PromptRecord[]
  outputs: OutputRecord[]
  armed: Record<string, boolean>
  stats: { records: number; outputs: number; sessions: number; chars: number }
  proposals: EvolveProposal[]
  coverage: ClauseCoverage[]
}

export const API_PREFIX = '/prompt-studio-api'
export const PANEL_ID = 'prompt-studio'
