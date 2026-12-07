/**
 * 宿主侧小工具：内容 hash 与原子写 JSON 文件。
 * 被 store/assets、store/records、collector 共用。
 */

import { createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function textHash(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/** 原子写：tmp + rename；自动建目录。 */
export function atomicWrite(file: string, data: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  writeFileSync(tmp, data, 'utf8')
  renameSync(tmp, file)
}

/** 防抖器：多次调用合并为一次落盘。 */
export function createDebouncer(fn: () => void, ms = 400): { schedule(): void; flush(): void } {
  let timer: NodeJS.Timeout | undefined
  return {
    schedule() {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        fn()
      }, ms)
    },
    flush() {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      fn()
    },
  }
}
