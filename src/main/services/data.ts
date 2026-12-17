/**
 * 数据服务：数据库文件备份与全量 Markdown 导出。
 */
import fs from 'node:fs'
import path from 'node:path'
import { dialog, BrowserWindow } from 'electron'
import type { DatabaseType } from '../db/types'
import type { Report } from '@shared/types'

/** 文件名安全化：去掉 Windows 非法字符 */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

/**
 * 备份数据库：WAL 模式下先执行 checkpoint 收紧日志，再复制 db 文件到用户选择的位置。
 * 返回 { ok, message }；用户取消返回 ok=false。
 */
export async function backupDatabase(db: DatabaseType): Promise<{ ok: boolean; message: string }> {
  const win = BrowserWindow.getFocusedWindow()
  const stamp = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  const defaultName = `moolog-backup-${stamp.getFullYear()}${p(stamp.getMonth() + 1)}${p(stamp.getDate())}.db`
  const { canceled, filePath } = await dialog.showSaveDialog(win!, {
    title: '备份 MooLog 数据',
    defaultPath: defaultName,
    filters: [{ name: 'SQLite 数据库', extensions: ['db'] }]
  })
  if (canceled || !filePath) return { ok: false, message: '已取消' }
  db.pragma('wal_checkpoint(TRUNCATE)') // 把 WAL 日志合并进主文件，保证备份完整
  const src = db.name
  fs.copyFileSync(src, filePath)
  return { ok: true, message: filePath }
}

const TYPE_LABEL: Record<Report['type'], string> = {
  daily: '日报',
  weekly: '周报',
  monthly: '月度总结',
  quarterly: '季度总结',
  halfYearly: '半年总结',
  yearly: '年度总结'
}

const DAY_TYPE_LABEL: Record<string, string> = { workday: '工作日', weekend: '周末', holiday: '法定节假日' }

/**
 * 全量导出 Markdown：选择一个目录，按报表类型建子目录，每篇报表一个 .md 文件。
 * 返回导出的文件数量；用户取消返回 -1。
 */
export async function exportAllMarkdown(db: DatabaseType): Promise<{ ok: boolean; message: string }> {
  const win = BrowserWindow.getFocusedWindow()
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: '选择导出目录',
    properties: ['openDirectory', 'createDirectory']
  })
  if (canceled || !filePaths[0]) return { ok: false, message: '已取消' }
  const root = filePaths[0]
  const rows = db
    .prepare('SELECT * FROM report ORDER BY type ASC, period_start ASC')
    .all() as Array<Record<string, unknown>>
  let count = 0
  for (const r of rows) {
    const type = r.type as Report['type']
    const dir = path.join(root, TYPE_LABEL[type] ?? type)
    fs.mkdirSync(dir, { recursive: true })
    const meta: string[] = [`> ${TYPE_LABEL[type]} · ${r.period_start}${r.period_start !== r.period_end ? ` 至 ${r.period_end}` : ''}`]
    if (type === 'daily') {
      meta.push(`> 日期类型：${DAY_TYPE_LABEL[r.day_type as string] ?? r.day_type}`)
      if ((r.work_hours as number) > 0) meta.push(`> 当日工作：${r.work_hours} 小时`)
      if ((r.overtime_hours as number) > 0) meta.push(`> 加班：${r.overtime_hours} 小时`)
    }
    const file = path.join(dir, safeName(String(r.period_start) + ' ' + String(r.title)) + '.md')
    fs.writeFileSync(file, `# ${r.title}\n\n${meta.join('\n')}\n\n${r.content}\n`)
    count++
  }
  return { ok: true, message: `已导出 ${count} 个文件至 ${root}` }
}
