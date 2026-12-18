/**
 * 数据服务：数据库文件备份（手动 / 每日自动 / 还原）与全量 Markdown 导出。
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog, BrowserWindow } from 'electron'
import { DAY_TYPE_LABEL, REPORT_TYPE_LABEL } from '@shared/labels'
import { dueForDailyRun, toDateStr } from '@shared/reminder'
import type { BackupSettings, DayType, ReportType } from '@shared/types'
import type { DatabaseType } from '../db/types'
import { getSettings } from '../db/settings'

/** 自动备份默认值：开启、启动即备份、保留 7 份、存默认目录 */
export const DEFAULT_BACKUP: BackupSettings = { enabled: true, keepCount: 7, dir: '', time: '' }

/** 备份目录：用户配置优先，否则「数据目录\backups」；目录不存在时自动创建并返回 */
function ensureBackupDir(settings: BackupSettings): string {
  const dir = settings.dir.trim() || path.join(app.getPath('userData'), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * 每日自动备份（满足条件时执行一次）：启用 && 今天未备份 && 已到备份时间（空=启动即备份）。
 * 文件名 moolog-YYYYMMDD.db 判重；超出保留份数删最旧的。失败静默（手动备份仍可用，不阻断启动）。
 */
export function runDailyBackupIfNeeded(db: DatabaseType, settings: BackupSettings): void {
  if (!settings.enabled || settings.keepCount < 1) return
  try {
    const dir = ensureBackupDir(settings)
    const target = path.join(dir, `moolog-${toDateStr(new Date()).replace(/-/g, '')}.db`)
    if (fs.existsSync(target)) return // 今天已备份
    if (!dueForDailyRun(settings.time, new Date())) return // 未到备份时间
    db.pragma('wal_checkpoint(TRUNCATE)')
    fs.copyFileSync(db.name, target)
    // 滚动清理：文件名含日期，字典序即时间序
    const files = fs.readdirSync(dir).filter((f) => /^moolog-\d{8}\.db$/.test(f)).sort()
    for (const old of files.slice(0, Math.max(0, files.length - settings.keepCount))) fs.unlinkSync(path.join(dir, old))
  } catch {
    // 目录不可写等场景静默跳过
  }
}

/** 启动每日备份调度器：启动立即检查一次（错过时间点开机可补备），之后每 30 秒轮询（设置改动即时生效） */
export function startBackupScheduler(db: DatabaseType, getBackupSettings: () => BackupSettings): void {
  const tick = () => runDailyBackupIfNeeded(db, getBackupSettings())
  tick()
  const timer = setInterval(tick, 30_000)
  timer.unref?.()
}

/**
 * 从备份还原：选备份文件 → 确认 → 先把当前数据留一份「还原前快照」防呆 →
 * 关库、覆盖、清 WAL 残留 → 自动重启应用。任一步用户取消则原样返回。
 */
export async function restoreFromBackup(db: DatabaseType): Promise<{ ok: boolean; message: string }> {
  const win = BrowserWindow.getFocusedWindow()
  // 还原对话框默认打开用户配置的备份目录（未配置则系统默认位置）
  const startDir = getSettings<BackupSettings>(db, 'backup', DEFAULT_BACKUP).dir.trim()
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: '选择要还原的备份文件',
    defaultPath: startDir,
    filters: [{ name: 'SQLite 数据库', extensions: ['db'] }],
    properties: ['openFile']
  })
  const file = filePaths[0]
  if (canceled || !file) return { ok: false, message: '已取消' }

  const confirm = await dialog.showMessageBox(win!, {
    type: 'warning',
    title: '还原备份',
    message: '确定用这份备份覆盖当前全部数据吗？',
    detail: `还原将覆盖当前数据库并自动重启应用。\n还原前会先把当前数据留一份快照（moolog-before-restore-….db），以防还原错了文件。\n\n${file}`,
    buttons: ['取消', '覆盖并重启'],
    defaultId: 0,
    cancelId: 0
  })
  if (confirm.response !== 1) return { ok: false, message: '已取消' }

  try {
    // 防呆快照：还原有风险，先保住现状（含时间戳，不参与每日备份滚动清理）
    const stamp = new Date()
    const t = `${pad2(stamp.getHours())}${pad2(stamp.getMinutes())}${pad2(stamp.getSeconds())}`
    const snap = path.join(startDir, `moolog-before-restore-${toDateStr(stamp).replace(/-/g, '')}-${t}.db`)
    fs.mkdirSync(startDir, { recursive: true })
    db.pragma('wal_checkpoint(TRUNCATE)')
    fs.copyFileSync(db.name, snap)

    // 关库 → 覆盖 → 清 WAL/SHM 残留（旧日志文件与新数据不匹配会导致数据错乱）
    db.close()
    for (const suffix of ['-wal', '-shm']) {
      const leftover = db.name + suffix
      if (fs.existsSync(leftover)) fs.unlinkSync(leftover)
    }
    fs.copyFileSync(file, db.name)

    app.relaunch()
    app.exit(0)
    return { ok: true, message: '正在还原并重启…' }
  } catch (err) {
    return { ok: false, message: `还原失败：${(err as Error).message}` }
  }
}

/** 文件名安全化：去掉 Windows 非法字符 */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

/** 两位补零（时间戳文件名用） */
const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * 备份数据库：WAL 模式下先执行 checkpoint 收紧日志，再复制 db 文件到用户选择的位置。
 * 返回 { ok, message }；用户取消返回 ok=false。
 */
export async function backupDatabase(db: DatabaseType): Promise<{ ok: boolean; message: string }> {
  const win = BrowserWindow.getFocusedWindow()
  const defaultName = `moolog-backup-${toDateStr(new Date()).replace(/-/g, '')}.db`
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
    const type = r.type as ReportType
    const dir = path.join(root, REPORT_TYPE_LABEL[type] ?? type)
    fs.mkdirSync(dir, { recursive: true })
    const meta: string[] = [`> ${REPORT_TYPE_LABEL[type]} · ${r.period_start}${r.period_start !== r.period_end ? ` 至 ${r.period_end}` : ''}`]
    if (type === 'daily') {
      meta.push(`> 日期类型：${DAY_TYPE_LABEL[r.day_type as DayType] ?? r.day_type}`)
      if ((r.work_hours as number) > 0) meta.push(`> 当日工作：${r.work_hours} 小时`)
      if ((r.overtime_hours as number) > 0) meta.push(`> 加班：${r.overtime_hours} 小时`)
    }
    const file = path.join(dir, safeName(String(r.period_start) + ' ' + String(r.title)) + '.md')
    fs.writeFileSync(file, `# ${r.title}\n\n${meta.join('\n')}\n\n${r.content}\n`)
    count++
  }
  return { ok: true, message: `已导出 ${count} 个文件至 ${root}` }
}
