/**
 * Word 导出服务：使用 docx 库把报表导出为 .docx。
 * 正文解析复用 marked 词法结果（与界面预览同一解析器，避免「预览所见 ≠ 导出所得」）：
 * 标题 / 有序与无序列表（含嵌套）/ 粗斜体 / 行内代码 / 代码块 / 引用 / 分割线 / 表格（简化为文本行）。
 */
import { Document, HeadingLevel, Packer, Paragraph, ShadingType, TextRun } from 'docx'
import { marked, type Token, type Tokens } from 'marked'
import { DAY_TYPE_LABEL, REPORT_TYPE_LABEL } from '@shared/labels'
import type { DayType, ReportType } from '@shared/types'

/** 行内样式（粗体 / 斜体 / 颜色沿嵌套传递） */
interface RunStyle {
  bold?: boolean
  italics?: boolean
  color?: string
}

/** marked 行内 token → TextRun 数组 */
function runsFrom(tokens: Token[] | undefined, style: RunStyle = {}): TextRun[] {
  const runs: TextRun[] = []
  for (const t of tokens ?? []) {
    if (t.type === 'strong') runs.push(...runsFrom((t as Tokens.Strong).tokens, { ...style, bold: true }))
    else if (t.type === 'em') runs.push(...runsFrom((t as Tokens.Em).tokens, { ...style, italics: true }))
    else if (t.type === 'codespan') runs.push(new TextRun({ text: (t as Tokens.Codespan).text, font: 'Consolas', ...style }))
    else if (t.type === 'link') runs.push(...runsFrom((t as Tokens.Link).tokens, style))
    else if (t.type === 'br') runs.push(new TextRun({ text: '', break: 1 }))
    else {
      // text / escape：可能仍带嵌套行内 token（如强调内的文字），有则递归
      const text = t as Tokens.Text
      if (Array.isArray(text.tokens) && text.tokens.length) runs.push(...runsFrom(text.tokens, style))
      else if (text.text) runs.push(new TextRun({ text: text.text, ...style }))
    }
  }
  return runs
}

/** 标题深度（1~3）→ docx 标题级别 */
const HEADING_LEVELS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3] as const

/** 渲染列表（含嵌套递归）：条目用「• / 1.」前缀 + 缩进，有序无序表现一致 */
function renderList(list: Tokens.List, depth: number, out: Paragraph[]): void {
  const startNo = typeof list.start === 'number' ? list.start : 1
  list.items.forEach((item, i) => {
    const marker = list.ordered ? `${startNo + i}. ` : '• '
    // 条目正文：把首个块（text/paragraph）的行内内容合成为条目行
    const inline: Token[] = []
    for (const sub of item.tokens) {
      if (sub.type === 'text' || sub.type === 'paragraph') {
        const st = sub as Tokens.Text
        if (Array.isArray(st.tokens) && st.tokens.length) inline.push(...st.tokens)
        else if (st.text) inline.push(st)
      }
    }
    out.push(
      new Paragraph({
        children: [new TextRun({ text: marker, bold: true, color: '475569' }), ...runsFrom(inline)],
        indent: { left: 360 + depth * 360, hanging: 260 }
      })
    )
    // 嵌套列表递归（更深层级缩进）
    for (const sub of item.tokens) {
      if (sub.type === 'list') renderList(sub as Tokens.List, depth + 1, out)
    }
  })
}

/** Markdown 正文 → docx 段落数组 */
export function markdownToParagraphs(md: string): Paragraph[] {
  const out: Paragraph[] = []
  for (const t of marked.lexer(md)) {
    switch (t.type) {
      case 'heading':
        out.push(
          new Paragraph({
            heading: HEADING_LEVELS[Math.min(3, (t as Tokens.Heading).depth) - 1],
            children: runsFrom((t as Tokens.Heading).tokens)
          })
        )
        break
      case 'paragraph':
        out.push(new Paragraph({ children: runsFrom((t as Tokens.Paragraph).tokens) }))
        break
      case 'list':
        renderList(t as Tokens.List, 0, out)
        break
      case 'code': {
        // 代码块：等宽字体 + 浅灰底，逐行成段
        const code = t as Tokens.Code
        for (const line of code.text.replace(/\n$/, '').split('\n')) {
          out.push(
            new Paragraph({
              children: [new TextRun({ text: line || ' ', font: 'Consolas', size: 18 })],
              shading: { type: ShadingType.CLEAR, fill: 'F2F3F5' },
              indent: { left: 200 }
            })
          )
        }
        break
      }
      case 'blockquote':
        // 引用：斜体灰字 + 左缩进（内部块递归为普通内容，不追求完全还原）
        for (const sub of (t as Tokens.Blockquote).tokens) {
          if (sub.type === 'paragraph') {
            out.push(
              new Paragraph({
                children: runsFrom((sub as Tokens.Paragraph).tokens, { italics: true, color: '6B7280' }),
                indent: { left: 360 }
              })
            )
          } else if (sub.type === 'list') {
            renderList(sub as Tokens.List, 1, out)
          }
        }
        break
      case 'hr':
        out.push(new Paragraph({ children: [new TextRun({ text: '────────', color: '8A919F' })] }))
        break
      case 'table': {
        // 表格：简化为「单元格 | 单元格」文本行（工作报表场景足够）
        const table = t as Tokens.Table
        for (const row of [table.header, ...table.rows]) {
          const children: TextRun[] = []
          row.forEach((cell, i) => {
            if (i) children.push(new TextRun({ text: '　|　', color: '8A919F' }))
            children.push(...runsFrom(cell.tokens))
          })
          out.push(new Paragraph({ children }))
        }
        break
      }
      case 'html': {
        // 块级 HTML：剥离标签后输出纯文本（与净化后的预览口径一致——不执行、不还原结构）
        const text = (t as Tokens.HTML).text?.replace(/<[^>]*>/g, '').trim()
        if (text) out.push(new Paragraph({ children: [new TextRun(text)] }))
        break
      }
      default:
        break // space 等空白块跳过
    }
  }
  return out
}

/** 生成 .docx 文件 Buffer：标题 + 元信息行 + 正文 */
export async function buildReportDocx(report: {
  title: string
  type: string
  periodStart: string
  periodEnd: string
  dayType: string
  workHours: number
  overtimeHours: number
  aiAssisted: boolean
  content: string
}): Promise<Buffer> {
  const meta: string[] = [
    `类型：${REPORT_TYPE_LABEL[report.type as ReportType] ?? report.type}`,
    `期间：${report.periodStart}${report.periodStart !== report.periodEnd ? ` 至 ${report.periodEnd}` : ''}`
  ]
  if (report.aiAssisted) meta.push('初稿由 AI 辅助生成，本人确认')
  if (report.type === 'daily') {
    meta.push(`日期类型：${DAY_TYPE_LABEL[report.dayType as DayType] ?? report.dayType}`)
    if (report.workHours > 0) meta.push(`当日工作：${report.workHours} 小时`)
    if (report.overtimeHours > 0) meta.push(`加班：${report.overtimeHours} 小时`)
  }
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: report.title, bold: true })] }),
          new Paragraph({ children: [new TextRun({ text: meta.join('　|　'), color: '8A919F', size: 20 })] }),
          ...markdownToParagraphs(report.content)
        ]
      }
    ]
  })
  return Packer.toBuffer(doc)
}
