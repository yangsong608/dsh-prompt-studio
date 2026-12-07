/**
 * 优化器：一次辅助模型调用，输入是「草稿 + 预期 + 本人历史」，输出是结构化 JSON。
 * 不走 agent 轮次（不污染会话历史）。写法对齐 dsh-session-title-llm 的执行策略。
 */

import type { OptimizeRequest, OptimizeResult, PromptRecord } from '../shared/model.js'

export interface OptimizerConfig {
  provider?: string
  model?: string
  maxTokens?: number
  timeoutMs?: number
}

const DEFAULT_MAX_TOKENS = 2048
const DEFAULT_TIMEOUT_MS = 45_000
const MAX_DRAFT_CHARS = 8000
const MAX_HISTORY_CHARS = 6000

const SYSTEM = `你是提示词工程师。把用户的一句话草稿改写成「可直接执行」的提示词，并对改写负责。
改写规则：
1. 保留用户原意与专有名词，不新增用户没提过的需求；不确定的地方写成「待确认」而不是替用户决定。
2. 让五件事显式化：目标（要交付什么）、上下文（已知条件）、约束（边界）、输出格式、验收标准。
3. 如果草稿本身已经足够清晰，就做最小修改——不要为了显得努力而加长。
4. 用用户使用的语言写作，保持原来的口吻层级。
只输出一个 JSON 对象，不要代码围栏：
{"optimized":"改写后的完整提示词","rationale":"一到两句说明改了什么","assumptions":["你替用户补的假设"],"questions":["必须用户回答才能更准的问题，最多3条"],"rubric":{"goal":"","context":"","constraints":"","format":"","examples":""}}`

export interface LlmFace {
  prepareCall: (config: any, signal?: AbortSignal, configure?: any) => Promise<{
    config: Record<string, unknown>
    stream: (options: any) => AsyncIterable<any>
  }>
}

function clamp(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断 ${text.length - limit} 字符）` : text
}

/** 容错解析：模型偶尔会带围栏或前后缀说明。 */
export function parseResult(raw: string): OptimizeResult {
  const fallback: OptimizeResult = {
    optimized: raw.trim(),
    rationale: '模型未返回结构化结果，已按纯文本采纳。',
    assumptions: [], questions: [],
    rubric: { goal: '', context: '', constraints: '', format: '', examples: '' },
    usedHistory: [],
  }
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return fallback
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as Partial<OptimizeResult>
    if (typeof parsed.optimized !== 'string' || parsed.optimized.trim() === '') return fallback
    return {
      optimized: parsed.optimized,
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale : '',
      assumptions: Array.isArray(parsed.assumptions) ? parsed.assumptions.map(String) : [],
      questions: Array.isArray(parsed.questions) ? parsed.questions.map(String) : [],
      rubric: {
        goal: String(parsed.rubric?.goal ?? ''),
        context: String(parsed.rubric?.context ?? ''),
        constraints: String(parsed.rubric?.constraints ?? ''),
        format: String(parsed.rubric?.format ?? ''),
        examples: String(parsed.rubric?.examples ?? ''),
      },
      usedHistory: Array.isArray(parsed.usedHistory) ? parsed.usedHistory.map(String) : [],
    }
  } catch {
    return fallback
  }
}

export function createOptimizer(ctx: any, config: OptimizerConfig) {
  const log = (message: string): void => console.log(`[prompt-studio] ${message}`)

  function resolveRoute(): { provider: string; model: string } {
    if (config.provider !== undefined && config.model !== undefined) {
      return { provider: config.provider, model: config.model }
    }
    const selection = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (typeof selection?.provider === 'string' && typeof selection?.model === 'string') {
      return { provider: selection.provider, model: selection.model }
    }
    throw new Error('没有可用的模型路由：请在插件配置里写 provider 与 model')
  }

  function buildInput(request: OptimizeRequest, history: PromptRecord[]): string {
    const parts: string[] = []
    parts.push(`【草稿】\n${clamp(request.draft, MAX_DRAFT_CHARS)}`)
    if (request.goal !== undefined && request.goal.trim() !== '') {
      parts.push(`【预期结果】\n${clamp(request.goal, 2000)}`)
    }
    if (request.mode !== undefined) parts.push(`【改写强度】${request.mode}`)
    if (history.length > 0) {
      const lines = history.map((record, index) => `${index + 1}. (${record.surface}) ${clamp(record.text, 1200)}`)
      parts.push(`【本人历史提示词，供模仿其结构与用词，不要照抄内容】\n${clamp(lines.join('\n'), MAX_HISTORY_CHARS)}`)
    }
    parts.push('现在输出 JSON。')
    return parts.join('\n\n')
  }

  return async function optimize(
    request: OptimizeRequest,
    history: PromptRecord[] = [],
    composed?: { system: string; used: unknown; reason: string },
  ): Promise<{ result: OptimizeResult; usedRoute: { provider: string; model: string } }> {
    const draft = request.draft?.trim() ?? ''
    if (draft === '') throw new Error('草稿为空')
    const llm: LlmFace | undefined = ctx.get?.('llm')
    if (llm === undefined || typeof llm.prepareCall !== 'function') {
      throw new Error('llm 服务不可用')
    }
    const route = resolveRoute()
    const maxTokens = config.maxTokens ?? DEFAULT_MAX_TOKENS
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? DEFAULT_TIMEOUT_MS)
    try {
      const call = await llm.prepareCall({ ...route, maxTokens }, controller.signal)
      const options = Object.freeze({
        ...call.config,
        messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: buildInput(request, history) }] }],
        system: composed?.system ?? SYSTEM,
        ...request.sessionId === undefined ? {} : { sessionId: request.sessionId },
        signal: controller.signal,
      })
      let text = ''
      let failure: string | undefined
      for await (const chunk of call.stream(options)) {
        if (controller.signal.aborted) throw new Error('优化超时')
        if (chunk?.type === 'text-delta') text += chunk.text
        if (chunk?.type === 'finish') {
          const reason = chunk.reason
          if (reason?.kind === 'error' || reason?.kind === 'aborted') failure = reason?.failure?.message ?? reason?.kind
        }
      }
      if (failure !== undefined) throw new Error(failure)
      if (text.trim() === '') throw new Error('模型返回空文本')
      const result = parseResult(text)
      result.usedHistory = history.map(record => record.id)
      if (composed !== undefined) {
        result.composed = { used: composed.used as any, reason: composed.reason }
      }
      log(`优化完成：${draft.length} → ${result.optimized.length} 字符`)
      return { result, usedRoute: route }
    } finally {
      clearTimeout(timer)
    }
  }
}
