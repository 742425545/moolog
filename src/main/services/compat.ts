/**
 * 启动兼容开关：存 userData/compat.json（独立于 SQLite——
 * 必须在 app ready 之前读取，而那时数据库尚未初始化）。
 */
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { CompatSettings } from '@shared/types'

const DEFAULT: CompatSettings = { disableGpu: false }

function flagFile(): string {
  return path.join(app.getPath('userData'), 'compat.json')
}

/** 读取兼容开关（文件不存在 / 损坏时返回默认值） */
export function readCompat(): CompatSettings {
  try {
    const v = JSON.parse(fs.readFileSync(flagFile(), 'utf8')) as Partial<CompatSettings>
    return { disableGpu: v?.disableGpu === true }
  } catch {
    return { ...DEFAULT }
  }
}

/** 写入兼容开关（下次启动生效） */
export function writeCompat(v: CompatSettings): void {
  fs.mkdirSync(app.getPath('userData'), { recursive: true })
  fs.writeFileSync(flagFile(), JSON.stringify(v, null, 2))
}
