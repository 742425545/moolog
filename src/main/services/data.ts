/**
 * 数据服务：数据库文件备份（手动 / 每日自动 / 还原）与全量 Markdown 导出。
 * 备份统一走 SQLite VACUUM INTO：快照自带事务一致性（checkpoint+复制在两步之间落进
 * WAL 的写入会丢），顺带压实文件，且无需先收紧 WAL。
 * 还原流程：校验备份可用 → 还原前快照防呆 → 先落临时文件再关库换文件（把不可逆窗口压到一次 rename）→ 自动重启。
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, dialog, BrowserWindow } from 'electron'
import { DAY_TYPE_LABEL, REPORT_TYPE_LABEL } from '@shared/labels'
import { classifyBackupFile, selectExpiredBackups, selectExpiredSnapshots } from '@shared/backup'
import { effectiveCalendar } from '@shared/holiday'
import { finalizeImportedDaily, parseImportedMarkdown } from '@shared/import-md'
import { shouldRunDailyBackup, toDateStr } from '@shared/reminder'
import { hasAnyReport, nowStr, saveReport } from '../db/report'
import { getSetting, getSettings, setSettings } from '../db/settings'
import type { DatabaseType } from '../db/types'
import type { BackupFileInfo, BackupSettings, BackupStatus, DayType, IpcResult, ReportSaveRequest, ReportType } from '@shared/types'
import { log } from './logger'
import { relaunchArgs } from './relaunch'
import { verifyBackupFile } from './backup-file'
import { validateReport } from './report-validation'

/** 备份目录：用户配置优先，否则「数据目录\backups」（只算路径，不建目录） */
export function backupDirOf(settings: { dir: string }): string {
  return settings.dir.trim() || path.join(app.getPath('userData'), 'backups')
}

