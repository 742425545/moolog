/**
 * AI 批量补录的落库前校验与事务入口（不依赖 Electron，可单测）。
 * 整批校验通过后才在单事务中写入；任一条非法则整批不写，避免半成功状态。
 */
import { DAILY_BATCH_MAX_DAYS } from '@shared/daily-batch'
import { isValidDateStr } from '@shared/holiday'
import type {
  DailyBatchImportItem,
  DailyBatchImportResult,
  IpcResult,
  ReportSaveRequest
} from '@shared/types'
import type { DatabaseType } from '../db/types'
import { importDailyBatchReports } from '../db/report'
import { validateReport } from './report-validation'

type Prepared = { ok: true; items: DailyBatchImportItem[] } | { ok: false; error: string }

function fail(error: string): Prepared {
  return { ok: false, error }
}

/** 校验渲染层提交的整批日报（IPC 边界不可信） */
export function prepareDailyBatchImport(raw: unknown): Prepared {
  if (!Array.isArray(raw) || raw.length === 0) return fail('没有可录入的日报')
  if (raw.length > DAILY_BATCH_MAX_DAYS) return fail(`一次最多补录 ${DAILY_BATCH_MAX_DAYS} 篇日报，请分批录入`)
  const items: DailyBatchImportItem[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length; i++) {
    const label = `第 ${i + 1} 篇`
    const entry: unknown = raw[i]
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      return fail(`${label}的数据格式不合法`)
    }
    const o = entry as Record<string, unknown>
    if (typeof o.date !== 'string' || !isValidDateStr(o.date)) {
      return fail(`${label}的日期需为真实存在的 YYYY-MM-DD 日期`)
    }
    if (seen.has(o.date)) return fail(`${o.date} 在本次批量录入中出现了多次，请合并为一天后再试`)
    if (typeof o.title !== 'string' || !o.title.trim()) return fail(`${label}（${o.date}）的标题不能为空`)
    if (typeof o.content !== 'string' || !o.content.trim()) return fail(`${label}（${o.date}）的正文不能为空`)
    if (typeof o.workHours !== 'number' || typeof o.overtimeHours !== 'number') {
      return fail(`${label}（${o.date}）的工时数据不合法`)
    }
    const conflictMode = o.conflictMode
    if (conflictMode !== 'skip' && conflictMode !== 'overwrite') {
      return fail(`${label}（${o.date}）的已有日报处理方式不合法`)
    }
    const item: DailyBatchImportItem = {
      date: o.date,
      title: o.title.trim(),
      content: o.content,
      workHours: o.workHours,
      overtimeHours: o.overtimeHours,
      dayType: o.dayType as DailyBatchImportItem['dayType'],
      conflictMode
    }
    const req: ReportSaveRequest = {
      type: 'daily',
      title: item.title,
      content: item.content,
      periodStart: item.date,
      periodEnd: item.date,
      dayType: item.dayType,
      workHours: item.workHours,
      overtimeHours: item.overtimeHours,
      aiAssisted: true
    }
    const invalid = validateReport(req)
    if (invalid) return fail(`${label}（${item.date}）：${invalid}`)
    seen.add(item.date)
    items.push(item)
  }
  return { ok: true, items }
}

/** 校验 + 事务写入：AI 识别并核对后的日报均标记 aiAssisted=true（留痕透明） */
export function importDailyBatchChecked(db: DatabaseType, raw: unknown): IpcResult<DailyBatchImportResult> {
  const prepared = prepareDailyBatchImport(raw)
  if (!prepared.ok) return { ok: false, error: prepared.error, canceled: false }
  try {
    return { ok: true, value: importDailyBatchReports(db, prepared.items) }
  } catch (err) {
    return { ok: false, error: `批量录入失败，未写入任何日报：${(err as Error).message}`, canceled: false }
  }
}
