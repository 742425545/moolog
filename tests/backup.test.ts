/** 备份滚动清理纯逻辑单测 */
import { describe, expect, it } from 'vitest'
import { selectExpiredBackups } from '../src/shared/backup'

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
