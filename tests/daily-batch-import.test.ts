/** AI 批量补录落库：入参校验、冲突跳过/覆盖与整批事务回滚单测 */
import { beforeEach, describe, expect, it } from 'vitest'
import Database from 'better-sqlite3'
import { migrate, findExistingDailies, getReport, listReports, saveReport } from '../src/main/db/report'
import { importDailyBatchChecked, prepareDailyBatchImport } from '../src/main/services/daily-batch-import'
import type { DailyBatchImportItem } from '../src/shared/types'

let db: Database.Database

function item(over: Partial<DailyBatchImportItem> = {}): DailyBatchImportItem {
  return {
    date: '2026-12-22',
    title: '需求评审与订单接口联调',
    content: '## 今日完成\n- 参加需求评审，整理会议纪要\n- 完成订单列表接口联调',
    workHours: 8,
    overtimeHours: 0,
    dayType: 'workday',
    conflictMode: 'skip',
    ...over
  }
}

function count(): number {
  return listReports(db, { type: 'daily', page: 1, pageSize: 50 }).total
}

beforeEach(() => {
  db = new Database(':memory:')
  migrate(db)
})

describe('prepareDailyBatchImport 入参校验', () => {
  it('空批、非数组、非法字段、重复日期与越界工时均拒绝', () => {
    expect(prepareDailyBatchImport([])).toEqual({ ok: false, error: '没有可录入的日报' })
    expect(prepareDailyBatchImport('x').ok).toBe(false)
    expect(prepareDailyBatchImport([null]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ date: '2026/12/22' })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ title: '  ' })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ content: ' ' })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item(), item({ title: '另一篇' })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ workHours: 25 })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ overtimeHours: 9, workHours: 8 })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ dayType: 'nonsense' as DailyBatchImportItem['dayType'] })]).ok).toBe(false)
    expect(prepareDailyBatchImport([item({ conflictMode: 'x' as DailyBatchImportItem['conflictMode'] })]).ok).toBe(false)
  })

  it('整批合法时保留各篇冲突处理选择并 trim 标题', () => {
    const r = prepareDailyBatchImport([item({ title: '  标题  ' }), item({ date: '2026-12-23', conflictMode: 'overwrite' })])
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.items[0].title).toBe('标题')
      expect(r.items[1].conflictMode).toBe('overwrite')
    }
  })
})

describe('importDailyBatchChecked 批量录入', () => {
  it('多天一次写入，全部标记 AI 辅助并按日历口径保存', () => {
    const res = importDailyBatchChecked(db, [
      item(),
      item({ date: '2026-12-23', title: '修复登录页超时问题', content: '## 今日完成\n- 修复登录页偶发超时问题' }),
      item({ date: '2026-12-26', title: '周六加班', content: '- 发布', workHours: 9, overtimeHours: 9, dayType: 'weekend' })
    ])
    expect(res).toEqual({ ok: true, value: { created: 3, updated: 0, skipped: 0 } })
    expect(count()).toBe(3)
    const sat = listReports(db, { type: 'daily', fromDate: '2026-12-26', toDate: '2026-12-26', page: 1, pageSize: 10 }).items[0]
    expect(sat).toMatchObject({ dayType: 'weekend', workHours: 9, overtimeHours: 9, aiAssisted: true })
    expect(sat.content).toBe('- 发布')
    const wed = listReports(db, { type: 'daily', fromDate: '2026-12-23', toDate: '2026-12-23', page: 1, pageSize: 10 }).items[0]
    expect(wed.content).toContain('修复登录页偶发超时问题')
  })

  it('已有日报：skip 保留原篇并计数，overwrite 覆盖同一条记录（id 不变、标记 AI）', () => {
    const old = saveReport(db, {
      type: 'daily',
      title: '旧日报',
      content: '旧正文',
      periodStart: '2026-12-22',
      periodEnd: '2026-12-22',
      dayType: 'workday',
      workHours: 8,
      overtimeHours: 0,
      aiAssisted: false
    })
    const skipped = importDailyBatchChecked(db, [
      item(),
      item({ date: '2026-12-23', title: '新增一天' })
    ])
    expect(skipped).toEqual({ ok: true, value: { created: 1, updated: 0, skipped: 1 } })
    expect(getReport(db, old.id)?.title).toBe('旧日报')

    const overwritten = importDailyBatchChecked(db, [item({ conflictMode: 'overwrite' })])
    expect(overwritten).toEqual({ ok: true, value: { created: 0, updated: 1, skipped: 0 } })
    const now = getReport(db, old.id)!
    expect(now.id).toBe(old.id)
    expect(now.title).toBe('需求评审与订单接口联调')
    expect(now.content).toContain('完成订单列表接口联调')
    expect(now.aiAssisted).toBe(true)
    expect(count()).toBe(2) // 没有新建重复日期
  })

  it('事务原子性：中途数据库失败时整批回滚，不留半成功数据', () => {
    db.exec(`CREATE TRIGGER fail_on_second_day BEFORE INSERT ON report
             WHEN NEW.period_start = '2026-12-24'
             BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`)
    const res = importDailyBatchChecked(db, [
      item({ date: '2026-12-22' }),
      item({ date: '2026-12-24' })
    ])
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain('未写入任何日报')
    expect(count()).toBe(0)
  })

  it('findExistingDailies 只返回存在的日期与最新篇目', () => {
    const a = saveReport(db, { ...item({ date: '2026-12-22', title: '已存在A' }), type: 'daily', periodStart: '2026-12-22', periodEnd: '2026-12-22', aiAssisted: false })
    expect(findExistingDailies(db, ['2026-12-22', '2026-12-23', 'bad-date'])).toEqual({
      '2026-12-22': { id: a.id, title: '已存在A' }
    })
  })
})
