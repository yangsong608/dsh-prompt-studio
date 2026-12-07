/**
 * dsh-prompt-studio · 宿主半侧入口
 *
 * 装配顺序：store → registry → optimizer → collector → routes。
 * 红线：不注册任何 ctx.systemPrompt 段；DSH 侧只读。
 */

import { randomUUID } from 'node:crypto'
import { API_PREFIX } from '../shared/model.js'
import type { OptimizeRequest, PromptRecord } from '../shared/model.js'
import { createRouteHandler } from './api/routes.js'
import { extendRoutes } from './api/write-routes.js'
import { DigestStore } from './evolve/digest.js'
import { EvolveScheduler } from './evolve/scheduler.js'
import { installCollector } from './collector.js'
import { createOptimizer, type OptimizerConfig } from './optimizer.js'
import { Registry } from './registry/resolve.js'
import { RecordsStore, dataDir } from './store/records.js'
import { SessionDirectory } from './session-directory.js'
import { TitleResolver } from './title-resolver.js'

export const name = 'prompt-studio'
export const inject = ['webServer']

export interface Config extends OptimizerConfig {
  /** 采集单条文本上限，默认 200k 字符。 */
  maxChars?: number
}

const log = (message: string): void => console.log(`[prompt-studio] ${message}`)

export function apply(ctx: any, config: Config = {}): void {
  const records = new RecordsStore()
  const registry = new Registry(dataDir(), () => undefined)
  const digests = new DigestStore()
  const scheduler = new EvolveScheduler(dataDir() + '/state')
  const directory = new SessionDirectory(ctx)
  const titles = new TitleResolver(ctx, records)
  const optimize = createOptimizer(ctx, config)
  log(`存储就绪：${records.dir} · 规范 ${registry.listSpecs().length} 条`)

  /** 会话内改写开关打开时，pre-step 用它改写；失败一律回落原文。 */
  const rewrite = async ({ text }: { sessionId: string; text: string }): Promise<string | undefined> => {
    try {
      const history = records.listPrompts().filter(record => record.surface === 'user').slice(0, 6)
      const result = await optimize({ draft: text, mode: 'normal' }, history)
      return result.result.optimized
    } catch (cause) {
      log(`改写失败，按原文继续：${String(cause)}`)
      return undefined
    }
  }

  installCollector(ctx, {
    store: records,
    rewrite,
    log,
    onUserInput: (sessionId, inputId, text) => {
      const digest = digests.push('session', sessionId, inputId, text)
      void digest
      if (scheduler.onInputRecorded()) log('进化：达到自动总结阈值（50 条），可在面板查看提案')
    },
  })

  const submit = async (sessionId: string, text: string): Promise<{ ok: boolean; reason?: string }> => {
    const agent = ctx.get?.('agents')?.get?.(sessionId)
    if (agent === undefined || typeof agent.followup !== 'function') {
      return { ok: false, reason: 'session_not_active' }
    }
    agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user' },
    })
    records.put({
      id: `sent:${sessionId}:${randomUUID().slice(0, 8)}`,
      surface: 'user',
      sessionId,
      at: new Date().toISOString(),
      text,
      chars: text.length,
      hash: '',
      meta: { via: 'prompt-studio' },
      outcome: 'adopted',
    })
    return { ok: true }
  }

  const model = { provider: '', model: '' }
  try {
    const selection = ctx.get?.('agentDefaultModel')?.currentSelection?.()
    if (typeof selection?.provider === 'string' && typeof selection?.model === 'string') {
      model.provider = selection.provider
      model.model = selection.model
    }
  } catch { /* 默认路由缺失时由 optimizer 报错 */ }

  const services = {
    personalDir: dataDir(),
    directory,
    titles,
    registry, records, digests, scheduler,
    optimize: ((request: OptimizeRequest, history: unknown[], composed: { system: string; used: unknown; reason: string }) =>
      optimize(request, history as PromptRecord[], composed as any)) as any,
    submit,
    callLLM: async (input: string, system: string, sessionId?: string) => {
      const call = await (ctx.get?.('llm')).prepareCall(
        model.provider === '' ? {} : model, undefined,
      )
      let text = ''
      const options = { ...call.config, messages: [{ role: 'user', content: [{ type: 'text', text: input }] }], system, signal: undefined, sessionId }
      for await (const chunk of call.stream(options)) {
        if (chunk?.type === 'text-delta') text += chunk.text
        if (chunk?.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          throw new Error(chunk.reason?.failure?.message ?? chunk.reason?.kind)
        }
      }
      return text
    },
    model,
    log,
  }

  const baseHandler = createRouteHandler(services)
  const handler = extendRoutes(services, baseHandler)

  const webServer = ctx.webServer
  if (webServer === undefined || typeof webServer.register !== 'function') {
    log('webServer 不可用：面板接口未注册（宿主侧采集仍在运行）')
    return
  }
  const route = { kind: 'prefix', path: API_PREFIX, handler }
  ctx.effect(() => webServer.register(route), 'prompt-studio: api')
}

// 测试辅助导出（verify 脚本与回归用；不属于公共 API）
export { matchInput, buildIndex, normalize } from './match/engine.js'
export { applyOverrides, detectOverrideIntent, TEMPLATE_PHRASES } from './compose/override.js'
export { composeSystem } from './compose/composer.js'
export { validateOutput } from './validate/conformance.js'
export { checkGuard } from './api/guard.js'
export { BUILTIN_SPECS } from '../shared/specs.js'
