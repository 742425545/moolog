/**
 * 数据库启动与坏库隔离：连接失败时先关闭 SQLite 句柄，
 * 否则 Windows 不允许重命名仍被打开的文件，自愈会退化为启动失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { migrate } from './report'

/** 打开 MooLog 数据库并完成迁移；初始化失败时确保关闭连接后再抛出 */
export function openAppDatabase(dbPath: string): Database.Database {
  const db = new Database(dbPath)
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('synchronous = NORMAL')
    migrate(db)
    return db
  } catch (err) {
    try {
      db.close()
    } catch {
      /* 初始化阶段的连接可能已失效，关闭失败不覆盖原始错误 */
    }
    throw err
  }
}

/** 把损坏的库及 WAL/SHM 文件改名隔离，返回隔离后的绝对路径列表 */
export function isolateBrokenDatabaseFiles(dir: string, stamp: string): string[] {
  const isolated: string[] = []
  for (const suffix of ['', '-wal', '-shm']) {
    const src = path.join(dir, `moolog.db${suffix}`)
    if (!fs.existsSync(src)) continue
    const dest = path.join(dir, `moolog.db.broken-${stamp}${suffix}`)
    fs.renameSync(src, dest)
    isolated.push(dest)
  }
  return isolated
}
