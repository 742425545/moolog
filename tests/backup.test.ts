/** 备份相关单测：滚动清理纯逻辑 + VACUUM INTO 快照机制（主进程备份的底层依赖） */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { classifyBackupFile, selectExpiredBackups, selectExpiredSnapshots, SNAPSHOT_KEEP } from '../src/shared/backup'

describe('selectExpiredBackups 滚动清理', () => {
  const files = [
    'moolog-20260103.db',
    'moolog-before-restore-20260101-120000.db', // 还原前快照，不参与清理
    'moolog-20260101.db',
    'readme.txt', // 无关文件不动
    'moolog-20260102.db'
  ]

  it('超出保留份数时返回最旧的备份', () => {
    expect(selectExpiredBackups(files, 2)).toEqual(['moolog-20260101.db'])
  })

  it('未超出保留份数时不删任何文件', () => {
    expect(selectExpiredBackups(files, 5)).toEqual([])
  })

  it('keepCount=0 时清空全部按命名规则的备份', () => {
    expect(selectExpiredBackups(files, 0)).toEqual([
      'moolog-20260101.db',
      'moolog-20260102.db',
      'moolog-20260103.db'
    ])
  })

  it('空目录安全', () => {
    expect(selectExpiredBackups([], 7)).toEqual([])
  })
})

describe('还原前快照滚动清理与分类', () => {
  it('快照只保留最近 keepCount 份，超出删最旧', () => {
    const files = [
      'moolog-before-restore-20260101-120000.db',
      'moolog-before-restore-20260102-120000.db',
      'moolog-before-restore-20260103-120000.db',
      'moolog-before-restore-20260104-120000.db',
      'moolog-20260103.db',
      'readme.txt'
    ]
    expect(selectExpiredSnapshots(files)).toEqual(['moolog-before-restore-20260101-120000.db'])
    expect(selectExpiredSnapshots(files).length).toBe(4 - SNAPSHOT_KEEP)
  })

  it('快照不足保留份数时不删', () => {
    expect(selectExpiredSnapshots(['moolog-before-restore-20260101-120000.db'])).toEqual([])
  })

  it('备份文件分类：自动 / 快照 / 手动（其他 .db）', () => {
    expect(classifyBackupFile('moolog-20260103.db')).toBe('auto')
    expect(classifyBackupFile('moolog-before-restore-20260101-120000.db')).toBe('snapshot')
    expect(classifyBackupFile('moolog-backup-20260101.db')).toBe('manual')
  })
})

describe('VACUUM INTO 备份快照', () => {
  /** 建一个临时目录（用例各自独立，收尾整体清理） */
  function tempDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'moolog-backup-test-'))
  }

  it('导出的快照是完整可读的 SQLite 库', () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE report (id INTEGER PRIMARY KEY, title TEXT)')
    db.prepare('INSERT INTO report (title) VALUES (?)').run('牛马日志')
    const dir = tempDir()
    const file = path.join(dir, 'snap.db')
    // 与主进程 data.ts 的 vacuumInto 同一口径：路径单引号转义
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`)
    const reopen = new Database(file, { readonly: true })
    expect(reopen.prepare('SELECT title FROM report').get()).toEqual({ title: '牛马日志' })
    reopen.close()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('目标已存在时报错（备份方必须先判重 / 清理，与每日备份逻辑呼应）', () => {
    const db = new Database(':memory:')
    db.exec('CREATE TABLE report (id INTEGER PRIMARY KEY)')
    const dir = tempDir()
    const file = path.join(dir, 'snap.db')
    db.exec(`VACUUM INTO '${file}'`)
    expect(() => db.exec(`VACUUM INTO '${file}'`)).toThrow()
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
