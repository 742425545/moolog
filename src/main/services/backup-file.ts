/**
 * 备份文件校验：只读打开、quick_check、检查 MooLog 核心表结构。
 * 独立成纯 Node 模块便于单测；校验通过后才允许覆盖当前数据。
 */
import Database from 'better-sqlite3'

/** 还原备份必须存在的 report 核心列（后续版本新增列可由 migrate 补齐） */
const REQUIRED_REPORT_COLUMNS = [
  'id', 'type', 'title', 'content', 'period_start', 'period_end',
  'day_type', 'overtime_hours', 'created_at', 'updated_at'
]

/** 校验备份文件是否为可用的 MooLog 数据库；返回 null 表示通过，否则返回错误文案 */
export function verifyBackupFile(file: string): string | null {
  let probe: Database.Database
  try {
    probe = new Database(file, { readonly: true })
  } catch (err) {
    return `无法读取备份文件（不是有效的 SQLite 数据库）：${(err as Error).message}`
  }
  try {
    const check = probe.pragma('quick_check', { simple: true }) as unknown
    if (String(check).toLowerCase() !== 'ok') return `备份文件完整性检查未通过：${String(check)}`
    const columns = new Set(
      (probe.prepare('PRAGMA table_info(report)').all() as Array<{ name: string }>).map((c) => c.name)
    )
    if (!columns.size) return '所选文件不是 MooLog 的备份（缺少 report 表）'
    const missing = REQUIRED_REPORT_COLUMNS.filter((name) => !columns.has(name))
    if (missing.length) return `所选文件不是 MooLog 的备份（report 表缺少字段：${missing.join('、')}）`
    return null
  } catch (err) {
    return `无法读取备份文件（不是有效的 SQLite 数据库）：${(err as Error).message}`
  } finally {
    probe.close()
  }
}
