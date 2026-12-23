/** Markdown 日报导入解析单测（兼容导出格式与手写） */
import { describe, expect, it } from 'vitest'
import { parseImportedMarkdown } from '../src/shared/import-md'

describe('parseImportedMarkdown 导入解析', () => {
  it('解析应用导出的格式：标题、元数据、正文', () => {
    const raw = `# 订单联调

> 日报 · 2026-12-18
> 日期类型：工作日
> 当日工作：10 小时
> 加班：2 小时

## 今日完成
- 联调完成`
    const r = parseImportedMarkdown(raw, '2026-12-18 订单联调', '2026-12-20')
    expect(r).not.toBeNull()
    expect(r!.title).toBe('订单联调')
    expect(r!.periodStart).toBe('2026-12-18')
    expect(r!.dayType).toBe('workday')
    expect(r!.workHours).toBe(10)
    expect(r!.overtimeHours).toBe(2)
    expect(r!.content).toContain('## 今日完成')
    expect(r!.content).not.toContain('日期类型')
  })

  it('日期从文件名取；休息日类型与元数据识别', () => {
    const raw = `# 周六上线

> 日期类型：休息日
> 当日工作：6 小时
> 加班：6 小时

内容`
    const r = parseImportedMarkdown(raw, '2026-12-19 周六上线', '2026-12-20')
    expect(r!.periodStart).toBe('2026-12-19')
    expect(r!.dayType).toBe('weekend')
    expect(r!.workHours).toBe(6)
    expect(r!.overtimeHours).toBe(6)
  })

  it('手写 Markdown（无元数据）退回文件名标题与今天日期', () => {
    const r = parseImportedMarkdown('# 手写日报\n\n今天做了什么', '随手记', '2026-12-20')
    expect(r!.title).toBe('手写日报')
    expect(r!.periodStart).toBe('2026-12-20')
    expect(r!.dayType).toBe('workday')
    expect(r!.content).toBe('今天做了什么')
  })

  it('正文内普通引用保留，无法识别（空内容且无标题）返回 null', () => {
    const r = parseImportedMarkdown('# 标题\n\n> 这是引用内容\n正文', 'x', '2026-12-20')
    expect(r!.content).toContain('> 这是引用内容')
    expect(parseImportedMarkdown('', '空文件', '2026-12-20')).toBeNull()
  })
})
