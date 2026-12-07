/**
 * 资产存储：domains/specs/rules/validators 四类文件。
 * 读侧由 registry/resolve 完成；本文件只管「读文件 + 校验 + 原子写 + .bak」。
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Domain, Rule, Spec, Validator } from '../../shared/model.js'
import { atomicWrite } from '../util.js'

export interface AssetBundle {
  domains: Domain[]
  specs: Spec[]
  rules: Rule[]
  validators: Validator[]
}

export type AssetKind = 'domains' | 'specs' | 'rules' | 'validators'

function readAssetFile(file: string): { version: number; items: unknown[] } | undefined {
  if (!existsSync(file)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; items?: unknown[] }
    if (typeof parsed.version !== 'number' || !Array.isArray(parsed.items)) return undefined
    return { version: parsed.version, items: parsed.items }
  } catch {
    // 损坏文件：备份后按缺失处理
    try {
      renameSync(file, `${file}.bak`)
    } catch { /* 忽略备份失败 */ }
    return undefined
  }
}

function writeAssetFile(file: string, items: unknown[]): void {
  if (existsSync(file)) {
    try {
      writeFileSync(`${file}.bak`, readFileSync(file, 'utf8'), 'utf8')
    } catch { /* 备份失败不阻断 */ }
  }
  atomicWrite(file, JSON.stringify({ version: 1, items }, null, 2))
}

/** 逐条最小校验：有 id 即收录，坏条目跳过并告警。 */
function filterValid<T extends { id: string }>(items: unknown[], kind: string): T[] {
  const out: T[] = []
  for (const item of items) {
    if (item !== null && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      out.push(item as T)
    } else {
      console.warn(`[prompt-studio] ${kind}.json 存在无 id 条目，已跳过`)
    }
  }
  return out
}

export function readBundle(dir: string): AssetBundle {
  const read = <T extends { id: string }>(kind: AssetKind): T[] => {
    const raw = readAssetFile(join(dir, `${kind}.json`))
    return raw === undefined ? [] : filterValid<T>(raw.items, kind)
  }
  return {
    domains: read<Domain>('domains'),
    specs: read<Spec>('specs'),
    rules: read<Rule>('rules'),
    validators: read<Validator>('validators'),
  }
}

export function writeBundleFile(dir: string, kind: AssetKind, items: unknown[]): void {
  writeAssetFile(join(dir, `${kind}.json`), items)
}
