/** AI 素材预算控制单测：单篇截断与总量省略 */
import { describe, expect, it } from 'vitest'
import { capMaterial } from '../src/main/services/ai-material'
import type { DayType } from '../src/shared/types'

/** 构造一条素材的快捷函数 */
function mat(date: string, content: string): { date: string; title: string; content: string; workHours: number; overtimeHours: number; dayType: DayType } {
  return { date, title: `日报${date}`, content, workHours: 8, overtimeHours: 0, dayType: 'workday' }
}

describe('capMaterial 素材预算', () => {
  it('小素材原样保留', () => {
    const r = capMaterial([mat('2026-12-01', '内容A'), mat('2026-12-02', '内容B')])
    expect(r.kept).toHaveLength(2)
    expect(r.omittedCount).toBe(0)
    expect(r.anyTruncated).toBe(false)
    expect(r.kept[0].content).toBe('内容A')
  })

  it('单篇超长截断并加省略标注', () => {
    const long = 'x'.repeat(2000)
    const r = capMaterial([mat('2026-12-01', long)], 60_000, 1200)
    expect(r.anyTruncated).toBe(true)
    expect(r.kept[0].content.length).toBeLessThanOrEqual(1200 + '\n（……正文过长已截断）'.length)
    expect(r.kept[0].content).toContain('（……正文过长已截断）')
    expect(r.omittedCount).toBe(0)
  })

  it('总量超预算时省略最早的若干天，保留最新', () => {
    // 每篇 100 字符，预算 250 → 只能装下最新的 2~3 篇
    const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']
    const r = capMaterial(days.map((d) => mat(d, 'y'.repeat(100))), 250)
    expect(r.omittedCount).toBeGreaterThanOrEqual(1)
    expect(r.kept.at(-1)?.date).toBe('2026-12-04') // 最新一篇必在
    expect(r.kept.map((m) => m.date)).not.toContain('2026-12-01') // 最早的被省略
    expect(r.kept).toEqual([...r.kept].sort((a, b) => a.date.localeCompare(b.date))) // 升序返回
  })

  it('最新一篇超预算也至少保留它（避免素材为空）', () => {
    const r = capMaterial([mat('2026-12-01', 'a'.repeat(100)), mat('2026-12-02', 'b'.repeat(50))], 60)
    expect(r.kept.map((m) => m.date)).toEqual(['2026-12-02'])
    expect(r.omittedCount).toBe(1)
  })
})
