/**
 * 调度：每 50 条新输入 + 每日上限 1 次自动触发总结；手动触发每小时限 1 次。
 * 计数与配额经 state/scheduler.json 跨重启恢复；进程内互斥防并发。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

interface SchedulerState {
  counter: number
  dayKey: string
  dailyRuns: number
  lastManualAt: string
  lastAutoAt: string
  running: boolean
}

const EMPTY: SchedulerState = {
  counter: 0, dayKey: '', dailyRuns: 0, lastManualAt: '', lastAutoAt: '', running: false,
}

function dayKeyOf(at = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

export class EvolveScheduler {
  private state: SchedulerState = { ...EMPTY }
  private readonly file: string

  constructor(stateDir: string) {
    this.file = join(stateDir, 'scheduler.json')
    mkdirSync(dirname(this.file), { recursive: true })
    this.load()
  }

  private load(): void {
    if (!existsSync(this.file)) return
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<SchedulerState>
      const today = dayKeyOf()
      this.state = {
        counter: parsed.counter ?? 0,
        dayKey: parsed.dayKey ?? today,
        dailyRuns: parsed.dayKey === today ? parsed.dailyRuns ?? 0 : 0,
        lastManualAt: parsed.lastManualAt ?? '',
        lastAutoAt: parsed.lastAutoAt ?? '',
        running: false,
      }
    } catch {
      this.state = { ...EMPTY, dayKey: dayKeyOf() }
    }
  }

  private save(): void {
    writeFileSync(this.file, JSON.stringify(this.state, null, 2))
  }

  private resetIfNewDay(): void {
    const today = dayKeyOf()
    if (this.state.dayKey !== today) {
      this.state.dayKey = today
      this.state.dailyRuns = 0
    }
  }

  /** 每条用户输入记录后调用。返回是否应触发自动总结。 */
  onInputRecorded(): boolean {
    this.resetIfNewDay()
    if (this.state.running) return false
    this.state.counter += 1
    if (this.state.counter < 50) {
      this.save()
      return false
    }
    this.state.counter = 0
    if (this.state.dailyRuns >= 1) {
      this.save()
      return false
    }
    this.state.dailyRuns += 1
    this.state.lastAutoAt = new Date().toISOString()
    this.save()
    return true
  }

  /** 手动触发限流：每小时 1 次。 */
  canRunManually(): boolean {
    const last = this.state.lastManualAt === '' ? 0 : Date.parse(this.state.lastManualAt)
    return Number.isNaN(last) || Date.now() - last >= 3_600_000
  }

  begin(kind: 'auto' | 'manual'): boolean {
    if (this.state.running) return false
    if (kind === 'manual') {
      if (!this.canRunManually()) return false
      this.state.lastManualAt = new Date().toISOString()
    }
    this.state.running = true
    this.save()
    return true
  }

  end(): void {
    this.state.running = false
    this.save()
  }
}
