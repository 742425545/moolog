/**
 * 跨端纯文本工具（无 DOM / Node 依赖，可单测）。
 */

/**
 * 剥掉模型输出整体包裹的 Markdown 代码围栏（```markdown … ```）。
 * 很多模型习惯把整篇回复包在围栏里，直接采用会让正文变成一个大代码块。
 * 仅当围栏包裹「全文」时才剥（正文内部合法的围栏不动）。
 */
export function stripOuterCodeFence(text: string): string {
  const t = text.trim()
  const m = /^```[\w-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t)
  return m ? m[1].replace(/\n$/, '') : t
}

/**
 * 正文摘要（列表 / 时间线卡片用）：标题行、引用、表格行、代码块整段不进摘要
 * （否则每条摘要都以「今日完成」开头），去掉列表符号，链接只留文字，
 * 剥掉行内 Markdown 标记，折叠空白后截断到 max 字符。
 */
export function summarize(markdown: string, max: number): string {
  const lines: string[] = []
  let inCode = false
  for (const raw of markdown.split('\n')) {
    if (/^\s*```/.test(raw)) {
      inCode = !inCode // 围栏行：切换代码块内外状态
      continue
    }
    if (inCode || /^\s*(#{1,6}\s|>|\|)/.test(raw)) continue
    lines.push(raw.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ''))
  }
  const text = lines
    .join(' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > max ? `${text.slice(0, max)}…` : text
}