/** 确保备份目录存在并返回其路径 */
function ensureBackupDir(settings: { dir: string }): string {
  const dir = backupDirOf(settings)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 最近一次已记录的失败原因（调度器每 30 秒轮询，同一错误只记录一次，不刷屏） */
let lastLoggedError = ''

/** 自动备份失败后的重试间隔（毫秒）：失败后不再跟着 30 秒轮询硬撞，隔 10 分钟再试 */
const BACKUP_RETRY_INTERVAL_MS = 10 * 60_000
/** 上次自动备份失败的时刻（0 = 无失败记录；成功后清零） */
let lastBackupFailureAt = 0

/** 记录自动备份运行状态（设置页展示；失败同时写主进程日志） */
function recordBackupStatus(db: DatabaseType, lastError = ''): void {
  if (lastError && lastError === lastLoggedError) return
  lastLoggedError = lastError
  try {
    setSettings(db, 'backupStatus', { lastAt: nowStr(), lastError } satisfies BackupStatus)
  } catch {
    /* 状态记录失败不影响主流程 */
  }
  if (lastError) log(`自动备份失败：${lastError}`)
}

/**
 * 生成数据库一致性快照（VACUUM INTO）。
 * 目标文件必须不存在（SQLite 语义），由调用方负责判重 / 清理；路径中的单引号按 SQL 字面量转义。
 */
function vacuumInto(db: DatabaseType, target: string): void {
  db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`)
}

/**
 * 每日自动备份（满足条件时执行一次）：
 * - 当天已备份（文件存在）→ 跳过；
 * - 当天首次启动（catchUp=true）且尚未备份 → 立即补备（不论是否到设定时间）：
 *   用户常在工作时段开应用，若只在到点后备份、备份时间又设在关应用后的晚上，
 *   当天永远漏备、第二天重复同样情况；
 * - 应用跨夜常驻 → 到设定时间且当天未备份才备；时间留空 = 立即。
 * 文件名 moolog-YYYYMMDD.db 判重；超出保留份数删最旧的（含还原前快照滚动清理）。失败记录状态与日志。
 */
export function runDailyBackupIfNeeded(db: DatabaseType, settings: BackupSettings, catchUp = false): void {
  if (!settings.enabled || settings.keepCount < 1) return
  if (!hasAnyReport(db)) return
  try {
    const now = new Date()
    const target = path.join(backupDirOf(settings), `moolog-${toDateStr(now).replace(/-/g, '')}.db`)
    const existsToday = fs.existsSync(target)
    if (!shouldRunDailyBackup({ existsToday, catchUp, time: settings.time, now })) return
    // 失败后短暂退避，避免备份盘未就绪时每 30 秒刷错误
    if (Date.now() - lastBackupFailureAt < BACKUP_RETRY_INTERVAL_MS) return
    const dir = ensureBackupDir(settings)
    vacuumInto(db, target)
    lastBackupFailureAt = 0
    const files = fs.readdirSync(dir)
    for (const old of selectExpiredBackups(files, settings.keepCount)) {
      fs.unlinkSync(path.join(dir, old))
    }
    // 还原前快照只保留最近 SNAPSHOT_KEEP 份，防止每次还原后永久堆积
    for (const old of selectExpiredSnapshots(files)) {
      fs.unlinkSync(path.join(dir, old))
    }
    recordBackupStatus(db)
  } catch (err) {
    lastBackupFailureAt = Date.now()
    recordBackupStatus(db, (err as Error).message)
  }
}

/** 启动每日备份调度器：首次有报表后才执行补备，之后每 30 秒轮询（跨夜到点 / 设置改动即时生效） */
export function startBackupScheduler(db: DatabaseType, getBackupSettings: () => BackupSettings): void {
  let catchUpPending = true
  const tick = (): void => {
    if (!hasAnyReport(db)) return
    runDailyBackupIfNeeded(db, getBackupSettings(), catchUpPending)
    catchUpPending = false
  }
  tick()
  const timer = setInterval(tick, 30_000)
  timer.unref?.()
}

/** 从备份目录中的指定文件还原（备份中心列表点击还原）：校验文件名在备份目录内，避免任意路径 */
export async function restoreBackupFile(db: DatabaseType, win: BrowserWindow | null, file: string): Promise<IpcResult<string>> {
  const settings = getSetting(db, 'backup')
  const dir = path.resolve(ensureBackupDir(settings))
  const resolved = path.resolve(file)
  // 只允许备份目录下的 .db 文件（防路径穿越）
  if (path.dirname(resolved) !== dir || path.extname(resolved).toLowerCase() !== '.db' || !fs.existsSync(resolved)) {
    return { ok: false, error: '备份文件不存在或不在备份目录内', canceled: false }
  }
  return restoreFromBackupFile(db, win, resolved)
}

/**
 * 从备份还原（系统文件框版）：用户选文件后走统一还原流程。
 */
export async function restoreFromBackup(db: DatabaseType, win: BrowserWindow | null): Promise<IpcResult<string>> {
  const settings = getSetting(db, 'backup')
  const backupDir = backupDirOf(settings)
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: '选择要还原的备份文件',
    defaultPath: backupDir,
    filters: [{ name: 'SQLite 数据库', extensions: ['db'] }],
    properties: ['openFile']
  })
  const file = filePaths[0]
  if (canceled || !file) return { ok: false, error: '已取消', canceled: true }
  return restoreFromBackupFile(db, win, file)
}

/** 统一还原：确认 → 校验备份 → 还原前快照 → 临时文件 → 关库换文件 → 重启 */
async function restoreFromBackupFile(db: DatabaseType, win: BrowserWindow | null, file: string): Promise<IpcResult<string>> {
  const settings = getSetting(db, 'backup')
  const confirm = await dialog.showMessageBox(win!, {
    type: 'warning',
    title: '还原备份',
    message: '确定用这份备份覆盖当前全部数据吗？',
    detail: `还原将覆盖当前数据库并自动重启应用。\n还原前会先把当前数据留一份快照（moolog-before-restore-….db，最多保留 3 份），以防还原错了文件。\n\n${file}`,
    buttons: ['取消', '覆盖并重启'],
    defaultId: 0,
    cancelId: 0
  })
  if (confirm.response !== 1) return { ok: false, error: '已取消', canceled: true }

  // 先校验备份可用，坏文件绝不覆盖当前数据
  const invalid = verifyBackupFile(file)
  if (invalid) return { ok: false, error: invalid, canceled: false }

  // 先把备份拷到数据目录下的临时文件（此步失败时原库毫发无损），
  // 成功后才关库换文件——「库已关闭但文件没换成」的僵尸窗口被压到一次 rename
  const incoming = `${db.name}.incoming`
  try {
    // 防呆快照：还原前先保住现状（含时间戳，不参与每日备份滚动清理）
    const stamp = new Date()
    const t = `${pad2(stamp.getHours())}${pad2(stamp.getMinutes())}${pad2(stamp.getSeconds())}`
    const snapDir = ensureBackupDir(settings)
    const snap = path.join(snapDir, `moolog-before-restore-${toDateStr(stamp).replace(/-/g, '')}-${t}.db`)
    if (fs.existsSync(snap)) fs.rmSync(snap) // 同秒内重试：VACUUM INTO 要求目标不存在
    vacuumInto(db, snap)
    // 快照只保留最近 3 份（滚动删除最旧）
    for (const old of selectExpiredSnapshots(fs.readdirSync(snapDir))) {
      try { fs.unlinkSync(path.join(snapDir, old)) } catch { /* 清理失败不影响还原 */ }
    }
    fs.copyFileSync(file, incoming)
    db.close()
    for (const suffix of ['-wal', '-shm']) {
      const leftover = db.name + suffix
      if (fs.existsSync(leftover)) fs.unlinkSync(leftover)
    }
    fs.renameSync(incoming, db.name)

    app.relaunch({ args: relaunchArgs() })
    app.exit(0)
    return { ok: true, value: '正在还原并重启…' }
  } catch (err) {
    log(`还原备份失败：${(err as Error).stack ?? err}`)
    try {
      fs.unlinkSync(incoming) // 清掉没派上用场的临时副本
    } catch {
      /* 没有残留 */
    }
    // 库已关闭后任何失败：重启应用恢复可用（原文件在 rename 前不会被破坏），并弹原生框说明
    if (!db.open) {
      void dialog
        .showMessageBox(win!, {
          type: 'error',
          message: '还原失败',
          detail: `${(err as Error).message}\n\n应用将重启以恢复正常。`
        })
        .finally(() => {
          app.relaunch({ args: relaunchArgs() })
          app.exit(1)
        })
    }
    return { ok: false, error: `还原失败：${(err as Error).message}`, canceled: false }
  }
}

/** 列出备份目录中的 .db 文件（备份中心用）：按修改时间倒序，附分类与大小 */
export function listBackupFiles(db: DatabaseType): BackupFileInfo[] {
  const settings = getSetting(db, 'backup')
  const dir = backupDirOf(settings)
  if (!fs.existsSync(dir)) return []
  const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.db'))
  return files
    .map((name) => {
      const full = path.join(dir, name)
      const st = fs.statSync(full)
      return {
        name,
        path: full,
        size: st.size,
        modifiedAt: fmtFileTime(st.mtime),
        kind: classifyBackupFile(name)
      } satisfies BackupFileInfo
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt) || b.name.localeCompare(a.name))
}

/** 文件修改时间格式化 YYYY-MM-DD HH:mm */
function fmtFileTime(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 删除备份目录中的指定备份文件（带原生确认框；只允许删除备份目录内的 .db） */
export async function deleteBackupFile(db: DatabaseType, win: BrowserWindow | null, file: string): Promise<IpcResult<string>> {
  const settings = getSetting(db, 'backup')
  const dir = path.resolve(ensureBackupDir(settings))
  const resolved = path.resolve(file)
  if (path.dirname(resolved) !== dir || path.extname(resolved).toLowerCase() !== '.db' || !fs.existsSync(resolved)) {
    return { ok: false, error: '备份文件不存在或不在备份目录内', canceled: false }
  }
  const confirm = await dialog.showMessageBox(win!, {
    type: 'warning',
    title: '删除备份',
    message: `确定删除这份备份吗？删除后不可恢复。`,
    detail: path.basename(resolved),
    buttons: ['取消', '删除'],
    defaultId: 0,
    cancelId: 0
  })
  if (confirm.response !== 1) return { ok: false, error: '已取消', canceled: true }
  try {
    fs.unlinkSync(resolved)
    return { ok: true, value: path.basename(resolved) }
  } catch (err) {
    return { ok: false, error: `删除失败：${(err as Error).message}`, canceled: false }
  }
}

/** 文件名安全化：去掉 Windows 非法字符 */
function safeName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80)
}

/** 导出目录内生成不重名路径：同名报告追加 (2)、(3)…，避免全量导出静默覆盖 */
function uniqueMarkdownPath(dir: string, base: string): string {
  let file = path.join(dir, `${base}.md`)
  for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${base} (${i}).md`)
  return file
}

