/**
 * Report DAO 单元测试：内存库验证 CRUD、分页、筛选与加班统计。
 * 运行：npm test（vitest 纯 Node 环境，不依赖 Electron）。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import Database from 'better-sqlite3'
import {
  dedupeDailyReports,
  deleteReport,
  duplicateDailyGroups,
  findOverlappingReports,
  getReport,
  listReports,
  migrate,
  monthlyOvertimeStats,
  overtimeByMonth,
  overtimeInsights,
  overtimeSummary,
  recomputeDayTypes,
  saveReport,
  searchReports
} from '../src/main/db/report'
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
    saveReport(db, daily({ title: '别的', content: '包含订单中心的正文', periodStart: '2026-12-11', periodEnd: '2026-12-11' }))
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

  it('月度统计：12 月正确跨年、非法年月返回零值', () => {
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 1, periodStart: '2026-12-31', periodEnd: '2026-12-31' }))
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 2, periodStart: '2027-01-01', periodEnd: '2027-01-01' }))
    expect(monthlyOvertimeStats(db, '2026-12')).toEqual({ count: 1, total: 1, workday: 1, weekendHoliday: 0 })
    expect(monthlyOvertimeStats(db, '2027-01')).toEqual({ count: 1, total: 2, workday: 2, weekendHoliday: 0 })
    expect(monthlyOvertimeStats(db, '2026-13')).toEqual({ count: 0, total: 0, workday: 0, weekendHoliday: 0 })
    expect(monthlyOvertimeStats(db, 'oops')).toEqual({ count: 0, total: 0, workday: 0, weekendHoliday: 0 })
  })

  it('按日历批量修正日报日期类型：dryRun 只统计，执行后幂等', () => {
    saveReport(db, daily({ dayType: 'workday', periodStart: '2026-12-12', periodEnd: '2026-12-12' })) // 周六 → 应为休息日
    saveReport(db, daily({ dayType: 'weekend', periodStart: '2026-12-14', periodEnd: '2026-12-14' })) // 周一 → 应为工作日
    saveReport(db, daily({ dayType: 'weekend', periodStart: '2026-12-13', periodEnd: '2026-12-13' })) // 周日 → 保持不变
    const cal = { holidays: new Set<string>(), workdays: new Set<string>() }
    expect(recomputeDayTypes(db, cal, { dryRun: true })).toBe(2)
    // dryRun 不落库
    const before = listReports(db, { type: 'daily', page: 1, pageSize: 10 }).items
    expect(before.find((r) => r.periodStart === '2026-12-12')?.dayType).toBe('workday')
    // 正式执行
    expect(recomputeDayTypes(db, cal)).toBe(2)
    const after = listReports(db, { type: 'daily', page: 1, pageSize: 10 }).items
    expect(after.find((r) => r.periodStart === '2026-12-12')?.dayType).toBe('weekend')
    expect(after.find((r) => r.periodStart === '2026-12-14')?.dayType).toBe('workday')
    expect(after.find((r) => r.periodStart === '2026-12-13')?.dayType).toBe('weekend')
    // 幂等：再跑无目标
    expect(recomputeDayTypes(db, cal)).toBe(0)
  })

  it('按日历批量修正：调休补班优先于节假日，可同步重算加班', () => {
    // 2026-12-12 是周六，同时登记为法定节假日与调休补班日 → 补班优先识别为工作日
    saveReport(db, daily({ dayType: 'weekend', workHours: 10, overtimeHours: 10, periodStart: '2026-12-12', periodEnd: '2026-12-12' }))
    const cal = { holidays: new Set(['2026-12-12']), workdays: new Set(['2026-12-12']) }
    expect(recomputeDayTypes(db, cal, { recomputeOvertime: true })).toBe(1)
    const r = listReports(db, { type: 'daily', page: 1, pageSize: 10 }).items[0]
    expect(r.dayType).toBe('workday') // 补班日优先
    expect(r.overtimeHours).toBe(2) // 重算加班 = 工时 10 − 8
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

  it('分页参数兜底：非法页码 / 超大每页被收敛到安全范围', () => {
    for (let i = 1; i <= 12; i++) {
      saveReport(db, daily({ periodStart: `2026-12-${String(i).padStart(2, '0')}`, periodEnd: `2026-12-${String(i).padStart(2, '0')}` }))
    }
    // page=0 / 负数按第 1 页处理
    expect(listReports(db, { type: 'daily', page: 0, pageSize: 5 }).items).toHaveLength(5)
    expect(listReports(db, { type: 'daily', page: -3, pageSize: 5 }).items[0].periodStart).toBe('2026-12-12')
    // pageSize 超过 200 上限、NaN 回退 10
    expect(listReports(db, { type: 'daily', page: 1, pageSize: 100000 }).items).toHaveLength(12)
    expect(listReports(db, { type: 'daily', page: 1, pageSize: Number.NaN }).items).toHaveLength(10)
  })

  it('关键词中的 % 与 _ 按字面匹配（转义通配符）', () => {
    saveReport(db, daily({ title: '100%完成' }))
    saveReport(db, daily({ title: 'A_B', periodStart: '2026-12-11', periodEnd: '2026-12-11' }))
    saveReport(db, daily({ title: '普通标题', periodStart: '2026-12-12', periodEnd: '2026-12-12' }))
    expect(listReports(db, { type: 'daily', keyword: '100%', page: 1, pageSize: 10 }).total).toBe(1)
    expect(listReports(db, { type: 'daily', keyword: 'A_B', page: 1, pageSize: 10 }).total).toBe(1)
    // 单独的 % 不再当作「匹配任意」的通配符
    expect(listReports(db, { type: 'daily', keyword: '%', page: 1, pageSize: 10 }).total).toBe(1)
    expect(listReports(db, { type: 'daily', keyword: '_', page: 1, pageSize: 10 }).total).toBe(1)
  })

  it('日报同日唯一约束：同一天第二篇保存报错', () => {
    saveReport(db, daily())
    expect(() => saveReport(db, daily({ title: '同日第二篇' }))).toThrow()
    // 其他日期不受影响
    expect(saveReport(db, daily({ periodStart: '2026-12-11', periodEnd: '2026-12-11' })).id).toBeGreaterThan(0)
    // 非日报同日不限制
    expect(saveReport(db, daily({ type: 'weekly', periodStart: '2026-12-10', periodEnd: '2026-12-16' })).id).toBeGreaterThan(0)
  })

  it('老库存在同日重复日报时，迁移跳过唯一索引（不炸）', () => {
    // 模拟 v0.2 老库结构（无唯一索引），并预置同日重复数据
    db.exec('DROP TABLE report')
    db.exec(`CREATE TABLE report (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '', period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      day_type TEXT NOT NULL DEFAULT 'workday', overtime_hours REAL NOT NULL DEFAULT 0,
      work_hours REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
    const ins = db.prepare(`INSERT INTO report (type,title,period_start,period_end,created_at,updated_at)
                            VALUES ('daily','重复一','2026-12-10','2026-12-10','x','x')`)
    ins.run()
    ins.run()
    expect(() => migrate(db)).not.toThrow()
    // 无索引约束时查询仍正常
    expect(listReports(db, { type: 'daily', page: 1, pageSize: 10 }).total).toBe(2)
  })

  it('AI 辅助标记：保存与回读一致，老库补列后默认 false', () => {
    const r = saveReport(db, daily({ title: 'AI 初稿', aiAssisted: true }))
    expect(r.aiAssisted).toBe(true)
    expect(getReport(db, r.id)?.aiAssisted).toBe(true)
    // 不带标记的保存为 false
    const plain = saveReport(db, daily({ periodStart: '2026-12-11', periodEnd: '2026-12-11' }))
    expect(plain.aiAssisted).toBe(false)
    // 更新可翻转标记（日期保持不变，避免撞同日唯一约束）
    expect(saveReport(db, { ...daily({ periodStart: '2026-12-11', periodEnd: '2026-12-11' }), id: plain.id, aiAssisted: true }).aiAssisted).toBe(true)

    // v0.3 老库（无 ai_assisted 列）迁移补列，老数据默认 false
    db.exec('DROP TABLE report')
    db.exec(`CREATE TABLE report (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '', period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      day_type TEXT NOT NULL DEFAULT 'workday', overtime_hours REAL NOT NULL DEFAULT 0,
      work_hours REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
    db.prepare(`INSERT INTO report (type,title,period_start,period_end,created_at,updated_at)
                VALUES ('daily','旧数据','2026-12-10','2026-12-10','x','x')`).run()
    migrate(db)
    expect(listReports(db, { type: 'daily', keyword: '旧数据', page: 1, pageSize: 10 }).items[0].aiAssisted).toBe(false)
    expect(saveReport(db, daily({ aiAssisted: true, periodStart: '2026-12-12', periodEnd: '2026-12-12' })).aiAssisted).toBe(true)
  })

  it('全局搜索：跨类型匹配标题与正文，空关键词返回空', () => {
    saveReport(db, daily({ title: '订单中心联调', periodStart: '2026-12-10', periodEnd: '2026-12-10' }))
    saveReport(db, daily({ type: 'weekly', title: '本周总结', content: '订单中心联调完成', periodStart: '2026-12-07', periodEnd: '2026-12-13' }))
    expect(searchReports(db, '订单').length).toBe(2)
    expect(searchReports(db, '订单').map((r) => r.type).sort()).toEqual(['daily', 'weekly'])
    expect(searchReports(db, '  ')).toEqual([])
  })

  it('全局搜索默认返回全部命中，不再静默截断为 20 条；显式 limit 仍生效', () => {
    for (let day = 1; day <= 25; day++) {
      const date = `2027-01-${String(day).padStart(2, '0')}`
      saveReport(db, daily({ title: `批量命中 ${day}`, periodStart: date, periodEnd: date }))
    }
    expect(searchReports(db, '批量命中')).toHaveLength(25)
    expect(searchReports(db, '批量命中', 5)).toHaveLength(5)
  })

  it('同周期重叠查询：包含边界，不命中其他类型', () => {
    saveReport(db, daily({ type: 'weekly', title: 'W1', periodStart: '2026-12-07', periodEnd: '2026-12-13' }))
    saveReport(db, daily({ type: 'weekly', title: 'W2', periodStart: '2026-12-14', periodEnd: '2026-12-20' }))
    expect(findOverlappingReports(db, { type: 'weekly', fromDate: '2026-12-10', toDate: '2026-12-17' }).map((r) => r.title).sort()).toEqual(['W1', 'W2'])
    expect(findOverlappingReports(db, { type: 'monthly', fromDate: '2026-12-01', toDate: '2026-12-31' }).length).toBe(0)
  })

  it('辅助洞察：日均加班、有加班天数、单月最高与连续记录', () => {
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 2, workHours: 10, periodStart: '2026-12-17', periodEnd: '2026-12-17' }))
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 0, workHours: 8, periodStart: '2026-12-18', periodEnd: '2026-12-18' }))
    saveReport(db, daily({ dayType: 'workday', overtimeHours: 1, workHours: 9, periodStart: '2026-11-20', periodEnd: '2026-11-20' }))
    const i = overtimeInsights(db, undefined, undefined, '2026-12-18')
    expect(i.recordedDays).toBe(3)
    expect(i.overtimeDays).toBe(2)
    expect(i.avgDaily).toBeCloseTo(1, 5)
    expect(i.maxMonth).toBe(2)
    expect(i.maxMonthYm).toBe('2026-12')
    expect(i.streak).toBe(2)
  })

  it('重复日报：分组统计、清理保留最新更新的一篇并恢复唯一约束', () => {
    // 模拟 v0.2 老库（无唯一索引）预置同日重复
    db.exec('DROP TABLE report')
    db.exec(`CREATE TABLE report (
      id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '', period_start TEXT NOT NULL, period_end TEXT NOT NULL,
      day_type TEXT NOT NULL DEFAULT 'workday', overtime_hours REAL NOT NULL DEFAULT 0,
      work_hours REAL NOT NULL DEFAULT 0, ai_assisted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
    const ins = db.prepare(`INSERT INTO report (type,title,content,period_start,period_end,created_at,updated_at)
                            VALUES ('daily',?, '', '2026-12-10', '2026-12-10', 'x', ?)`)
    ins.run('旧', '2026-12-10 09:00')
    ins.run('新', '2026-12-10 20:00')
    migrate(db)
    expect(duplicateDailyGroups(db)).toEqual([{ date: '2026-12-10', count: 2 }])
    expect(dedupeDailyReports(db, '2026-12-10')).toBe(1)
    const left = listReports(db, { type: 'daily', page: 1, pageSize: 10 }).items
    expect(left.length).toBe(1)
    expect(left[0].title).toBe('新')
    expect(duplicateDailyGroups(db)).toEqual([])
    expect(() => saveReport(db, daily({ periodStart: '2026-12-11', periodEnd: '2026-12-11' }))).not.toThrow()
  })
})
