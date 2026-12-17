/**
 * Report DAO 单元测试：内存库验证 CRUD、分页、筛选与加班统计。
 * 运行：npm test（vitest 纯 Node 环境，不依赖 Electron）。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import { deleteReport, getReport, listReports, migrate, monthlyOvertimeStats, overtimeByMonth, overtimeSummary, saveReport } from '../src/main/db/report'
import type { ReportSaveRequest } from '../src/shared/types'

let db: Database.Database

/** 构造一条保存入参的快捷函数 */
function daily(over: Partial<ReportSaveRequest> = {}): ReportSaveRequest {
  return {
    type: 'daily',
    title: '测试日报',
    content: '## 今日完成\n- 某事项',
    periodStart: '2026-12-10',
    periodEnd: '2026-12-10',
    dayType: 'workday',
    workHours: 8,
    overtimeHours: 0,
    ...over
  }
}

beforeEach(() => {
  db = new Database(':memory:')
  migrate(db)
})

describe('报表 DAO', () => {
  it('新建返回完整实体，字段含创建时间', () => {
    const r = saveReport(db, daily())
    expect(r.id).toBeGreaterThan(0)
    expect(r.createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
    expect(getReport(db, r.id)?.title).toBe('测试日报')
  })

  it('更新保留 id 与创建时间', () => {
    const r = saveReport(db, daily())
    const updated = saveReport(db, { ...daily({ title: '改后标题' }), id: r.id })
    expect(updated.id).toBe(r.id)
    expect(updated.title).toBe('改后标题')
    expect(updated.createdAt).toBe(r.createdAt)
  })

  it('删除后查询返回 null', () => {
    const r = saveReport(db, daily())
    expect(deleteReport(db, r.id)).toBe(true)
    expect(getReport(db, r.id)).toBeNull()
    expect(deleteReport(db, r.id)).toBe(false)
  })

  it('分页：total 与页内条数正确，按日期倒序', () => {
    for (let i = 1; i <= 12; i++) {
      saveReport(db, daily({ periodStart: `2026-12-${String(i).padStart(2, '0')}`, periodEnd: `2026-12-${String(i).padStart(2, '0')}` }))
    }
    const page1 = listReports(db, { type: 'daily', page: 1, pageSize: 10 })
    expect(page1.total).toBe(12)
    expect(page1.items).toHaveLength(10)
    expect(page1.items[0].periodStart).toBe('2026-12-12') // 倒序
    const page2 = listReports(db, { type: 'daily', page: 2, pageSize: 10 })
    expect(page2.items).toHaveLength(2)
  })

  it('关键词同时匹配标题与正文', () => {
    saveReport(db, daily({ title: '订单联调' }))
    saveReport(db, daily({ title: '别的', content: '包含订单中心的正文' }))
    expect(listReports(db, { type: 'daily', keyword: '订单', page: 1, pageSize: 10 }).total).toBe(2)
    expect(listReports(db, { type: 'daily', keyword: '不存在', page: 1, pageSize: 10 }).total).toBe(0)
  })

  it('日期类型与日期范围筛选', () => {
    saveReport(db, daily({ dayType: 'weekend', overtimeHours: 2, periodStart: '2026-12-12', periodEnd: '2026-12-12' }))
    saveReport(db, daily({ dayType: 'workday', periodStart: '2026-12-15', periodEnd: '2026-12-15' }))
    expect(listReports(db, { type: 'daily', dayType: 'weekend', page: 1, pageSize: 10 }).total).toBe(1)
    expect(listReports(db, { type: 'daily', fromDate: '2026-12-14', toDate: '2026-12-31', page: 1, pageSize: 10 }).total).toBe(1)
  })

  it('类型隔离：周报与日报互不干扰', () => {
    saveReport(db, daily())
    saveReport(db, daily({ type: 'weekly', periodStart: '2026-12-07', periodEnd: '2026-12-13' }))
    expect(listReports(db, { type: 'daily', page: 1, pageSize: 10 }).total).toBe(1)
    expect(listReports(db, { type: 'weekly', page: 1, pageSize: 10 }).total).toBe(1)
  })

  it('月度加班统计按日期类型分桶', () => {
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 1.5, periodStart: '2026-12-01', periodEnd: '2026-12-01' }))
    saveReport(db, daily({ dayType: 'weekend', overtimeHours: 2, periodStart: '2026-12-05', periodEnd: '2026-12-05' }))
    saveReport(db, daily({ dayType: 'holiday', overtimeHours: 3, periodStart: '2026-12-08', periodEnd: '2026-12-08' }))
    saveReport(db, daily({ periodStart: '2026-11-30', periodEnd: '2026-11-30' })) // 非本月，不计入
    const s = monthlyOvertimeStats(db, '2026-12')
    expect(s.count).toBe(3)
    expect(s.total).toBe(6.5)
    expect(s.workday).toBe(1.5)
    expect(s.weekendHoliday).toBe(5)
  })

  it('加班汇总：可选范围过滤 + 三桶分计 + 工时合计', () => {
    saveReport(db, daily({ dayType: 'workday', workHours: 9.5, overtimeHours: 1.5, periodStart: '2026-11-20', periodEnd: '2026-11-20' }))
    saveReport(db, daily({ dayType: 'weekend', workHours: 2, overtimeHours: 2, periodStart: '2026-12-05', periodEnd: '2026-12-05' }))
    saveReport(db, daily({ dayType: 'holiday', workHours: 3, overtimeHours: 3, periodStart: '2026-12-08', periodEnd: '2026-12-08' }))
    saveReport(db, daily({ periodStart: '2026-12-10', periodEnd: '2026-12-10' })) // 无加班，计入篇数
    const all = overtimeSummary(db)
    expect(all).toEqual({ count: 4, workTotal: 22.5, total: 6.5, workday: 1.5, weekend: 2, holiday: 3 })
    const dec = overtimeSummary(db, '2026-12-01', '2026-12-31')
    expect(dec.count).toBe(3)
    expect(dec.total).toBe(5)
  })

  it('老库迁移：无 work_hours 列的旧表自动补列且默认 0', () => {
    // 模拟 v0.1 老库结构
    db.exec('DROP TABLE report')
    db.exec(`CREATE TABLE report (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '', period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      day_type TEXT NOT NULL DEFAULT 'workday', overtime_hours REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
    db.prepare(`INSERT INTO report (type,title,period_start,period_end,created_at,updated_at)
                VALUES ('daily','旧数据','2026-11-01','2026-11-01','x','x')`).run()
    migrate(db) // 幂等迁移应补列
    const r = saveReport(db, daily()) // 新数据写入不报错
    expect(r.workHours).toBe(8)
    const old = listReports(db, { type: 'daily', keyword: '旧数据', page: 1, pageSize: 10 }).items[0]
    expect(old.workHours).toBe(0) // 老数据默认 0（未记录）
  })

  it('按月加班明细：分组聚合、月份升序', () => {
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 1, periodStart: '2026-12-01', periodEnd: '2026-12-01' }))
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 2, periodStart: '2026-12-15', periodEnd: '2026-12-15' }))
    saveReport(db, daily({ dayType: 'weekend', overtimeHours: 4, periodStart: '2026-11-07', periodEnd: '2026-11-07' }))
    const months = overtimeByMonth(db)
    expect(months.map((m) => m.ym)).toEqual(['2026-11', '2026-12'])
    expect(months[1]).toEqual({ ym: '2026-12', workday: 3, weekend: 0, holiday: 0 })
  })
})
