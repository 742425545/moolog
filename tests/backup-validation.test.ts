/** 备份校验回归：拒绝只有 report 表壳、缺核心列的其它 SQLite 数据库。 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { verifyBackupFile } from '../src/main/services/backup-file'

function tempDb(name: string): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moolog-verify-test-'))
  return { dir, file: path.join(dir, name) }
}

describe('verifyBackupFile', () => {
  it('接受具备核心 report 列的 MooLog 备份', () => {
    const { dir, file } = tempDb('ok.db')
    try {
      const db = new Database(file)
      db.exec("CREATE TABLE report (id INTEGER PRIMARY KEY, type TEXT, title TEXT, content TEXT, period_start TEXT, period_end TEXT, day_type TEXT, overtime_hours REAL, created_at TEXT, updated_at TEXT)")
      db.close()
      expect(verifyBackupFile(file)).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('拒绝只有 id/title 的同名 report 表', () => {
    const { dir, file } = tempDb('foreign.db')
    try {
      const db = new Database(file)
      db.exec('CREATE TABLE report (id INTEGER PRIMARY KEY, title TEXT)')
      db.close()
      const invalid = verifyBackupFile(file)
      expect(invalid).toContain('report 表缺少字段')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('拒绝损坏文件与没有 report 表的数据库', () => {
    const { dir, file } = tempDb('bad.db')
    const { dir: otherDir, file: empty } = tempDb('empty.db')
    try {
      fs.writeFileSync(file, 'not a sqlite database')
      expect(verifyBackupFile(file)).toContain('无法读取备份文件')
      const db = new Database(empty)
      db.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)')
      db.close()
      expect(verifyBackupFile(empty)).toContain('缺少 report 表')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(otherDir, { recursive: true, force: true })
    }
  })
})