/** 导出 Markdown 的元数据头（与导入解析保持同一格式） */
function markdownMeta(type: ReportType, r: Record<string, unknown>): string[] {
  const meta: string[] = [`> ${REPORT_TYPE_LABEL[type] ?? type} · ${String(r.period_start)}${r.period_start !== r.period_end ? ` 至 ${String(r.period_end)}` : ''}`]
  if (r.ai_assisted === 1) meta.push('> ✨ 初稿由 AI 辅助生成，本人确认')
  if (type === 'daily') {
    meta.push(`> 日期类型：${DAY_TYPE_LABEL[r.day_type as DayType] ?? String(r.day_type)}`)
    if ((r.work_hours as number) > 0) meta.push(`> 当日工作：${String(r.work_hours)} 小时`)
    // 即使为 0 也写出：回导时才能区分“明确无加班”和“未提供的旧格式”
    meta.push(`> 加班：${String(r.overtime_hours)} 小时`)
  }
  return meta
}

/** 两位补零（时间戳文件名用） */
const pad2 = (n: number): string => String(n).padStart(2, '0')

/**
 * 备份数据库：VACUUM INTO 生成一致性快照（无需先收紧 WAL）写到用户选择的位置。
 * 用户取消返回 canceled=true。
 */
export async function backupDatabase(db: DatabaseType, win: BrowserWindow | null): Promise<IpcResult<string>> {
  const defaultName = `moolog-backup-${toDateStr(new Date()).replace(/-/g, '')}.db`
  const { canceled, filePath } = await dialog.showSaveDialog(win!, {
    title: '备份 MooLog 数据',
    defaultPath: defaultName,
    filters: [{ name: 'SQLite 数据库', extensions: ['db'] }]
  })
  if (canceled || !filePath) return { ok: false, error: '已取消', canceled: true }
  const tempPath = `${filePath}.tmp-${process.pid}-${Date.now()}`
  try {
    // 先写同目录临时快照，成功后再原子替换；失败时旧备份保持可用
    vacuumInto(db, tempPath)
    fs.renameSync(tempPath, filePath)
    return { ok: true, value: filePath }
  } catch (err) {
    return { ok: false, error: `备份失败：${(err as Error).message}`, canceled: false }
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.rmSync(tempPath)
    } catch {
      /* 清理临时文件失败不覆盖主错误 */
    }
  }
}

