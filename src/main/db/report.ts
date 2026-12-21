/**
 * 报表 DAO：所有函数接收 Database 实例（而非单例），
 * 便于单元测试传入内存库；列名 snake_case 与实体 camelCase 在本文件内映射。
 */
import type { DatabaseType } from './types'
import type {
  DayType,
  MonthlyOvertime,
  OvertimeSummary,
  PageResult,
  Report,
  ReportListQuery,
  ReportSaveRequest
} from '../../shared/types'

/** 建表 + 列迁移（幂等，可重复执行；老库自动补新列） */
export function migrate(db: DatabaseType): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS report (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      type           TEXT    NOT NULL,
      title          TEXT    NOT NULL,
      content        TEXT    NOT NULL DEFAULT '',
      period_start   TEXT    NOT NULL,
      period_end     TEXT    NOT NULL,
      day_type       TEXT    NOT NULL DEFAULT 'workday',
      overtime_hours REAL    NOT NULL DEFAULT 0,
      created_at     TEXT    NOT NULL,
      updated_at     TEXT    NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_report_type_start ON report(type, period_start DESC);
    CREATE TABLE IF NOT EXISTS settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
  // v0.2：新增当日工作时长列（已有库自动补列，老数据默认 0 表示未记录）
  const cols = db.prepare('PRAGMA table_info(report)').all() as Array<{ name: string }>
  if (!cols.find((c) => c.name === 'work_hours')) {
    db.exec('ALTER TABLE report ADD COLUMN work_hours REAL NOT NULL DEFAULT 0')
  }
  // v0.4：AI 辅助初稿标记列（老库自动补列，默认 0 = 纯手写）
  if (!cols.find((c) => c.name === 'ai_assisted')) {
    db.exec('ALTER TABLE report ADD COLUMN ai_assisted INTEGER NOT NULL DEFAULT 0')
  }
  // v0.3：日报「一天一篇」唯一约束（「写日报」入口与加班统计都以同日唯一为前提）。
  // 老库已有同日重复时跳过建索引（避免迁移失败），待用户自行清理后再补上。
  const dup = db
    .prepare(`SELECT COUNT(*) AS c FROM (SELECT period_start FROM report WHERE type = 'daily' GROUP BY period_start HAVING COUNT(*) > 1)`)
    .get() as { c: number }
  if (dup.c === 0) {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_report_daily_date ON report(period_start) WHERE type = 'daily'`)
  }
}

/** 行值 → 数字（老库迁移前的 NULL/缺列视为 0，含义为「未记录」） */
function toNum(v: unknown): number {
  return typeof v === 'number' ? v : 0
}

/** 数据库行 → 实体（snake_case → camelCase） */
function rowToReport(r: Record<string, unknown>): Report {
  return {
    id: r.id as number,
    type: r.type as Report['type'],
    title: r.title as string,
    content: r.content as string,
    periodStart: r.period_start as string,
    periodEnd: r.period_end as string,
    dayType: r.day_type as DayType,
    workHours: toNum(r.work_hours),
    overtimeHours: toNum(r.overtime_hours),
    aiAssisted: r.ai_assisted === 1,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string
  }
}

/** 当前时间字符串 YYYY-MM-DD HH:mm */
export function nowStr(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 分页查询报表：类型必选；关键词模糊匹配标题与正文；
 * dayType 仅在日报列表下生效；日期范围按 period_start 过滤（含边界）。
 */
export function listReports(db: DatabaseType, q: ReportListQuery): PageResult<Report> {
  const where: string[] = ['type = @type']
  // ESCAPE '\' + 转义：关键词中的 % / _ / \ 按字面匹配，不被当作通配符
  if (q.keyword) where.push(`(title LIKE @kw ESCAPE '\\' OR content LIKE @kw ESCAPE '\\')`)
  if (q.dayType) where.push('day_type = @dayType')
  if (q.fromDate) where.push('period_start >= @fromDate')
  if (q.toDate) where.push('period_start <= @toDate')
  const whereSql = where.join(' AND ')
  // 分页参数兜底（IPC 边界）：页码至少 1，每页 1~200 条
  const page = Math.max(1, Math.floor(q.page) || 1)
  const pageSize = Math.min(200, Math.max(1, Math.floor(q.pageSize) || 10))
  const params = {
    type: q.type,
    kw: `%${(q.keyword ?? '').replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
    dayType: q.dayType,
    fromDate: q.fromDate,
    toDate: q.toDate
  }
  const total = (db.prepare(`SELECT COUNT(*) AS c FROM report WHERE ${whereSql}`).get(params) as { c: number }).c
  const rows = db
    .prepare(`SELECT * FROM report WHERE ${whereSql} ORDER BY period_start DESC, id DESC LIMIT @limit OFFSET @offset`)
    .all({ ...params, limit: pageSize, offset: (page - 1) * pageSize })
  return { total, items: (rows as Record<string, unknown>[]).map(rowToReport) }
}

/** 按 id 查单条，不存在返回 null */
export function getReport(db: DatabaseType, id: number): Report | null {
  const row = db.prepare('SELECT * FROM report WHERE id = ?').get(id) as Record<string, unknown> | undefined
  return row ? rowToReport(row) : null
}

/** 保存（含 id 更新，不含 id 新建），返回保存后的完整实体 */
export function saveReport(db: DatabaseType, req: ReportSaveRequest): Report {
  const now = nowStr()
  const aiAssisted = req.aiAssisted ? 1 : 0
  if (req.id != null) {
    const r = db
      .prepare(`UPDATE report SET title=@title, content=@content, period_start=@periodStart, period_end=@periodEnd,
                day_type=@dayType, work_hours=@workHours, overtime_hours=@overtimeHours, ai_assisted=@aiAssisted, updated_at=@now WHERE id=@id`)
      .run({ ...req, aiAssisted, now })
    if (r.changes === 0) throw new Error(`更新的报表不存在：id=${req.id}`)
    return getReport(db, req.id)!
  }
  const r = db
    .prepare(`INSERT INTO report (type,title,content,period_start,period_end,day_type,work_hours,overtime_hours,ai_assisted,created_at,updated_at)
              VALUES (@type,@title,@content,@periodStart,@periodEnd,@dayType,@workHours,@overtimeHours,@aiAssisted,@now,@now)`)
    .run({ ...req, aiAssisted, now })
  return getReport(db, Number(r.lastInsertRowid))!
}

/** 删除，返回是否删除成功 */
export function deleteReport(db: DatabaseType, id: number): boolean {
  return db.prepare('DELETE FROM report WHERE id = ?').run(id).changes > 0
}

/** AI 生成素材：时间段内（含边界）的日报日期、类型、工时、加班与正文，按日期升序 */
export function listDailyMaterial(
  db: DatabaseType,
  fromDate: string,
  toDate: string
): Array<{ date: string; dayType: DayType; workHours: number; overtimeHours: number; content: string; title: string }> {
  const rows = db
    .prepare(`SELECT period_start AS date, day_type, work_hours, overtime_hours, content, title FROM report
              WHERE type='daily' AND period_start >= ? AND period_start <= ? ORDER BY period_start ASC`)
    .all(fromDate, toDate) as Record<string, unknown>[]
  return rows.map((r) => ({
    date: r.date as string,
    dayType: r.day_type as DayType,
    workHours: toNum(r.work_hours),
    overtimeHours: toNum(r.overtime_hours),
    content: r.content as string,
    title: r.title as string
  }))
}

/**
 * 月度加班统计（统计概览条用）：指定年月内日报篇数与按日期类型的加班合计。
 */
export function monthlyOvertimeStats(
  db: DatabaseType,
  yearMonth: string // YYYY-MM
): { count: number; total: number; workday: number; weekendHoliday: number } {
  const rows = db
    .prepare(`SELECT day_type, overtime_hours FROM report WHERE type='daily' AND period_start LIKE ?`)
    .all(`${yearMonth}%`) as Array<{ day_type: DayType; overtime_hours: number }>
  let total = 0, workday = 0, weekendHoliday = 0
  for (const r of rows) {
    total += r.overtime_hours
    if (r.day_type === 'workday') workday += r.overtime_hours
    else weekendHoliday += r.overtime_hours
  }
  return { count: rows.length, total, workday, weekendHoliday }
}

/**
 * 加班汇总（加班统计页用）：可选时间范围内日报篇数与按日期类型分桶的加班合计。
 * from/to 均含边界；不传则统计全部。
 */
export function overtimeSummary(db: DatabaseType, from?: string, to?: string): OvertimeSummary {
  const rows = db
    .prepare(`SELECT day_type, work_hours, overtime_hours FROM report
              WHERE type='daily' AND period_start >= COALESCE(@from, '') AND period_start <= COALESCE(@to, '9999-12-31')`)
    .all({ from, to }) as Array<{ day_type: DayType; work_hours: number | null; overtime_hours: number }>
  const s: OvertimeSummary = { count: rows.length, workTotal: 0, total: 0, workday: 0, weekend: 0, holiday: 0 }
  for (const r of rows) {
    s.workTotal += r.work_hours ?? 0
    s.total += r.overtime_hours
    s[r.day_type] += r.overtime_hours
  }
  return s
}

/** 按月加班明细（加班统计页柱状图与明细表用）：月份升序 */
export function overtimeByMonth(db: DatabaseType, from?: string, to?: string): MonthlyOvertime[] {
  const rows = db
    .prepare(`SELECT substr(period_start, 1, 7) AS ym, day_type, SUM(overtime_hours) AS hours FROM report
              WHERE type='daily' AND period_start >= COALESCE(@from, '') AND period_start <= COALESCE(@to, '9999-12-31')
              GROUP BY ym, day_type ORDER BY ym ASC`)
    .all({ from, to }) as Array<{ ym: string; day_type: DayType; hours: number }>
  const map = new Map<string, MonthlyOvertime>()
  for (const r of rows) {
    if (!map.has(r.ym)) map.set(r.ym, { ym: r.ym, workday: 0, weekend: 0, holiday: 0 })
    map.get(r.ym)![r.day_type] += r.hours
  }
  return [...map.values()]
}
