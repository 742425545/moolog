/**
 * 法定节假日与调休日历（纯函数，主进程/渲染层/单测共用）。
 * 设置文本由用户按年维护（每行一个 YYYY-MM-DD，# 后为备注），
 * 编辑日报时据此自动识别日期类型——调休补班优先于节假日（同日冲突以补班为准）。
 */
import type { DayType } from './types'

/** 解析后的日历：两个日期集合 */
export interface HolidayCalendar {
  /** 法定节假日（识别为 holiday，3 倍加班口径） */
  holidays: Set<string>
  /** 调休补班日（本是周末但需上班，识别为 workday） */
  workdays: Set<string>
}

/** 空日历常量（未配置时退回纯周末规则） */
export const EMPTY_CALENDAR: HolidayCalendar = { holidays: new Set(), workdays: new Set() }

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** 解析设置文本：每行取 # 前内容，去空白，仅保留合法 YYYY-MM-DD；非法行忽略 */
export function parseDateSet(text: string): Set<string> {
  const set = new Set<string>()
  for (const line of (text ?? '').split(/\r?\n/)) {
    const date = line.split('#')[0].trim()
    if (DATE_RE.test(date)) set.add(date)
  }
  return set
}

/**
 * 日期类型解析（优先级）：调休补班 > 法定节假日 > 周末规则。
 * 编辑页的智能默认由此驱动；用户手动选择仍可覆盖。
 */
export function resolveDayType(dateStr: string, cal: HolidayCalendar): DayType {
  if (cal.workdays.has(dateStr)) return 'workday'
  if (cal.holidays.has(dateStr)) return 'holiday'
  const day = new Date(`${dateStr}T00:00:00`).getDay()
  return day === 0 || day === 6 ? 'weekend' : 'workday'
}
