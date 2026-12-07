/**
 * 资产 schema 迁移链：当前仅 v1。
 * 未来版本在此追加 MIGRATIONS 条目（from → to 单步转换）；迁移失败 → 抛出，调用方备份 .bak。
 */

export const SCHEMA_VERSION = 1

export function migrateAsset(raw: { version?: number; items?: unknown[] }): { version: number; items: unknown[] } {
  const version = typeof raw.version === 'number' ? raw.version : 1
  if (version > SCHEMA_VERSION) {
    throw new Error(`asset schema version ${version} is newer than supported ${SCHEMA_VERSION}`)
  }
  // v1 → 当前：直通。未来：for (let v = version; v < SCHEMA_VERSION; v++) items = STEP[v](items)
  return { version: SCHEMA_VERSION, items: raw.items ?? [] }
}
