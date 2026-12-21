/**
 * 设置读写：key-value 形式存 JSON 字符串，读取时反序列化为对应实体。
 * - getSetting/setSetting：SettingsMap 内的键，带类型与默认值逐字段补齐；
 * - getSettings/setSettings：通用原始读写（backupStatus 等非设置键、AI 密钥加密层使用）。
 */
import type { DatabaseType } from './types'
import { DEFAULT_SETTINGS, type SettingsKey, type SettingsMap } from '@shared/settings'

/** 原始读取：返回库内 JSON（可能缺字段），不存在或解析失败时返回 fallback */
export function getSettings<T>(db: DatabaseType, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return fallback
  try {
    return JSON.parse(row.value) as T
  } catch {
    return fallback
  }
}

/** 原始保存（序列化为 JSON 覆盖写入） */
export function setSettings(db: DatabaseType, key: string, value: unknown): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value))
}

/** 类型化读取：与默认值逐字段合并（老库缺字段自动补齐，不回写库） */
export function getSetting<K extends SettingsKey>(db: DatabaseType, key: K): SettingsMap[K] {
  const raw = getSettings<Partial<SettingsMap[K]>>(db, key, {})
  return { ...DEFAULT_SETTINGS[key], ...raw } as SettingsMap[K]
}

/** 类型化保存 */
export function setSetting<K extends SettingsKey>(db: DatabaseType, key: K, value: SettingsMap[K]): void {
  setSettings(db, key, value)
}
