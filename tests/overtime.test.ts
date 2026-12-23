/** 加班口径纯函数单测：时薪换算、默认加班时长与连续记录 */
import { describe, expect, it } from 'vitest'
import { LEGAL_MONTHLY_OVERTIME, calcStreak, defaultOvertime, monthlyToHourly } from '../src/shared/overtime'

describe('monthlyToHourly 时薪换算', () => {
  it('月薪 ÷ 21.75 天 ÷ 8 小时', () => {
    expect(monthlyToHourly(18000)).toBeCloseTo(103.45, 1)
  })
  it('未设置月薪（0 或负数）返回 0', () => {
    expect(monthlyToHourly(0)).toBe(0)
    expect(monthlyToHourly(-1)).toBe(0)
  })
})

describe('defaultOvertime 默认加班时长', () => {
  it('工作日：超出标准 8 小时的部分，不足 8 小时为 0', () => {
    expect(defaultOvertime('workday', 10.5)).toBe(2.5)
    expect(defaultOvertime('workday', 8)).toBe(0)
    expect(defaultOvertime('workday', 4)).toBe(0)
  })
  it('休息日 / 法定节假日：全部工时算加班', () => {
    expect(defaultOvertime('weekend', 6)).toBe(6)
    expect(defaultOvertime('holiday', 0)).toBe(0)
  })
  it('法定红线常量', () => {
    expect(LEGAL_MONTHLY_OVERTIME).toBe(36)
  })
})

describe('calcStreak 连续记录天数', () => {
  const set = (dates: string[]) => new Set(dates)
  it('今天已写：从今天往回连续计数', () => {
    expect(calcStreak(set(['2026-12-16', '2026-12-17', '2026-12-18']), '2026-12-18')).toBe(3)
  })
  it('今天未写但昨天写了：从昨天起算，不断签', () => {
    expect(calcStreak(set(['2026-12-16', '2026-12-17']), '2026-12-18')).toBe(2)
  })
  it('昨天也没写：连续记录为 0', () => {
    expect(calcStreak(set(['2026-12-15', '2026-12-16']), '2026-12-18')).toBe(0)
  })
  it('跨月 / 跨年连续正确', () => {
    expect(calcStreak(set(['2025-12-30', '2025-12-31', '2026-01-01']), '2026-01-01')).toBe(3)
    expect(calcStreak(set(['2026-02-28', '2026-03-01']), '2026-03-01')).toBe(2)
  })
  it('空集合为 0', () => {
    expect(calcStreak(set([]), '2026-12-18')).toBe(0)
  })
})
