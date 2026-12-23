/**
 * 下班写日报提醒的判定逻辑（纯函数，主进程调度器调用，抽到 shared 便于单测）。
 */
import type { ReminderSettings } from './types'

/** 提醒判定入参（now 注入便于测试） */
export interface ReminderCheck {
  /** 提醒设置 */
  settings: ReminderSettings
  /** 当前时刻 */
  now: Date
  /** 今天是否已写过日报 */
  hasTodayReport: boolean
  /** 调度器内存态：今天是否已提醒过 */
  remindedToday: boolean
  /** 今天是否应提醒（工作日 / 调休补班日；由调用方按节假日日历解析后传入，默认 true 兼容旧调用） */
  isWorkday?: boolean
}

/** 日期 → YYYY-MM-DD（本地时区） */
export function toDateStr(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 是否应弹提醒：启用 && 今天应提醒（工作日口径） && 已到下班时间 && 今天没日报 && 今天没提醒过 */
export function shouldRemind(check: ReminderCheck): boolean {
  const { settings, now } = check
  if (!settings.enabled || check.hasTodayReport || check.remindedToday) return false
  // 仅工作日提醒（默认开启）：周末 / 法定节假日不打扰；用户可在设置里关闭
  if (settings.onlyWorkdays !== false && check.isWorkday === false) return false
  const m = /^(\d{1,2}):(\d{2})$/.exec(settings.offWorkTime.trim())
  if (!m) return false
  return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2])
}

/**
 * 自动备份是否应执行（修复漏备）：
 * - 当天尚未备份且是当天首次启动/检查 → 立即补备（不再等设定时间）：
 *   用户常在上班时段开应用（9:00–18:00），若备份时间设 20:00 只按到点判断，
 *   当天永远等不到那一刻、第二天重复同样情况；
 * - 应用跨夜持续运行：过了设定时间（dueForDailyRun）且当天还没备份 → 执行。
 * 调用方需判重（今天文件已存在即跳过）。
 */
export function shouldRunDailyBackup(opts: { existsToday: boolean; catchUp: boolean; time: string; now: Date }): boolean {
  if (opts.existsToday) return false
  return opts.catchUp || dueForDailyRun(opts.time, opts.now)
}

/**
 * 每日任务到点判定（自动备份等后台任务共用）：
 * time 为空或格式非法 → 立即执行（启动即备份的默认行为）；
 * 否则当前时刻已过设定时刻（含相等）→ 执行。
 */
export function dueForDailyRun(time: string, now: Date): boolean {
  const t = time.trim()
  if (!t) return true
  const m = /^(\d{1,2}):(\d{2})$/.exec(t)
  if (!m) return true
  return now.getHours() * 60 + now.getMinutes() >= Number(m[1]) * 60 + Number(m[2])
}
