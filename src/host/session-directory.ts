/**
 * 会话权威目录：把「我采集到的会话」与 DSH 真实会话库对账。
 *
 * 为什么需要：本插件的会话列表是从采集记录反推的，会话被删除后记录仍在，
 * 列表就会一直显示已删除的会话。真源是 `ctx.sessionPersistence.list()`
 * （删掉的会话不在其中），以及 `ctx.sessions.list()`（进程内活跃会话）。
 *
 * 成本：persistence.list() 会扫描会话目录，因此加 TTL 缓存；面板「刷新」可强制。
 */

export interface DirectorySnapshot {
  /** 是否成功拿到权威集合；false 时调用方应退化为「不过滤」 */
  ok: boolean
  /** 全部存在的会话 */
  all: Set<string>
  /** 面向用户选择的会话（排除 origin=subagent 的子代理会话） */
  main: Set<string>
  /** 会话 → 工作区标题（来自 workspaceRegistry） */
  sessionWorkspace: Map<string, string>
  /** 会话 → 工作目录（来自 SessionHeader.cwd） */
  sessionCwd: Map<string, string>
  at: number
  error?: string
}

export class SessionDirectory {
  private cache: DirectorySnapshot | undefined

  constructor(private readonly ctx: any, private readonly ttlMs = 20_000) {}

  invalidate(): void {
    this.cache = undefined
  }

  async get(force = false): Promise<DirectorySnapshot> {
    if (!force && this.cache !== undefined && Date.now() - this.cache.at < this.ttlMs) return this.cache

    const all = new Set<string>()
    const main = new Set<string>()
    const persisted = new Set<string>()
    const sessionWorkspace = new Map<string, string>()
    const sessionCwd = new Map<string, string>()
    let ok = false
    let error: string | undefined

    // ① 持久化会话：权威（删除即消失），且带 origin 可排除子代理
    try {
      const persistence = this.ctx.get?.('sessionPersistence')
      if (persistence !== undefined && typeof persistence.list === 'function') {
        const snapshots = await persistence.list()
        if (Array.isArray(snapshots)) {
          ok = true
          for (const snapshot of snapshots) {
            const header = snapshot?.header
            const id = header?.id
            if (typeof id !== 'string' || id === '') continue
            all.add(id)
            persisted.add(id)
            if (typeof header?.cwd === 'string' && header.cwd !== '') sessionCwd.set(id, header.cwd)
            if (header?.origin !== 'subagent') main.add(id)
          }
        }
      }
    } catch (cause) {
      error = String(cause)
    }

    // ② 进程内活跃会话：补上尚未落盘的（例如刚创建）
    try {
      const live = this.ctx.get?.('sessions')?.list?.()
      if (Array.isArray(live)) {
        for (const session of live) {
          const id = session?.id
          if (typeof id !== 'string' || id === '') continue
          all.add(id)
          // 未出现在持久化里的活跃会话视为普通会话
          if (!persisted.has(id)) main.add(id)
        }
      }
    } catch (cause) {
      error = error ?? String(cause)
    }

    // ③ 工作区：优先按 sessionIds 归属，其次按 cwd 最长前缀匹配
    try {
      const registry = this.ctx.get?.('workspaceRegistry')
      const workspaces = registry?.list?.()
      if (Array.isArray(workspaces)) {
        const byPath = [...workspaces]
          .filter((workspace: any) => typeof workspace?.path === 'string' && workspace.path !== '')
          .sort((a: any, b: any) => b.path.length - a.path.length)
        for (const workspace of workspaces) {
          const title = typeof workspace?.title === 'string' && workspace.title !== '' ? workspace.title : undefined
          if (title === undefined) continue
          for (const sessionId of workspace.sessionIds ?? []) {
            if (typeof sessionId === 'string') sessionWorkspace.set(sessionId, title)
          }
        }
        for (const [sessionId, cwd] of sessionCwd) {
          if (sessionWorkspace.has(sessionId)) continue
          const hit = byPath.find((workspace: any) => cwd === workspace.path || cwd.startsWith(`${workspace.path}/`))
          if (hit !== undefined && typeof hit.title === 'string' && hit.title !== '') sessionWorkspace.set(sessionId, hit.title)
        }
      }
    } catch (cause) {
      error = error ?? String(cause)
    }

    const snapshot: DirectorySnapshot = {
      ok, all, main, sessionWorkspace, sessionCwd, at: Date.now(),
      ...(error === undefined ? {} : { error }),
    }
    this.cache = snapshot
    return snapshot
  }
}
