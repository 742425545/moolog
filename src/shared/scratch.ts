/** 随手速记的纯逻辑：按日期筛选、文本合并与去重（本地 localStorage / 编辑器 / AI 素材共用）。 */
export interface ScratchItem {
  id: string
  text: string
  at: string
  /** 录入日期 YYYY-MM-DD；旧数据没有该字段时回退用 at（MM-DD HH:mm）匹配 */
  date?: string
}

/** 该速记是否属于指定日期 */
export function isScratchOnDate(item: ScratchItem, date: string): boolean {
  return item.date ? item.date === date : item.at.startsWith(date.slice(5))
}

/** 取指定日期的速记正文（一行一条） */
export function scratchTextOnDate(items: ScratchItem[], date: string): string {
  return items
    .filter((item) => isScratchOnDate(item, date))
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join('\n')
}

/** 把速记条目去重后并入普通文本（AI 素材框用） */
export function mergeScratchIntoText(existing: string, text: string): string {
  const lines = existing.split('\n').map((line) => line.trim()).filter(Boolean)
  const seen = new Set(lines)
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line && !seen.has(line)) {
      seen.add(line)
      lines.push(line)
    }
  }
  return lines.join('\n')
}

/** 把速记正文追加到日报 Markdown 的「今日速记」分节；已有条目不会重复追加 */
export function appendScratchMarkdown(markdown: string, text: string): string {
  const base = markdown.trim()
  const existing = new Set(base.split('\n').map((line) => line.trim()))
  const fresh = [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))].filter(
    (line) => !existing.has(`- ${line}`)
  )
  if (!fresh.length) return markdown
  const block = fresh.map((line) => `- ${line}`).join('\n')
  return base.includes('## 今日速记') ? `${base}\n${block}` : `${base ? `${base}\n\n` : ''}## 今日速记\n${block}`
}
