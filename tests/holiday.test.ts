/** 节假日与调休日历纯函数单测 */
import { describe, expect, it } from 'vitest'
import { effectiveCalendar, isReminderDay, parseDateSet, resolveDayType } from '../src/shared/holiday'
import { BUILTIN_YEARS, builtinCalendarText } from '../src/shared/holidays-builtin'
import type { HolidayCalendarSettings } from '../src/shared/types'

describe('parseDateSet 日期文本解析', () => {
  it('多行日期逐行入集合，空白行忽略', () => {
    const set = parseDateSet('2027-01-01\n\n  2027-10-01  \n2027-10-02\n')
    expect(set.has('2027-01-01')).toBe(true)
    expect(set.has('2027-10-01')).toBe(true)
    expect(set.has('2027-10-02')).toBe(true)
    expect(set.size).toBe(3)
  })

  it('# 后的备注被剥掉，非法行忽略', () => {
    const set = parseDateSet('2027-01-01 # 元旦\n不是日期\n2027-02-14\t# 春节补班\n2027-1-1')
    expect(set.size).toBe(2)
    expect(set.has('2027-01-01')).toBe(true)
    expect(set.has('2027-02-14')).toBe(true)
  })

  it('空文本 / undefined 安全返回空集合', () => {
    expect(parseDateSet('').size).toBe(0)
    expect(parseDateSet(undefined as unknown as string).size).toBe(0)
  })
})

describe('resolveDayType 日期类型解析', () => {
  const cal = {
    holidays: parseDateSet('2027-01-01\n2027-10-01'),
    workdays: parseDateSet('2027-02-14')
  }

  it('调休补班优先于节假日（同日冲突以补班为准）', () => {
    const both = { holidays: parseDateSet('2027-05-01'), workdays: parseDateSet('2027-05-01') }
    expect(resolveDayType('2027-05-01', both)).toBe('workday')
  })

  it('法定节假日 → holiday（即便是工作日当天）', () => {
    expect(resolveDayType('2027-01-01', cal)).toBe('holiday')
  })

  it('调休补班的周末 → workday', () => {
    expect(resolveDayType('2027-02-14', cal)).toBe('workday')
  })

  it('普通周六日 → weekend，工作日 → workday', () => {
    // 2027-01-02 周六、2027-01-04 周一
    expect(resolveDayType('2027-01-02', cal)).toBe('weekend')
    expect(resolveDayType('2027-01-04', cal)).toBe('workday')
  })

  it('空日历退回纯周末规则', () => {
    expect(resolveDayType('2027-01-02', { holidays: new Set(), workdays: new Set() })).toBe('weekend')
  })
})

describe('内置节假日日历与生效模式', () => {
  const custom = (over: Partial<HolidayCalendarSettings> = {}): HolidayCalendarSettings => ({
    mode: 'custom',
    holidays: '',
    workdays: '',
    ...over
  })

  it('内置数据已收录 2026 年（含元旦、春节、国庆与补班日）', () => {
    expect(BUILTIN_YEARS).toContain('2026')
    const cal = effectiveCalendar({ mode: 'builtin', holidays: '', workdays: '' }, 2026)
    expect(resolveDayType('2026-01-01', cal)).toBe('holiday')
    expect(resolveDayType('2026-02-17', cal)).toBe('holiday')
    expect(resolveDayType('2026-02-23', cal)).toBe('holiday')
    expect(resolveDayType('2026-05-05', cal)).toBe('holiday')
    expect(resolveDayType('2026-10-01', cal)).toBe('holiday')
    // 调休补班日优先识别为工作日
    expect(resolveDayType('2026-01-04', cal)).toBe('workday')
    expect(resolveDayType('2026-02-14', cal)).toBe('workday')
    expect(resolveDayType('2026-10-10', cal)).toBe('workday')
  })

  it('内置模式未收录年份退回周末规则，不误伤普通工作日', () => {
    const cal = effectiveCalendar({ mode: 'builtin', holidays: '', workdays: '' }, 2027)
    expect(resolveDayType('2027-01-01', cal)).toBe('workday')
    expect(resolveDayType('2027-01-02', cal)).toBe('weekend')
  })

  it('自定义模式覆盖内置数据（完全以用户文本为准）', () => {
    const cal = effectiveCalendar(custom({ holidays: '2026-01-01', workdays: '2026-01-04' }), 2026)
    expect(resolveDayType('2026-01-01', cal)).toBe('holiday')
    expect(resolveDayType('2026-01-04', cal)).toBe('workday') // 周日被自定义为补班
    expect(resolveDayType('2026-10-01', cal)).toBe('workday') // 内置国庆不在自定义模式生效
  })

  it('isReminderDay：工作日与调休补班日提醒，休息日与法定节假日不打扰', () => {
    const cal = effectiveCalendar({ mode: 'builtin', holidays: '', workdays: '' }, 2026)
    expect(isReminderDay('2026-12-18', cal)).toBe(true) // 周五普通工作日
    expect(isReminderDay('2026-12-19', cal)).toBe(false) // 周六
    expect(isReminderDay('2026-10-01', cal)).toBe(false) // 法定节假日
    expect(isReminderDay('2026-10-10', cal)).toBe(true) // 调休补班日（周六上班）
  })

  it('builtinCalendarText 输出可被 parseDateSet 解析且与 resolveDayType 一致', () => {
    const text = builtinCalendarText()
    expect(parseDateSet(text.holidays).has('2026-10-01')).toBe(true)
    expect(parseDateSet(text.workdays).has('2026-02-14')).toBe(true)
    const cal = { holidays: parseDateSet(text.holidays), workdays: parseDateSet(text.workdays) }
    expect(resolveDayType('2026-01-01', cal)).toBe('holiday')
    expect(resolveDayType('2026-02-14', cal)).toBe('workday')
  })
})
