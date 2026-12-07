/**
 * 滚动摘要：按会话维度增量维护 ≤800 字摘要。
 * 本地启发式（零 LLM 成本）：保留最近 8 条输入的首行截断；LLM 总结只在 propose 时发生。
 * 黑名单会话完全不进摘要；损坏时丢弃重建。
 */

import type { RollingDigest } from '../../shared/model.js'

export class DigestStore {
  private readonly blacklist = new Set<string>()
  private readonly digests = new Map<string, RollingDigest>()

  private key(kind: 'domain' | 'session', id: string): string {
    return `${kind}:${id}`
  }

  setBlacklist(sessionId: string, blocked: boolean): void {
    if (blocked) this.blacklist.add(sessionId)
    else this.blacklist.delete(sessionId)
  }

  isBlacklisted(sessionId: string): boolean {
    return this.blacklist.has(sessionId)
  }

  push(kind: 'domain' | 'session', id: string, inputId: string, text: string): RollingDigest | undefined {
    if (this.isBlacklisted(kind === 'session' ? id : '')) return undefined
    const key = this.key(kind, id)
    const current = this.digests.get(key) ?? {
      scope: { kind, id }, text: '', updatedAt: new Date().toISOString(),
    }
    const line = `• ${text.replace(/\s+/g, ' ').slice(0, 100)}`
    const lines = current.text === '' ? [] : current.text.split('\n')
    lines.push(line)
    while (lines.length > 8 || lines.join('\n').length > 800) lines.shift()
    const digest: RollingDigest = {
      scope: { kind, id },
      text: lines.join('\n'),
      lastInputId: inputId,
      updatedAt: new Date().toISOString(),
    }
    this.digests.set(key, digest)
    return digest
  }

  get(kind: 'domain' | 'session', id: string): RollingDigest | undefined {
    return this.digests.get(this.key(kind, id))
  }

  clear(): void {
    this.digests.clear()
  }

  exportAll(): RollingDigest[] {
    return [...this.digests.values()]
  }

  importAll(items: RollingDigest[]): void {
    for (const item of items) this.digests.set(this.key(item.scope.kind, item.scope.id), item)
  }
}
