/** 节假日与调休日历纯函数单测 */
import { describe, expect, it } from 'vitest'
import { parseDateSet, resolveDayType } from '../src/shared/holiday'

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
