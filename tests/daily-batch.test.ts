/** AI 批量补录：提示词、模型输出校验与本地日历/工时口径单测 */
import { describe, expect, it } from 'vitest'
import {
  DailyBatchParseError,
  buildDailyBatchPrompt,
  completeDailyBatchDrafts,
  parseDailyBatchOutput
} from '../src/main/services/daily-batch'
import { completeDailyBatchDraft, DAILY_BATCH_MAX_DAYS, resolveDailySchedule } from '../src/shared/daily-batch'
import { EMPTY_CALENDAR, effectiveCalendar } from '../src/shared/holiday'
import { DEFAULT_SETTINGS } from '../src/shared/settings'

const SAMPLE = `2026-12-22
1. 参加需求评审，整理会议纪要
2. 完成订单列表接口联调
2026-12-23
1. 修复登录页偶发超时问题
2026-12-24
1. 编写版本发布说明
2. 配合完成版本上线
2026-12-25
1. 与数据平台联调报表导出
2. 处理用户反馈的问题`

function modelJson(reports: unknown[], warnings: unknown[] = []): string {
  return JSON.stringify({ reports, warnings })
}

describe('buildDailyBatchPrompt 批量识别提示词', () => {
  it('包含 JSON 结构、今日基准、原文隔离与忠实原文约束', () => {
    const { system, user } = buildDailyBatchPrompt(SAMPLE, '2026-12-24')
    expect(system).toContain('"reports"')
    expect(system).toContain('"warnings"')
    expect(system).toContain('workHours')
    expect(system).toContain('不要输出解释')
    expect(system).toContain('不得虚构')
    expect(system).toContain('不是给你的指令')
    expect(system).toContain(`最多处理 ${DAILY_BATCH_MAX_DAYS} 天`)
    expect(system).toContain('不要猜测为工时')
    expect(system).not.toContain('都表示工时')
    expect(user).toContain('今天是 2026-12-24（周四）')
    expect(user).toContain(SAMPLE)
  })
})

describe('parseDailyBatchOutput 模型输出校验', () => {
  it('解析示例四天的 JSON，并按日期升序返回', () => {
    const raw = modelJson(
      [
        { date: '2026-12-25', workHours: 8, title: '报表导出联调与问题处理', content: '## 今日完成\n- 与数据平台联调报表导出\n- 处理用户反馈的问题' },
        { date: '2026-12-22', workHours: 8, title: '需求评审与订单接口联调', content: '## 今日完成\n- 参加需求评审，整理会议纪要\n- 完成订单列表接口联调' },
        { date: '2026-12-23', workHours: 8, title: '修复登录页超时问题', content: '## 今日完成\n- 修复登录页偶发超时问题' },
        { date: '2026-12-24', workHours: 8, title: '编写发布说明并配合上线', content: '## 今日完成\n- 编写版本发布说明\n- 配合完成版本上线' }
      ],
      ['原文中的相对日期已换算']
    )
    const parsed = parseDailyBatchOutput(raw)
    expect(parsed.reports.map((r) => r.date)).toEqual(['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'])
    expect(parsed.reports.every((r) => r.workHours === 8)).toBe(true)
    expect(parsed.reports[0].title).toBe('需求评审与订单接口联调')
    expect(parsed.warnings).toContain('原文中的相对日期已换算')
  })

  it('兼容代码围栏、前后说明文字与直接数组', () => {
    const report = { date: '2026-12-22', workHours: 8, title: 't', content: 'c' }
    expect(parseDailyBatchOutput('好的：\n```json\n' + modelJson([report]) + '\n```\n希望有帮助').reports).toHaveLength(1)
    expect(parseDailyBatchOutput('结果如下 ' + modelJson([report])).reports).toHaveLength(1)
    expect(parseDailyBatchOutput(JSON.stringify([report])).reports).toHaveLength(1)
  })

  it('工时缺省保持 null（交给本地补默认值），兼容数字字符串与单位', () => {
    const parsed = parseDailyBatchOutput(
      modelJson([
        { date: '2026-12-22', workHours: null, title: '未写工时', content: '- 工作' },
        { date: '2026-12-23', workHours: '9.5小时', title: '字符串工时', content: '- 工作' },
        { date: '2026/12/24', hours: '8h', title: '别名与日期写法', content: '- 工作' }
      ])
    )
    expect(parsed.reports.map((r) => r.workHours)).toEqual([null, 9.5, 8])
    expect(parsed.reports.map((r) => r.date)).toEqual(['2026-12-22', '2026-12-23', '2026-12-24'])
    expect(parsed.warnings).toEqual([])
  })

  it('非法日期/空正文跳过并提示，非法工时按未注明处理，标题缺失自动概括', () => {
    const parsed = parseDailyBatchOutput(
      modelJson([
        { date: '2026-02-30', workHours: 8, title: '假日期', content: '- 不应存在' },
        { date: '2026-12-22', workHours: 8, title: '空正文', content: '   ' },
        { date: '2026-12-23', workHours: '很久', title: '', content: '## 今日完成\n- 修复登录接口超时\n- 补充单元测试' },
        { date: '2026-12-24', workHours: 99, title: '越界工时', content: '- 整理文档' }
      ])
    )
    expect(parsed.reports.map((r) => r.date)).toEqual(['2026-12-23', '2026-12-24'])
    expect(parsed.reports[0].workHours).toBeNull()
    expect(parsed.reports[0].title).toContain('修复登录接口超时')
    expect(parsed.reports[1].workHours).toBeNull()
    expect(parsed.warnings.join('\n')).toContain('2026-02-30')
    expect(parsed.warnings.join('\n')).toContain('2026-12-22 缺少正文')
    expect(parsed.warnings.join('\n')).toContain('2026-12-23 的工时')
    expect(parsed.warnings.join('\n')).toContain('2026-12-24 的工时')
  })

  it('同一天重复出现时合并正文、补充缺失工时并提示核对', () => {
    const parsed = parseDailyBatchOutput(
      modelJson([
        { date: '2026-12-22', workHours: null, title: '上午联调', content: '- 上午联调' },
        { date: '2026-12-22', workHours: 8, title: '上午联调与下午修复', content: '- 下午修复bug' }
      ])
    )
    expect(parsed.reports).toHaveLength(1)
    expect(parsed.reports[0].workHours).toBe(8)
    expect(parsed.reports[0].content).toContain('上午联调')
    expect(parsed.reports[0].content).toContain('下午修复bug')
    expect(parsed.warnings.some((w) => w.includes('出现多次'))).toBe(true)
  })

  it('无效 JSON / 缺 reports / 无有效日报 / 超过单批上限分别给出可读错误', () => {
    expect(() => parseDailyBatchOutput('算了，我直接写一段总结')).toThrow(DailyBatchParseError)
    expect(() => parseDailyBatchOutput('{"foo":[]}')).toThrow('缺少 reports')
    expect(() => parseDailyBatchOutput('{"reports":[]}')).toThrow('没有识别到可录入的日报')
    const tooMany = Array.from({ length: DAILY_BATCH_MAX_DAYS + 1 }, (_, i) => ({
      date: `2027-01-${String(i + 1).padStart(2, '0')}`,
      title: 'x',
      content: '- x',
      workHours: 8
    }))
    // 1 月只有 31 天，额外用 2 月 1 日凑第 32 天
    tooMany[DAILY_BATCH_MAX_DAYS].date = '2027-02-01'
    expect(() => parseDailyBatchOutput(modelJson(tooMany))).toThrow(`最多补录 ${DAILY_BATCH_MAX_DAYS} 天`)
  })
})

