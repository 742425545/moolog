/**
 * Word 导出服务：使用 docx 库把报表导出为 .docx。
 * Markdown 做轻量转换：## / ### → 标题，- 开头 → 项目符号，**粗体** → 加粗文本，其余为正文段落。
 */
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx'

/** 解析 **粗体** 内联标记为 TextRun 数组 */
function parseInlineRuns(text: string): TextRun[] {
  const runs: TextRun[] = []
  const re = /\*\*(.+?)\*\*/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) runs.push(new TextRun(text.slice(last, m.index)))
    runs.push(new TextRun({ text: m[1], bold: true }))
    last = m.index + m[0].length
  }
  if (last < text.length) runs.push(new TextRun(text.slice(last)))
  return runs.length ? runs : [new TextRun(text)]
}

/** Markdown 正文 → docx 段落数组 */
function markdownToParagraphs(md: string): Paragraph[] {
  const out: Paragraph[] = []
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd()
    if (!line.trim()) continue
    if (line.startsWith('### ')) out.push(new Paragraph({ heading: HeadingLevel.HEADING_3, children: parseInlineRuns(line.slice(4)) }))
    else if (line.startsWith('## ')) out.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: parseInlineRuns(line.slice(3)) }))
    else if (line.startsWith('# ')) out.push(new Paragraph({ heading: HeadingLevel.HEADING_1, children: parseInlineRuns(line.slice(2)) }))
    else if (/^[-*]\s+/.test(line)) out.push(new Paragraph({ bullet: { level: 0 }, children: parseInlineRuns(line.replace(/^[-*]\s+/, '')) }))
    else out.push(new Paragraph({ children: parseInlineRuns(line) }))
  }
  return out
}

const DAY_TYPE_LABEL: Record<string, string> = { workday: '工作日', weekend: '周末', holiday: '法定节假日' }

/** 生成 .docx 文件 Buffer：标题 + 元信息行 + 正文 */
export async function buildReportDocx(report: {
  title: string
  type: string
  periodStart: string
  periodEnd: string
  dayType: string
  workHours: number
  overtimeHours: number
  content: string
}): Promise<Buffer> {
  const TYPE_LABEL: Record<string, string> = { daily: '日报', weekly: '周报', monthly: '月度总结', quarterly: '季度总结', halfYearly: '半年总结', yearly: '年度总结' }
  const meta: string[] = [
    `类型：${TYPE_LABEL[report.type] ?? report.type}`,
    `期间：${report.periodStart}${report.periodStart !== report.periodEnd ? ` 至 ${report.periodEnd}` : ''}`
  ]
  if (report.type === 'daily') {
    meta.push(`日期类型：${DAY_TYPE_LABEL[report.dayType] ?? report.dayType}`)
    if (report.workHours > 0) meta.push(`当日工作：${report.workHours} 小时`)
    if (report.overtimeHours > 0) meta.push(`加班：${report.overtimeHours} 小时`)
  }
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ heading: HeadingLevel.TITLE, children: parseInlineRuns(report.title) }),
          new Paragraph({ children: [new TextRun({ text: meta.join('　|　'), color: '8A919F', size: 20 })] }),
          ...markdownToParagraphs(report.content)
        ]
      }
    ]
  })
  return Packer.toBuffer(doc)
}
