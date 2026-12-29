/**
 * 导入 Markdown 日报解析（纯函数，主进程调用 / 单测共用）。
 * 兼容本应用导出的 .md（含元数据头）与手写 Markdown（# 标题 + 正文）。
 */
import type { DayType } from './types'
import { DAY_TYPE_LABEL } from './labels'
import { isValidDateStr, resolveDayType, type HolidayCalendar } from './holiday'
import { defaultOvertime } from './overtime'

/** 解析结果 */
export interface ImportedDaily {
  title: string
  content: string
  periodStart: string
  dayType: DayType
  workHours: number
  overtimeHours: number
  aiAssisted: boolean
  /** 文件是否显式写了日期类型 / 加班；未写时由导入服务按日历推导 */
  dayTypeExplicit: boolean
  overtimeExplicit: boolean
}

/** 导出的报告类型元数据行：> 日报 · 2026-12-29（或周报等区间） */
const REPORT_META_RE = /^(日报|周报|月报|季报|半年报|年报|专题总结)\s*·\s*(\d{4}-\d{2}-\d{2})(?:\s*至\s*(\d{4}-\d{2}-\d{2}))?$/
const AI_META_RE = /^✨\s*初稿由 AI 辅助生成/

/** 解析导入的 Markdown 文本；无法识别或日期非法返回 null */
export function parseImportedMarkdown(raw: string, fallbackName: string, today: string): ImportedDaily | null {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let title = fallbackName
  let titleSet = false
  let dayType: DayType = 'workday'
  let dayTypeExplicit = false
  let workHours = 0
  let overtimeHours = 0
  let overtimeExplicit = false
  let aiAssisted = false
  let periodStart = ''
  const body: string[] = []
  for (const line of lines) {
    if (!titleSet && line.startsWith('# ')) {
      title = line.slice(2).trim() || fallbackName
      titleSet = true
      continue
    }
    const meta = /^>\s*(.+)$/.exec(line)
    if (meta) {
      const t = meta[1].trim()
      const reportMeta = REPORT_META_RE.exec(t)
      if (reportMeta) {
        if (!periodStart) {
          if (!isValidDateStr(reportMeta[2])) return null
          periodStart = reportMeta[2]
        }
        continue
      }
      if (AI_META_RE.test(t)) {
        aiAssisted = true
        continue
      }
      const dateType = /^日期类型：(.+)$/.exec(t)
      const work = /^当日工作：([\d.]+)\s*小时$/.exec(t)
      const ot = /^加班：([\d.]+)\s*小时$/.exec(t)
      if (dateType) {
        const label = dateType[1].trim()
        const found = (Object.entries(DAY_TYPE_LABEL) as Array<[DayType, string]>).find(([, v]) => v === label)
        if (found) {
          dayType = found[0]
          dayTypeExplicit = true
        }
        continue
      }
      if (work) {
        workHours = Number(work[1]) || 0
        continue
      }
      if (ot) {
        overtimeHours = Number(ot[1]) || 0
        overtimeExplicit = true
        continue
      }
    }
    body.push(line)
  }
  // 日期优先取导出元数据，其次文件名里的 YYYY-MM-DD（导出文件名为 "YYYY-MM-DD 标题.md"），再取正文首个日期
  if (!periodStart) {
    const nameDate = /(\d{4}-\d{2}-\d{2})/.exec(fallbackName)?.[1] ?? ''
    if (nameDate) {
      if (!isValidDateStr(nameDate)) return null
      periodStart = nameDate
    }
  }
  if (!periodStart) {
    const inBody = /(\d{4}-\d{2}-\d{2})/.exec(body.join('\n'))?.[1] ?? ''
    if (inBody) {
      if (!isValidDateStr(inBody)) return null
      periodStart = inBody
    }
  }
  if (!periodStart) periodStart = today
  const content = body.join('\n').trim()
  if (!content && title === fallbackName) return null
  return {
    title,
    content: content || '（导入内容为空）',
    periodStart,
    dayType,
    workHours,
    overtimeHours,
    aiAssisted,
    dayTypeExplicit,
    overtimeExplicit
  }
}

/** 导入前按当前节假日日历补全未显式提供的日期类型与自动加班口径 */
export function finalizeImportedDaily(parsed: ImportedDaily, calendar: HolidayCalendar): ImportedDaily {
  const dayType = parsed.dayTypeExplicit ? parsed.dayType : resolveDayType(parsed.periodStart, calendar)
  const overtimeHours = parsed.overtimeExplicit ? parsed.overtimeHours : defaultOvertime(dayType, parsed.workHours)
  return { ...parsed, dayType, overtimeHours }
}
