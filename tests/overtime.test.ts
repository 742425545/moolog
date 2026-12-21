/** 加班口径纯函数单测：时薪换算与默认加班时长推导 */
import { describe, expect, it } from 'vitest'
import { LEGAL_MONTHLY_OVERTIME, defaultOvertime, monthlyToHourly } from '../src/shared/overtime'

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
