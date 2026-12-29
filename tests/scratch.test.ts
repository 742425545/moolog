/** 速记纯逻辑：只带当天、去重追加，避免历史记录污染今日日报。 */
import { describe, expect, it } from 'vitest'
import { appendScratchMarkdown, isScratchOnDate, mergeScratchIntoText, scratchTextOnDate, type ScratchItem } from '../src/shared/scratch'

const items: ScratchItem[] = [
  { id: '1', text: '昨天的事', at: '12-28 18:00', date: '2026-12-28' },
  { id: '2', text: '今天联调', at: '12-29 10:00', date: '2026-12-29' },
  { id: '3', text: '旧数据兼容', at: '12-29 09:00' }
]

describe('速记按日期筛选与去重', () => {
  it('只取指定日期，兼容没有 date 的旧条目', () => {
    expect(isScratchOnDate(items[0], '2026-12-29')).toBe(false)
    expect(scratchTextOnDate(items, '2026-12-29')).toBe('今天联调\n旧数据兼容')
  })

  it('AI 素材合并会去掉已有行', () => {
    expect(mergeScratchIntoText('今天联调\n已有素材', '今天联调\n新增一条')).toBe('今天联调\n已有素材\n新增一条')
    expect(mergeScratchIntoText('已有素材', '已有素材')).toBe('已有素材')
  })

  it('追加到 Markdown 时重复带入不产生重复条目', () => {
    const first = appendScratchMarkdown('## 今日完成\n- 做完了', '今天联调\n旧数据兼容')
    expect(first).toBe('## 今日完成\n- 做完了\n\n## 今日速记\n- 今天联调\n- 旧数据兼容')
    expect(appendScratchMarkdown(first, '今天联调\n旧数据兼容')).toBe(first)
    expect(appendScratchMarkdown(first, '旧数据兼容\n新增一条')).toBe(`${first}\n- 新增一条`)
  })
})
