/**
 * 导入 Markdown 日报解析（纯函数，主进程调用 / 单测共用）。
 * 兼容本应用导出的 .md（含 "# 标题"、"> 日期类型：…"、"> 当日工作：…" 等元数据行）
 * 与手写 Markdown（# 标题 + 正文）。
 */
import type { DayType } from './types'
import { DAY_TYPE_LABEL } from './labels'

/** 解析结果 */
export interface ImportedDaily {
  title: string
  content: string
  periodStart: string
  dayType: DayType
  workHours: number
  overtimeHours: number
}

/** 解析导入的 Markdown 文本；无法识别返回 null */
export function parseImportedMarkdown(raw: string, fallbackName: string, today: string): ImportedDaily | null {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let title = fallbackName
  let dayType: DayType = 'workday'
  let workHours = 0
  let overtimeHours = 0
  let periodStart = ''
  const body: string[] = []
  for (const line of lines) {
    if (line.startsWith('# ') && title === fallbackName) {
      title = line.slice(2).trim() || fallbackName
      continue
    }
    const meta = /^>\s*(.+)$/.exec(line)
    if (meta) {
      const t = meta[1].trim()
      const dateType = /^日期类型：(.+)$/.exec(t)
      const work = /^当日工作：([\d.]+)\s*小时$/.exec(t)
      const ot = /^加班：([\d.]+)\s*小时$/.exec(t)
      if (dateType) {
        const label = dateType[1].trim()
        const found = (Object.entries(DAY_TYPE_LABEL) as Array<[DayType, string]>).find(([, v]) => v === label)
        dayType = found ? found[0] : 'workday'
        continue
      }
      if (work) {
        workHours = Number(work[1]) || 0
        continue
      }
      if (ot) {
        overtimeHours = Number(ot[1]) || 0
        continue
      }
    }
    body.push(line)
  }
  // 日期优先取文件名里的 YYYY-MM-DD（导出文件名为 "YYYY-MM-DD 标题.md"），否则取正文首个日期，再否则今天
  const nameDate = /(\d{4}-\d{2}-\d{2})/.exec(fallbackName)?.[1] ?? ''
  if (!periodStart) periodStart = nameDate
  if (!periodStart) {
    const inBody = /(\d{4}-\d{2}-\d{2})/.exec(body.join('\n'))?.[1] ?? ''
    periodStart = inBody || today
  }
  const content = body.join('\n').trim()
  if (!content && title === fallbackName) return null
  return { title, content: content || '（导入内容为空）', periodStart, dayType, workHours, overtimeHours }
}
