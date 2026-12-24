/**
 * AI 批量补录日报的跨进程纯规则（主进程校验 / 渲染层预览编辑共用）：
 * 输入长度与单批天数上限、工时缺省口径、日期类型与加班时长的本地推导。
 * 注意：日期类型（工作日/休息日/法定节假日）与加班时长永远由本地日历和工时口径计算，
 * 不采用模型输出——模型只负责从自由文本中提取日期、工时与工作事项。
 */
import type { DailyBatchDraft, DayType } from './types'
import { resolveDayType, type HolidayCalendar } from './holiday'
import { LEGAL_HOURS_PER_DAY, defaultOvertime } from './overtime'

/** 单次粘贴字符上限：防止超长素材撑爆模型上下文（与日报 AI 帮写的素材上限同量级） */
export const DAILY_BATCH_MAX_INPUT = 30_000
/** 单次最多识别的日报天数：控制输出长度，超过请分批粘贴 */
export const DAILY_BATCH_MAX_DAYS = 31

/** 工时缺失时按日期类型取默认值：工作日取标准 8 小时，休息日/法定节假日默认未出勤 */
export function defaultBatchWorkHours(dayType: DayType): number {
  return dayType === 'workday' ? LEGAL_HOURS_PER_DAY : 0
}

/** 由日期 + 工时（+ 生效节假日日历）推导日期类型与加班时长 */
export function resolveDailySchedule(
  date: string,
  workHours: number,
  calendar: HolidayCalendar
): { dayType: DayType; overtimeHours: number } {
  const dayType = resolveDayType(date, calendar)
  // 统一保留一位小数，避免 8.3 - 8 之类的浮点尾数写进库
  const overtimeHours = Math.round(defaultOvertime(dayType, workHours) * 10) / 10
  return { dayType, overtimeHours }
}

/**
 * 把 AI 提取的原始单日结果补齐为可预览草稿：
 * workHours=null 表示原文未注明，按日期类型补默认值并标记 inferred。
 */
export function completeDailyBatchDraft(
  raw: { date: string; title: string; content: string; workHours: number | null },
  calendar: HolidayCalendar
): DailyBatchDraft {
  const dayType = resolveDayType(raw.date, calendar)
  const workHoursInferred = raw.workHours == null
  const workHours = workHoursInferred ? defaultBatchWorkHours(dayType) : raw.workHours!
  return {
    date: raw.date,
    title: raw.title,
    content: raw.content,
    workHours,
    workHoursInferred,
    ...resolveDailySchedule(raw.date, workHours, calendar)
  }
}
