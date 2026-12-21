/**
 * 加班费法定口径（主进程默认值与渲染层共用）。
 * 依据：
 * - 月计薪天数 21.75 天：劳社部发〔2008〕3 号
 * - 加班倍率 1.5 / 2 / 3 倍：《劳动合同法》第四十四条
 */
import type { DayType, StatsSettings } from './types'

/** 法定月计薪天数（21.75 天） */
export const LEGAL_WORK_DAYS_PER_MONTH = 21.75

/** 法定标准日工作时间（小时） */
export const LEGAL_HOURS_PER_DAY = 8

/** 法定月加班上限（36 小时）：《劳动法》第四十一条，月度加班红线 */
export const LEGAL_MONTHLY_OVERTIME = 36

/** 月薪 → 法定时薪（元/小时）= 月薪 ÷ 21.75 天 ÷ 8 小时 */
export function monthlyToHourly(monthlySalary: number): number {
  if (monthlySalary <= 0) return 0
  return monthlySalary / LEGAL_WORK_DAYS_PER_MONTH / LEGAL_HOURS_PER_DAY
}

/** 按日期类型推导默认加班时长：工作日取超出标准工时的部分，休息日 / 法定节假日取全部工时 */
export function defaultOvertime(dayType: DayType, workHours: number): number {
  return dayType === 'workday' ? Math.max(0, workHours - LEGAL_HOURS_PER_DAY) : workHours
}

/** 统计口径默认值（首次使用 / 设置缺省时） */
export const DEFAULT_STATS: StatsSettings = {
  monthlySalary: 0,
  multiplier: { workday: 1.5, weekend: 2, holiday: 3 }
}
