/** 下班写日报提醒判定单测（纯函数，时间由入参注入） */
import { describe, expect, it } from 'vitest'
import { dueForDailyRun, shouldRemind, shouldRunDailyBackup, toDateStr } from '../src/shared/reminder'
import type { ReminderSettings } from '../src/shared/types'

/** 构造启用状态的提醒设置（默认仅工作日） */
const on = (offWorkTime = '18:00', onlyWorkdays = true): ReminderSettings => ({ enabled: true, offWorkTime, onlyWorkdays })

describe('shouldRemind 下班提醒判定', () => {
  it('到下班时间且当天无日报 → 提醒', () => {
    expect(shouldRemind({ settings: on(), now: new Date(2026, 11, 18, 18, 0), hasTodayReport: false, remindedToday: false })).toBe(true)
  })

  it('未到下班时间 → 不提醒', () => {
    expect(shouldRemind({ settings: on(), now: new Date(2026, 11, 18, 17, 59), hasTodayReport: false, remindedToday: false })).toBe(false)
  })

  it('已过下班时间的深夜 → 仍提醒（补写场景）', () => {
    expect(shouldRemind({ settings: on(), now: new Date(2026, 11, 18, 22, 30), hasTodayReport: false, remindedToday: false })).toBe(true)
  })

  it('今天已写过日报 → 不提醒', () => {
    expect(shouldRemind({ settings: on(), now: new Date(2026, 11, 18, 19, 0), hasTodayReport: true, remindedToday: false })).toBe(false)
  })

  it('今天已提醒过 → 不再提醒', () => {
    expect(shouldRemind({ settings: on(), now: new Date(2026, 11, 18, 19, 0), hasTodayReport: false, remindedToday: true })).toBe(false)
  })

  it('未启用 → 不提醒', () => {
    expect(shouldRemind({ settings: { enabled: false, offWorkTime: '18:00', onlyWorkdays: true }, now: new Date(2026, 11, 18, 19, 0), hasTodayReport: false, remindedToday: false })).toBe(false)
  })

  it('下班时间格式非法 → 不提醒（容错）', () => {
    expect(shouldRemind({ settings: on('加班后'), now: new Date(2026, 11, 18, 19, 0), hasTodayReport: false, remindedToday: false })).toBe(false)
  })

  it('仅工作日开启时，周末 / 法定节假日（isWorkday=false）不提醒', () => {
    expect(
      shouldRemind({ settings: on(), now: new Date(2026, 11, 19, 19, 0), hasTodayReport: false, remindedToday: false, isWorkday: false })
    ).toBe(false)
  })

  it('关闭仅工作日限制后，周末也提醒', () => {
    expect(
      shouldRemind({ settings: on('18:00', false), now: new Date(2026, 11, 19, 19, 0), hasTodayReport: false, remindedToday: false, isWorkday: false })
    ).toBe(true)
  })
})

describe('shouldRunDailyBackup 自动备份漏备修复', () => {
  const now = new Date(2026, 11, 18, 9, 0)
  it('当天首次启动（catchUp）且尚未备份 → 即使未到设定时间也补备', () => {
    // 用户 9 点开机、18 点关机，备份时间设 20:00：不能等到晚上（那时应用已关）才备份
    expect(shouldRunDailyBackup({ existsToday: false, catchUp: true, time: '20:00', now })).toBe(true)
  })
  it('当天已备份 → 不再重复', () => {
    expect(shouldRunDailyBackup({ existsToday: true, catchUp: true, time: '', now })).toBe(false)
    expect(shouldRunDailyBackup({ existsToday: true, catchUp: false, time: '20:00', now: new Date(2026, 11, 18, 21, 0) })).toBe(false)
  })
  it('应用跨夜持续运行：未到设定时间不备，到点且未备份才备', () => {
    expect(shouldRunDailyBackup({ existsToday: false, catchUp: false, time: '20:00', now })).toBe(false)
    expect(shouldRunDailyBackup({ existsToday: false, catchUp: false, time: '20:00', now: new Date(2026, 11, 18, 20, 0) })).toBe(true)
  })
  it('设定时间留空（立即备份）→ 跨夜也立即备', () => {
    expect(shouldRunDailyBackup({ existsToday: false, catchUp: false, time: '', now })).toBe(true)
  })
})

describe('toDateStr 本地日期格式化', () => {
  it('补零输出 YYYY-MM-DD', () => {
    expect(toDateStr(new Date(2026, 0, 9))).toBe('2026-01-09')
    expect(toDateStr(new Date(2026, 11, 18))).toBe('2026-12-18')
  })
})

describe('dueForDailyRun 每日任务到点判定（自动备份等）', () => {
  it('时间为空 → 立即执行（启动即备份）', () => {
    expect(dueForDailyRun('', new Date(2026, 11, 18, 8, 0))).toBe(true)
  })
  it('已到设定时间（含相等）→ 执行', () => {
    expect(dueForDailyRun('18:00', new Date(2026, 11, 18, 18, 0))).toBe(true)
    expect(dueForDailyRun('18:00', new Date(2026, 11, 18, 20, 30))).toBe(true)
  })
  it('未到设定时间 → 不执行', () => {
    expect(dueForDailyRun('18:00', new Date(2026, 11, 18, 17, 59))).toBe(false)
  })
  it('格式非法 → 容错为立即执行', () => {
    expect(dueForDailyRun('中午', new Date(2026, 11, 18, 8, 0))).toBe(true)
  })
})
