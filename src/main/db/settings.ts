/**
 * 设置读写：key-value 形式存 JSON 字符串，读取时反序列化为对应实体。
 */
import type { DatabaseType } from './types'

/** 读取设置并反序列化；不存在或解析失败时返回传入的默认值 */
export function getSettings<T>(db: DatabaseType, key: string, fallback: T): T {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  if (!row) return fallback
  try {
    return JSON.parse(row.value) as T
  } catch {
    return fallback
  }
}

/** 保存设置（序列化为 JSON 覆盖写入） */
export function setSettings(db: DatabaseType, key: string, value: unknown): void {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value))
}