/**
 * 全量导出 Markdown：选择一个目录，按报表类型建子目录，每篇报表一个 .md 文件。
 * 用户取消返回 canceled=true。
 */
export async function exportAllMarkdown(db: DatabaseType, win: BrowserWindow | null): Promise<IpcResult<string>> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: '选择导出目录',
    properties: ['openDirectory', 'createDirectory']
  })
  if (canceled || !filePaths[0]) return { ok: false, error: '已取消', canceled: true }
  const root = filePaths[0]
  const rows = db
    .prepare('SELECT * FROM report ORDER BY type ASC, period_start ASC')
    .all() as Array<Record<string, unknown>>
  let count = 0
  for (const r of rows) {
    const type = r.type as ReportType
    const dir = path.join(root, REPORT_TYPE_LABEL[type] ?? type)
    fs.mkdirSync(dir, { recursive: true })
    const meta = markdownMeta(type, r)
    const file = uniqueMarkdownPath(dir, safeName(String(r.period_start) + ' ' + String(r.title)))
    fs.writeFileSync(file, `# ${r.title}\n\n${meta.join('\n')}\n\n${r.content}\n`)
    count++
  }
  return { ok: true, value: `已导出 ${count} 个文件至 ${root}` }
}

/** 读取自动备份运行状态（设置页展示用） */
export function getBackupStatus(db: DatabaseType): BackupStatus {
  return getSettings<BackupStatus>(db, 'backupStatus', { lastAt: '', lastError: '' })
}

