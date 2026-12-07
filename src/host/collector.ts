/**
 * 采集器：只读观测 + 唯一一处可写点。
 *
 * 三个面的真源不同，不能合并：
 *  - 系统提示词：`session/message` 里落盘的 `system/message` 是「真正到达模型的那份」，
 *    每次重新组装都可能变，按内容 hash 去重后留版本。
 *  - 用户提示词：`agent/pre-step` 的批次是「改写前」，`session/event` 的 `user/message`
 *    是「已提交」。两者都收，才能算出「我们改了什么」。
 *  - 子代理：`subagent/start` 携带启动 brief；它不在任何会话日志里，只能在这里抓。
 */
import type { PromptRecord } from '../shared/model.js'
import { textHash } from './util.js'

/** 与 dsh-llm 的 ContentBlock 同形的一小撮字段，避免引入包依赖。 */
interface Block { type?: string; text?: string }

interface SessionLike { id?: string }

export interface CollectorStore {
  put(record: PromptRecord): boolean
  isArmed(sessionId: string): boolean
  setTitle(sessionId: string, title: string): void
}

export interface CollectorDeps {
  store: CollectorStore
  rewrite?: (input: { sessionId: string; text: string }) => Promise<string | undefined>
  onUserInput?: (sessionId: string, inputId: string, text: string) => void
  log: (message: string) => void
}

const MAX_TEXT = 200_000

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return (content as Block[])
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join('\n')
    .slice(0, MAX_TEXT)
}

export function installCollector(ctx: any, deps: CollectorDeps): void {
  const { store, rewrite, onUserInput, log } = deps

  /* ---------------- 会话事件：系统提示词 + 已提交的用户输入 ---------------- */
  ctx.on('session/event', (session: SessionLike, event: any) => {
    try {
      const sessionId = session?.id
      if (sessionId === undefined || event?.type === undefined) return
      if (event.type === 'session/title') {
        const title = event.data?.title
        if (typeof title === 'string' && title.trim() !== '') store.setTitle(sessionId, title)
        return
      }
      if (event.type === 'system/message') {
        const text = textOf(event.data?.message?.content)
        if (text === '') return
        const hash = textHash(text)
        store.put({
          id: `system:${sessionId}:${hash}`,
          surface: 'system',
          sessionId,
          at: new Date(event.time ?? Date.now()).toISOString(),
          seq: event.seq,
          turn: event.data?.turn,
          step: event.data?.step,
          text,
          chars: text.length,
          hash,
          outcome: 'adopted',
        })
        return
      }
      if (event.type === 'user/message') {
        const message = event.data
        const text = textOf(message?.content)
        if (text === '') return
        const hash = textHash(text)
        const id = `user:${sessionId}:${event.seq ?? hash}`
        store.put({
          id,
          surface: 'user',
          sessionId,
          at: new Date(event.time ?? Date.now()).toISOString(),
          seq: event.seq,
          text,
          chars: text.length,
          hash,
          meta: { source: message?.source?.kind ?? 'unknown' },
        })
        onUserInput?.(sessionId, id, text)
      }
    } catch (cause) {
      log(`session/event 采集失败：${String(cause)}`)
    }
  })

  /* ---------------- 子代理 brief ---------------- */
  ctx.on('subagent/start', (info: any) => {
    try {
      const text = textOf(info?.prompt ?? info?.request?.prompt)
      if (text === '') return
      const hash = textHash(text)
      store.put({
        id: `subagent:${String(info?.childId ?? info?.runId ?? hash)}:${hash}`,
        surface: 'subagent',
        sessionId: typeof info?.parentSessionId === 'string' ? info.parentSessionId : undefined,
        at: new Date().toISOString(),
        text,
        chars: text.length,
        hash,
        meta: { provider: info?.provider, name: info?.name },
      })
    } catch (cause) {
      log(`subagent/start 采集失败：${String(cause)}`)
    }
  })

  /* ---------------- pre-step：记录原文；开关打开时改写 ---------------- */
  ctx.on('agent/pre-step', async (payload: any, next: () => Promise<any>) => {
    const sessionId: string | undefined = payload?.agent?.session?.id
    if (sessionId === undefined) return next()
    try {
      for (const message of payload.messages ?? []) {
        if (message?.source?.kind !== 'user') continue
        const text = textOf(message?.content)
        if (text === '') continue
        const hash = textHash(text)
        store.put({
          id: `draft:${sessionId}:${hash}`,
          surface: 'user-draft',
          sessionId,
          at: new Date().toISOString(),
          turn: payload.turn,
          step: payload.step,
          text,
          chars: text.length,
          hash,
        })
      }
    } catch (cause) {
      log(`pre-step 采集失败：${String(cause)}`)
    }

    if (rewrite === undefined || !store.isArmed(sessionId)) return next()

    const messages = payload.messages ?? []
    const rewritten: any[] = []
    let changed = false
    for (const message of messages) {
      if (message?.source?.kind !== 'user') {
        rewritten.push(message)
        continue
      }
      const text = textOf(message?.content)
      const nextText = text === '' ? undefined : await rewrite({ sessionId, text })
      if (nextText === undefined || nextText === text) {
        rewritten.push(message)
        continue
      }
      changed = true
      const hash = textHash(nextText)
      store.put({
        id: `optimized:${sessionId}:${hash}`,
        surface: 'user',
        sessionId,
        at: new Date().toISOString(),
        turn: payload.turn,
        step: payload.step,
        text: nextText,
        chars: nextText.length,
        hash,
        meta: { rewritten: true, from: textHash(text) },
        outcome: 'pending',
      })
      rewritten.push({ ...message, content: [{ type: 'text', text: nextText }] })
    }
    if (!changed) return next()
    return { kind: 'enter', messages: rewritten }
  })
}