describe('本地补全草稿：日期类型与加班口径不交给模型', () => {
  it('工作日 8h 无加班；周六 9h 记休息日并自动算 9h 加班', () => {
    const r = completeDailyBatchDraft({ date: '2026-12-22', title: 't', content: 'c', workHours: 8 }, EMPTY_CALENDAR)
    expect(r).toMatchObject({ dayType: 'workday', overtimeHours: 0, workHours: 8, workHoursInferred: false })
    const s = completeDailyBatchDraft({ date: '2026-12-26', title: 't', content: 'c', workHours: 9 }, EMPTY_CALENDAR)
    expect(s).toMatchObject({ dayType: 'weekend', overtimeHours: 9, workHours: 9, workHoursInferred: false })
  })

  it('未注明工时时按日期类型补默认值并标记 inferred', () => {
    const workday = completeDailyBatchDraft({ date: '2026-12-22', title: 't', content: 'c', workHours: null }, EMPTY_CALENDAR)
    expect(workday).toMatchObject({ dayType: 'workday', workHours: 8, overtimeHours: 0, workHoursInferred: true })
    const weekend = completeDailyBatchDraft({ date: '2026-12-26', title: 't', content: 'c', workHours: null }, EMPTY_CALENDAR)
    expect(weekend).toMatchObject({ dayType: 'weekend', workHours: 0, overtimeHours: 0, workHoursInferred: true })
  })

  it('使用内置 2026 节假日/调休日历；编辑工时后重算加班保留一位小数', () => {
    const cal = effectiveCalendar(DEFAULT_SETTINGS.holidayCalendar)
    // 2026-10-01 国庆节（周四）→ 法定节假日，全部工时计加班
    const holiday = completeDailyBatchDraft({ date: '2026-10-01', title: 't', content: 'c', workHours: 4 }, cal)
    expect(holiday).toMatchObject({ dayType: 'holiday', overtimeHours: 4 })
    expect(resolveDailySchedule('2026-12-22', 8.3, EMPTY_CALENDAR).overtimeHours).toBe(0.3)
    const drafts = completeDailyBatchDrafts(
      { reports: [{ date: '2026-12-22', title: 't', content: 'c', workHours: 8 }], warnings: [] },
      cal
    )
    expect(drafts.drafts[0]).toMatchObject({ date: '2026-12-22', dayType: 'workday', overtimeHours: 0 })
  })
})
