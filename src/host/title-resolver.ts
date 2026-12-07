/**
 * 会话标题解析器：从持久化日志里读 `session/title` 事件拿到 DSH 真实标题。
 *
 * 为什么需要：`SessionHeader` 不携带标题；标题写在日志的 `session/title` 事件里
 * （`data.title`，含 DSH 自己的 fallback 生成）。此前我用「首条用户消息」兜底，
 * 拿到的是注入的长提示词，与 DSH 界面显示的不一致。
 *
 * 成本控制：每次只为「还没有标题」的会话读日志前 N 个事件；结果永久缓存到
 * library.json；手动刷新时提高批量与并发。
 */

export interface TitleStore {
  getTitle(sessionId: string): string | undefined
  setTitle(sessionId: string, title: string): void
}

export class TitleResolver {
  private readonly inflight = new Set<string>()

  constructor(private readonly ctx: any, private readonly store: TitleStore) {}

  /**
   * 解析一批会话标题。
   * @param sessionIds 候选会话
   * @param limit 本次最多解析多少个
   * @param concurrency 并发度
   * @returns 本次成功写入的标题数
   */
  async resolve(sessionIds: string[], limit = 6, concurrency = 6): Promise<number> {
    const pending = sessionIds
      .filter(id => this.store.getTitle(id) === undefined && !this.inflight.has(id))
      .slice(0, limit)
    if (pending.length === 0) return 0

    let resolved = 0
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (cursor < pending.length) {
        const id = pending[cursor]
        cursor += 1
        if (id === undefined) break
        if (await this.resolveOne(id)) resolved += 1
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, pending.length) }, () => worker()))
    return resolved
  }

  private async resolveOne(sessionId: string): Promise<boolean> {
    this.inflight.add(sessionId)
    try {
      const persistence = this.ctx.get?.('sessionPersistence')
      if (persistence === undefined || typeof persistence.open !== 'function') return false
      const handle = await persistence.open(sessionId, 'read')
      try {
        const result = await handle.read(0, 80)
        const events: any[] = Array.isArray(result?.events) ? result.events : []
        let title: string | undefined
        for (const event of events) {
          if (event?.type === 'session/title' && typeof event.data?.title === 'string') title = event.data.title
        }
        if (title === undefined || title.trim() === '') return false
        this.store.setTitle(sessionId, title)
        return true
      } finally {
        try { await handle.close?.() } catch { /* 关闭失败不致命 */ }
      }
    } catch (cause) {
      const message = String((cause as Error)?.message ?? cause)
      // 会话已删除属正常情况，不刷屏
      if (!/not.?found|ENOENT/i.test(message)) {
        console.warn(`[prompt-studio] 读取会话标题失败 ${sessionId.slice(0, 8)}：${message}`)
      }
      return false
    } finally {
      this.inflight.delete(sessionId)
    }
  }
}
