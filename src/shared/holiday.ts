/**
 * 法定节假日与调休日历（纯函数，主进程/渲染层/单测共用）。
 * 设置文本由用户按年维护（每行一个 YYYY-MM-DD，# 后为备注），
 * 编辑日报时据此自动识别日期类型——调休补班优先于节假日（同日冲突以补班为准）。
 */
import type { DayType, HolidayCalendarSettings } from './types'
import { builtinCalendarForYear } from './holidays-builtin'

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

/** 是否为真实存在的 YYYY-MM-DD 日期（拒绝 2026-02-30 等会被 Date 自动进位的值） */
export function isValidDateStr(value: string): boolean {
  if (!DATE_RE.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** 解析设置文本：每行取 # 前内容，去空白，仅保留合法 YYYY-MM-DD；非法行忽略 */
export function parseDateSet(text: string): Set<string> {
  const set = new Set<string>()
  for (const line of (text ?? '').split(/\r?\n/)) {
    const date = line.split('#')[0].trim()
    if (isValidDateStr(date)) set.add(date)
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

/**
 * 按设置加载生效日历：mode=custom 用用户文本；mode=builtin（默认）用随版本内置的
 * 国务院放假安排，未收录年份（如 2027）自动退回纯周末规则——用户无需手工维护。
 * year 为空时返回全部内置年份的合集。
 */
export function effectiveCalendar(settings: HolidayCalendarSettings, year?: number): HolidayCalendar {
  const mode = settings.mode === 'custom' ? 'custom' : 'builtin'
  if (mode === 'custom') {
    return { holidays: parseDateSet(settings.holidays), workdays: parseDateSet(settings.workdays) }
  }
  if (year != null) return builtinCalendarForYear(year)
  // 全部内置年份
  const out: HolidayCalendar = { holidays: new Set(), workdays: new Set() }
  for (let y = 2000; y <= 2100; y++) {
    const c = builtinCalendarForYear(y)
    for (const d of c.holidays) out.holidays.add(d)
    for (const d of c.workdays) out.workdays.add(d)
  }
  return out
}

/** 某日期是否应触发「下班写日报提醒」：仅工作日（含调休补班日），周末与法定节假日不打扰 */
export function isReminderDay(dateStr: string, cal: HolidayCalendar): boolean {
  return resolveDayType(dateStr, cal) === 'workday'
}
