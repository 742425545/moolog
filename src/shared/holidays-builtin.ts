/**
 * 内置中国法定节假日与调休日历（2026 年，国务院办公厅放假安排）。
 * 设置里「节假日与调休」默认使用内置数据，用户可切换为自定义（覆盖内置）。
 * 每年国务院通知通常在上一年 11 月发布，新一年数据随版本更新补入；
 * 未收录年份退回纯周末规则，不影响使用。
 * 数据来源：国务院办公厅 2026 年部分节假日安排通知（2025-11 发布），
 * 与 holiday-cn（NateScarlet）整理一致。
 */

/** 内置日历：法定节假日（holiday）与调休补班日（workday） */
export interface BuiltinCalendar {
  /** 法定节假日（国务院统一放假日期，含调休连休） */
  holidays: string[]
  /** 调休补班日（本是周末但需上班的日期） */
  workdays: string[]
}

/** 2026 年放假安排：真实国务院数据 */
export const BUILTIN_2026: BuiltinCalendar = {
  holidays: [
    // 元旦
    '2026-01-01', '2026-01-02', '2026-01-03',
    // 春节（2/15–2/23，共 9 天）
    '2026-02-15', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19',
    '2026-02-20', '2026-02-21', '2026-02-22', '2026-02-23',
    // 清明
    '2026-04-04', '2026-04-05', '2026-04-06',
    // 劳动节（5/1–5/5，共 5 天）
    '2026-05-01', '2026-05-02', '2026-05-03', '2026-05-04', '2026-05-05',
    // 端午节
    '2026-06-19', '2026-06-20', '2026-06-21',
    // 中秋节
    '2026-09-25', '2026-09-26', '2026-09-27',
    // 国庆节（10/1–10/7，共 7 天）
    '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07'
  ],
  workdays: ['2026-01-04', '2026-02-14', '2026-02-28', '2026-05-09', '2026-09-20', '2026-10-10']
}

/** 全部内置年份（新一年数据追加到此表；对应日期的年份决定归属） */
export const BUILTIN_CALENDARS: BuiltinCalendar[] = [BUILTIN_2026]

/** 内置日历支持的年份范围（界面上用于提示「已内置 2026 年」） */
export const BUILTIN_YEARS = [...new Set(BUILTIN_CALENDARS.flatMap((c) => [...c.holidays, ...c.workdays]).map((d) => d.slice(0, 4)))].sort()

/** 取某年的内置日历（无数据返回空集合） */
export function builtinCalendarForYear(year: number): { holidays: Set<string>; workdays: Set<string> } {
  const ys = String(year)
  return {
    holidays: new Set(BUILTIN_CALENDARS.flatMap((c) => c.holidays).filter((d) => d.startsWith(ys))),
    workdays: new Set(BUILTIN_CALENDARS.flatMap((c) => c.workdays).filter((d) => d.startsWith(ys)))
  }
}

/** 内置日历文本（设置页自定义输入框可「一键填入内置」或对照查看） */
export function builtinCalendarText(): { holidays: string; workdays: string } {
  return {
    holidays: BUILTIN_CALENDARS.flatMap((c) => c.holidays).join('\n'),
    workdays: BUILTIN_CALENDARS.flatMap((c) => c.workdays).join('\n')
  }
}