/**
 * 单篇导出 Markdown：弹保存框，写一个带元数据头的 .md 文件（与全量导出同格式，可被导入识别）。
 */
export async function exportReportMarkdown(db: DatabaseType, win: BrowserWindow | null, reportId: number): Promise<IpcResult<string>> {
  const r = db.prepare('SELECT * FROM report WHERE id = ?').get(reportId) as Record<string, unknown> | undefined
  if (!r) return { ok: false, error: '报表不存在', canceled: false }
  const { canceled, filePath } = await dialog.showSaveDialog(win!, {
    title: '导出 Markdown',
    defaultPath: `${safeName(String(r.title))}.md`,
    filters: [{ name: 'Markdown 文件', extensions: ['md'] }]
  })
  if (canceled || !filePath) return { ok: false, error: '已取消', canceled: true }
  const type = r.type as ReportType
  const meta = markdownMeta(type, r)
  fs.writeFileSync(filePath, `# ${r.title}\n\n${meta.join('\n')}\n\n${r.content}\n`)
  return { ok: true, value: filePath }
}

/**
 * 从 Markdown 文件导入日报（反向于全量导出）：识别 "# 标题"、"> 日期类型：… / 当日工作 / 加班"
 * 等元数据行，缺省日期取文件名或今天。同名日期（日报一天一篇）已存在时跳过并计数，不覆盖用户数据。
 */
export async function importDailyMarkdown(
  db: DatabaseType,
  win: BrowserWindow | null
): Promise<IpcResult<{ imported: number; skipped: number }>> {
  const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
    title: '选择要导入的 Markdown 日报文件（可多选）',
    filters: [{ name: 'Markdown 文件', extensions: ['md', 'markdown'] }],
    properties: ['openFile', 'multiSelections']
  })
  if (canceled || !filePaths.length) return { ok: false, error: '已取消', canceled: true }
  const calendar = effectiveCalendar(getSetting(db, 'holidayCalendar'))
  let imported = 0
  let skipped = 0
  for (const file of filePaths) {
    try {
      const raw = fs.readFileSync(file, 'utf8')
      const base = parseImportedMarkdown(raw, path.basename(file, path.extname(file)), toDateStr(new Date()))
      if (!base) {
        skipped++
        continue
      }
      const parsed = finalizeImportedDaily(base, calendar)
      const exists = db
        .prepare("SELECT 1 FROM report WHERE type='daily' AND period_start = ? LIMIT 1")
        .get(parsed.periodStart)
      if (exists) {
        skipped++ // 该日期已有日报：不覆盖，提示计数
        continue
      }
      const req: ReportSaveRequest = {
        type: 'daily',
        title: parsed.title,
        content: parsed.content,
        periodStart: parsed.periodStart,
        periodEnd: parsed.periodStart,
        dayType: parsed.dayType,
        workHours: parsed.workHours,
        overtimeHours: parsed.overtimeHours,
        aiAssisted: parsed.aiAssisted
      }
      if (validateReport(req)) {
        skipped++
        continue
      }
      saveReport(db, req)
      imported++
    } catch {
      skipped++
    }
  }
  return { ok: true, value: { imported, skipped } }
}
