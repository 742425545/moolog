/** 文本工具单测：剥模型输出的整篇代码围栏、正文摘要 */
import { describe, expect, it } from 'vitest'
import { stripOuterCodeFence, summarize } from '../src/shared/text'

describe('stripOuterCodeFence', () => {
  it('剥掉 ```markdown 围栏（模型最常见的行为）', () => {
    const out = stripOuterCodeFence('```markdown\n## 本周完成\n- 事项 A\n```')
    expect(out).toBe('## 本周完成\n- 事项 A')
  })

  it('剥掉无语言标注的围栏', () => {
    expect(stripOuterCodeFence('```\n正文\n```')).toBe('正文')
  })

  it('围栏内以空行/多行内容原样保留，仅去掉紧贴围栏的换行', () => {
    expect(stripOuterCodeFence('```md\nA\n\nB\n\n```')).toBe('A\n\nB')
  })

  it('没有整篇围栏时原样返回（首尾空白裁剪）', () => {
    expect(stripOuterCodeFence('  ## 标题\n- 列表  ')).toBe('## 标题\n- 列表')
  })

  it('正文内部的围栏不动（只剥包裹全文的那一层）', () => {
    const md = '说明\n\n```js\ncode()\n```\n'
    expect(stripOuterCodeFence(md)).toBe(md.trim())
  })

  it('只有开头围栏没有结尾时原样返回', () => {
    expect(stripOuterCodeFence('```\n半截')).toBe('```\n半截')
  })
})

describe('summarize 正文摘要', () => {
  it('标题行不进摘要（否则每条都以「今日完成」开头），列表项合并成一句', () => {
    const md = '## 今日完成\n- 梳理调用链，定位竞态\n- 补齐回归用例\n\n## 明日计划\n- 补灰度方案'
    expect(summarize(md, 50)).toBe('梳理调用链，定位竞态 补齐回归用例 补灰度方案')
  })

  it('表格行、代码围栏、引用被剔除；行内标记与链接只留文字', () => {
    const md = '> 引用\n\n| 指标 | 优化前 |\n|---|---|\n| P99 | 1.8s |\n\n```java\ncode()\n```\n\n结论：**通过**，见 [设计文档](https://example.com/a)'
    expect(summarize(md, 80)).toBe('结论：通过，见 设计文档')
  })

  it('超出长度截断并加省略号；未超出原样返回', () => {
    expect(summarize('一二三四五', 3)).toBe('一二三…')
    expect(summarize('一二三', 3)).toBe('一二三')
  })

  it('空正文返回空串', () => {
    expect(summarize('', 50)).toBe('')
  })
})
