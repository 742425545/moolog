/** 数据库启动/坏库隔离回归：必须在重命名隔离前关闭失败的 SQLite 句柄（Windows 文件锁）。 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { isolateBrokenDatabaseFiles, openAppDatabase } from '../src/main/db/open'

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'moolog-open-test-'))
}

describe('openAppDatabase / 损坏库隔离', () => {
  it('损坏库打开失败后先释放句柄，可被改名隔离并重新创建空库', () => {
    const dir = tempDir()
    const file = path.join(dir, 'moolog.db')
    try {
      fs.writeFileSync(file, Buffer.alloc(8192, 7))
      expect(() => openAppDatabase(file)).toThrow()
      // 若失败连接未关闭，Windows 下 rename 会抛共享冲突，这里会直接失败
      const isolated = isolateBrokenDatabaseFiles(dir, '20261229-120000')
      expect(isolated).toHaveLength(1)
      expect(fs.existsSync(file)).toBe(false)
      const db = openAppDatabase(file)
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
      expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(['report', 'settings']))
      db.close()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('正常初始化继续补齐旧库缺失列', () => {
    const dir = tempDir()
    const file = path.join(dir, 'moolog.db')
    try {
      const old = new Database(file)
      old.exec("CREATE TABLE report (id INTEGER PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', period_start TEXT NOT NULL, period_end TEXT NOT NULL, day_type TEXT NOT NULL DEFAULT 'workday', overtime_hours REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)")
      old.close()
      const db = openAppDatabase(file)
      const cols = db.prepare('PRAGMA table_info(report)').all() as Array<{ name: string }>
      expect(cols.map((c) => c.name)).toEqual(expect.arrayContaining(['work_hours', 'ai_assisted']))
      db.close()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
