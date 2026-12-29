/** 日期校验回归：格式合法但日历不存在的日期不得入库。 */
import { describe, expect, it } from 'vitest'
import { isValidDateStr, parseDateSet } from '../src/shared/holiday'
import { validateReport } from '../src/main/services/report-validation'
import { prepareDailyBatchImport } from '../src/main/services/daily-batch-import'
import type { ReportSaveRequest } from '../src/shared/types'

const base: ReportSaveRequest = {
  type: 'daily',
  title: '测试',
  content: '内容',
  periodStart: '2026-12-29',
  periodEnd: '2026-12-29',
  dayType: 'workday',
  workHours: 8,
  overtimeHours: 0
}

describe('真实日期校验', () => {
  it('接受真实日期与闰年 2 月 29 日，拒绝 2 月 30 日', () => {
    expect(isValidDateStr('2026-12-29')).toBe(true)
    expect(isValidDateStr('2028-02-29')).toBe(true)
    expect(isValidDateStr('2026-02-29')).toBe(false)
    expect(isValidDateStr('2026-02-30')).toBe(false)
  })

  it('节假日文本解析忽略非法日期', () => {
    expect([...parseDateSet('2026-02-30\n2026-10-01 # 国庆')]).toEqual(['2026-10-01'])
  })

  it('报表保存校验拒绝非法日历日期', () => {
    expect(validateReport({ ...base, periodStart: '2026-02-30', periodEnd: '2026-02-30' })).toContain('开始日期')
  })

  it('批量补录校验拒绝非法日期', () => {
    const prepared = prepareDailyBatchImport([{
      date: '2026-02-30',
      title: '测试',
      content: '内容',
      dayType: 'workday',
      workHours: 8,
      overtimeHours: 0,
      conflictMode: 'skip'
    }])
    expect(prepared.ok).toBe(false)
  })
})
