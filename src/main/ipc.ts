/**
 * IPC 注册：渲染进程经 preload 桥接调用，全部走 invoke/handle 模式；
 * AI 流式事件例外，经 moolog:ai-stream 频道推送。
 * 带对话框 / IO 的通道统一返回 IpcResult（canceled 区分用户取消与真失败）。
 */
import { BrowserWindow, app, clipboard, dialog, ipcMain, net, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DatabaseType } from './db/types'
import {
  dedupeDailyReports,
  duplicateDailyGroups,
  findExistingDailies,
  findOverlappingReports,
  recomputeDayTypes,
  searchReports,
  getReport,
  listReports,
  saveReport,
  deleteReport,
  monthlyOvertimeStats,
  overtimeByMonth,
  overtimeInsights,
  overtimeSummary
} from './db/report'
import { getSetting, setSetting } from './db/settings'
import { readAiSettings, writeAiSettings } from './services/ai-secret'
import { cancelGenerate, generateReport, parseDailyBatchReports, previewMaterial, testConnection } from './services/ai'
import { importDailyBatchChecked } from './services/daily-batch-import'
import { validateReport } from './services/report-validation'
import { isValidDateStr } from '@shared/holiday'
import { buildReportDocx } from './services/export-word'
import {
  backupDatabase,
  backupDirOf,
  deleteBackupFile,
  exportAllMarkdown,
  exportReportMarkdown,
  getBackupStatus,
  importDailyMarkdown,
  listBackupFiles,
  restoreBackupFile,
  restoreFromBackup
} from './services/data'
import { readCompat, writeCompat } from './services/compat'
import { relaunchArgs } from './services/relaunch'
import { applySystemSettings, refreshTrayMenu } from './services/tray'
import { DAILY_BATCH_MAX_INPUT } from '@shared/daily-batch'
import { REPORT_TYPE_LABEL } from '@shared/labels'
import { effectiveCalendar, parseDateSet } from '@shared/holiday'
import { DEFAULT_SETTINGS, type SettingsKey, type SettingsMap } from '@shared/settings'
import type {
  AiGenerateRequest,
  AiSettings,
  BackupStatus,
  CompatSettings,
  DailyBatchParseResult,
  IpcResult,
  Report,
  ReportListQuery,
  ReportOverlapQuery,
  ReportSaveRequest
} from '@shared/types'

/** 报表 id 合法性（IPC 边界不信渲染层） */
function requireId(id: unknown): number {
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) throw new Error(`非法的报表 id：${String(id)}`)
  return id
}

/** 设置键白名单（只允许读写已登记的键） */
function assertSettingsKey(key: unknown): asserts key is SettingsKey {
  if (typeof key !== 'string' || !Object.hasOwn(DEFAULT_SETTINGS, key)) throw new Error(`未知的设置项：${String(key)}`)
}

/** HH:mm 校验正则（下班提醒时间 / 备份时间共用） */
const HHMM_RE = /^(?:[01]?\d|2[0-3]):[0-5]\d$/

/** 候选值白名单校验：返回错误文案或 null（通过） */
function oneOf(v: unknown, allowed: readonly string[], name: string): string | null {
  return allowed.includes(v as string) ? null : `「${name}」的取值不合法`
}

/**
 * 设置值运行时校验（settings:save 的 IPC 边界，与报表保存同口径——渲染层控件不可信：
 * 脏的备份时间 / 保留份数会让后台调度器每 30 秒抛一次错）。返回错误文案，null 表示通过。
 */
function validateSetting(key: SettingsKey, v: unknown): string | null {
  const o = (v ?? {}) as Record<string, unknown>
  const str = (name: string, max = 2000): string | null =>
    typeof o[name] === 'string' && (o[name] as string).length <= max ? null : `「${name}」应为不超过 ${max} 字的文本`
  const num = (name: string, min: number, max: number): string | null => {
    const n = o[name] as unknown
    return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? null : `「${name}」需为 ${min}~${max} 之间的数字`
  }
  const int = (name: string, min: number, max: number): string | null => {
    const n = o[name] as unknown
    return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max ? null : `「${name}」需为 ${min}~${max} 之间的整数`
  }
  const bool = (name: string): string | null => (typeof o[name] === 'boolean' ? null : `「${name}」应为开关值`)
  const time = (name: string, allowEmpty: boolean): string | null => {
    const t = o[name] as unknown
    if (t === '' && allowEmpty) return null
    return typeof t === 'string' && HHMM_RE.test(t) ? null : `「${name}」应为 HH:mm 格式（24 小时制）`
  }
  switch (key) {
    case 'ai':
      return oneOf(o.protocol, ['openai', 'anthropic', 'gemini'], '接口协议') ?? str('baseUrl') ?? str('apiKey') ?? str('model')
    case 'appearance':
      return (
        oneOf(o.theme, ['light', 'dark', 'cream', 'green'], '主题') ??
        oneOf(o.layout, ['sidebar', 'topnav'], '界面布局') ??
        oneOf(o.listStyle, ['table', 'timeline', 'split', 'calendar'], '列表风格')
      )
    case 'prompt':
      return str('extra', 4000)
    case 'stats': {
      const m = (o.multiplier ?? {}) as Record<string, unknown>
      const rate = (k: string): string | null => {
        const n = m[k] as unknown
        return typeof n === 'number' && Number.isFinite(n) && n >= 0.1 && n <= 10 ? null : `「multiplier.${k}」倍率需为 0.1~10 之间的数字`
      }
      return num('monthlySalary', 0, 10_000_000) ?? rate('workday') ?? rate('weekend') ?? rate('holiday')
    }
    case 'reminder':
      return bool('enabled') ?? time('offWorkTime', false) ?? (o.onlyWorkdays === undefined ? null : bool('onlyWorkdays'))
    case 'dailyTemplate':
      return str('content', 20_000)
    case 'backup':
      return bool('enabled') ?? int('keepCount', 1, 365) ?? str('dir', 500) ?? time('time', true)
    case 'holidayCalendar':
      return (
        oneOf(o.mode, ['builtin', 'custom'], '日历模式') ??
        str('holidays', 100_000) ??
        str('workdays', 100_000)
      )
    case 'system':
      return bool('autoStart') ?? bool('closeToTray') ?? bool('globalShortcut')
  }
}

/** 注册全部 IPC handler（应用启动时调用一次） */
export function registerIpc(db: DatabaseType): void {
  /* ---- 报表 CRUD ---- */
  ipcMain.handle('report:list', (_e, q: ReportListQuery) => listReports(db, q))
  ipcMain.handle('report:get', (_e, id: number) => getReport(db, requireId(id)))
  // 保存：先校验入参；日报同日唯一约束冲突转成可读文案
  ipcMain.handle('report:save', (_e, req: ReportSaveRequest): IpcResult<Report> => {
    const invalid = validateReport(req)
    if (invalid) return { ok: false, error: invalid, canceled: false }
    try {
      return { ok: true, value: saveReport(db, req) }
    } catch (err) {
      if ((err as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return { ok: false, error: '该日期已存在一篇日报，请直接编辑那一篇（或删除后再新建）', canceled: false }
      }
      throw err // 其余异常照旧抛给 invoke，由渲染层兜底提示
    }
  })
  ipcMain.handle('report:delete', (_e, id: number) => deleteReport(db, requireId(id)))
  ipcMain.handle('report:overtime-stats', (_e, yearMonth: string) => monthlyOvertimeStats(db, yearMonth))
  // 按节假日日历批量修正已有日报（设置页用）：主进程单事务完成；dryRun 只统计不落库
  ipcMain.handle('report:recomputeDayTypes', (_e, holidays: unknown, workdays: unknown, opts: unknown) => {
    if (typeof holidays !== 'string' || typeof workdays !== 'string') throw new Error('日历参数不合法')
    const o = (opts ?? {}) as { dryRun?: unknown; recomputeOvertime?: unknown }
    return recomputeDayTypes(
      db,
      { holidays: parseDateSet(holidays), workdays: parseDateSet(workdays) },
      { dryRun: o.dryRun === true, recomputeOvertime: o.recomputeOvertime === true }
    )
  })
  ipcMain.handle('report:overlap', (_e, q: ReportOverlapQuery) => findOverlappingReports(db, q))
  ipcMain.handle('report:search', (_e, keyword: string) => searchReports(db, typeof keyword === 'string' ? keyword : ''))
  ipcMain.handle('report:importMarkdown', (event) => importDailyMarkdown(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('report:existingDailies', (_e, dates: unknown) => {
    if (!Array.isArray(dates)) return {}
    const valid = dates
      .filter((d): d is string => typeof d === 'string' && isValidDateStr(d))
      .slice(0, 400)
    return findExistingDailies(db, valid)
  })
  // AI 批量补录：整批校验 + 单事务写入（已有日期按每篇的 conflictMode 跳过或覆盖）
  ipcMain.handle('report:importBatch', (_e, items: unknown) => importDailyBatchChecked(db, items))
  ipcMain.handle('report:duplicateDailies', () => duplicateDailyGroups(db))
  ipcMain.handle('report:dedupeDaily', (_e, date: string) => {
    if (!isValidDateStr(date)) throw new Error('日期不合法')
    const removed = dedupeDailyReports(db, date)
    // 清理后若已无重复，补建唯一索引（老库迁移当初因重复跳过了建索引）
    if (!duplicateDailyGroups(db).length) {
      try {
        db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_report_daily_date ON report(period_start) WHERE type = 'daily'`)
      } catch {
        /* 仍存在无法处理的重复时下一次再试 */
      }
    }
    return removed
  })

  /* ---- 设置：按 key 读写（默认值由 shared/settings 统一补齐；AI 密钥加解密单独处理） ---- */
  ipcMain.handle('settings:get', (_e, key: SettingsKey): SettingsMap[SettingsKey] => {
    assertSettingsKey(key)
    return key === 'ai' ? readAiSettings(db) : getSetting(db, key)
  })
  ipcMain.handle('settings:save', (_e, key: SettingsKey, v: unknown): void => {
    assertSettingsKey(key)
    const invalid = validateSetting(key, v)
    if (invalid) throw new Error(invalid)
    if (key === 'ai') writeAiSettings(db, v as AiSettings)
    else setSetting(db, key, v as SettingsMap[typeof key])
    // 系统开关（开机自启 / 托盘 / 快捷键）落库后立即生效
    if (key === 'system') {
      applySystemSettings(db)
      refreshTrayMenu()
    }
  })
  ipcMain.handle('settings:testAi', (_e, v: AiSettings) => testConnection(v))

  /* ---- 应用信息 ---- */
  ipcMain.handle('app:dataPath', () => app.getPath('userData'))
  ipcMain.handle('app:compat', (): CompatSettings => readCompat())
  ipcMain.handle('app:setCompat', (_e, v: CompatSettings) => writeCompat(v))
  ipcMain.handle('app:copyText', (_e, text: unknown) => {
    if (typeof text !== 'string') throw new Error('复制内容不合法')
    clipboard.writeText(text)
  })
  ipcMain.handle('app:openDir', async (_e, target: 'data' | 'backups') => {
    const base = path.resolve(app.getPath('userData'))
    // 备份目录跟随用户在设置里选择的路径，否则用户看到的路径与实际打开的不一致
    const dir = target === 'backups' ? path.resolve(backupDirOf(getSetting(db, 'backup'))) : base
    fs.mkdirSync(dir, { recursive: true })
    await shell.openPath(dir)
  })
  ipcMain.handle('app:checkUpdate', () => checkLatestRelease())
  ipcMain.handle('app:relaunch', () => {
    app.relaunch({ args: relaunchArgs() })
    app.exit(0)
  })

  /* ---- AI 流式生成 ---- */
  // AI 批量补录识别：流式读取模型输出→严格校验→本地补日历/加班口径；可用 ai:cancel 中止
  ipcMain.handle('ai:parseDailyBatch', async (_e, requestId: unknown, text: unknown): Promise<IpcResult<DailyBatchParseResult>> => {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,80}$/.test(requestId)) {
      return { ok: false, error: '识别请求标识不合法', canceled: false }
    }
    if (typeof text !== 'string' || !text.trim()) {
      return { ok: false, error: '请先粘贴要识别的日报内容', canceled: false }
    }
    if (text.length > DAILY_BATCH_MAX_INPUT) {
      return { ok: false, error: `一次最多粘贴 ${DAILY_BATCH_MAX_INPUT} 字（当前 ${text.length} 字），请分成多批识别`, canceled: false }
    }
    const now = new Date()
    const p = (n: number): string => String(n).padStart(2, '0')
    const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
    const ai = readAiSettings(db)
    const calendar = effectiveCalendar(getSetting(db, 'holidayCalendar'))
    return parseDailyBatchReports(text, ai, calendar, requestId, today)
  })
  ipcMain.handle('ai:generate', (event, req: AiGenerateRequest, requestedId?: unknown) => {
    // 入参校验：非法请求直接让 invoke 报错（渲染层会提示），不进入流式流程
    const dateOk = (s: unknown) => typeof s === 'string' && isValidDateStr(s)
    if (!req || !REPORT_TYPE_LABEL[req.type] || !dateOk(req.fromDate) || !dateOk(req.toDate) || req.toDate < req.fromDate) {
      throw new Error('生成请求的报表类型或时间段不合法')
    }
    // 渲染层先订阅事件并携带 requestId，避免“错误事件先于 invoke 返回”被丢弃
    const requestId =
      typeof requestedId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(requestedId) ? requestedId : randomUUID()
    const ai = readAiSettings(db)
    const prompt = getSetting(db, 'prompt')
    const win = BrowserWindow.fromWebContents(event.sender)
    // 异步执行，增量通过 moolog:ai-stream 推送回发起窗口
    void generateReport(db, req, ai, prompt, requestId, (ev) => {
      if (win && !win.isDestroyed()) win.webContents.send('moolog:ai-stream', { requestId, ...ev })
    })
    return requestId
  })
  ipcMain.handle('ai:cancel', (_e, requestId: string) => cancelGenerate(requestId))
  ipcMain.handle('ai:previewMaterial', (_e, fromDate: string, toDate: string) => {
    if (typeof fromDate !== 'string' || typeof toDate !== 'string' || toDate < fromDate) return { total: 0, kept: 0, omitted: 0, truncated: false }
    return previewMaterial(db, fromDate, toDate)
  })

  /* ---- 检查更新：查询 GitHub Release（只读、不携带任何本机信息） ---- */
  async function checkLatestRelease(): Promise<{ ok: boolean; message: string }> {
    const cur = app.getVersion()
    try {
      const resp = await net.fetch('https://api.github.com/repos/742425545/moolog/releases/latest', {
        headers: { Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(10_000)
      })
      if (!resp.ok) return { ok: false, message: `检查失败：GitHub 返回 ${resp.status}` }
      const data = (await resp.json()) as { tag_name?: string; html_url?: string }
      const latest = (data.tag_name ?? '').replace(/^v/, '')
      if (!latest) return { ok: false, message: '检查失败：未解析到版本号' }
      const cmp = (a: string, b: string) => {
        const pa = a.split('.').map(Number)
        const pb = b.split('.').map(Number)
        for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0)
        return 0
      }
      if (cmp(latest, cur) > 0) {
        return { ok: true, message: `发现新版本 v${latest}（当前 v${cur}）${data.html_url ? `：${data.html_url}` : ''}` }
      }
      return { ok: true, message: `已是最新版本 v${cur}` }
    } catch (err) {
      return { ok: false, message: `检查更新失败：${(err as Error).name === 'TimeoutError' ? '连接超时' : (err as Error).message}` }
    }
  }

  /* ---- 加班统计 ---- */
  // from/to 为 YYYY-MM-DD（含边界），可省略表示全部
  ipcMain.handle('stats:summary', (_e, from?: string, to?: string) => overtimeSummary(db, from, to))
  ipcMain.handle('stats:byMonth', (_e, from?: string, to?: string) => overtimeByMonth(db, from, to))
  ipcMain.handle('stats:insights', (_e, from?: string, to?: string) => overtimeInsights(db, from, to))

  /* ---- 数据与备份 ---- */
  ipcMain.handle('data:backup', (event) => backupDatabase(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('data:exportMd', (event) => exportAllMarkdown(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('data:backupStatus', (): BackupStatus => getBackupStatus(db))
  ipcMain.handle('data:pickBackupDir', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
      title: '选择自动备份目录',
      defaultPath: getSetting(db, 'backup').dir || undefined,
      properties: ['openDirectory', 'createDirectory']
    })
    return canceled || !filePaths[0] ? '' : filePaths[0]
  })
  ipcMain.handle('data:restoreBackup', (event) => restoreFromBackup(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('data:restoreBackupFile', (event, file: string) => restoreBackupFile(db, BrowserWindow.fromWebContents(event.sender), file))
  ipcMain.handle('data:listBackups', () => listBackupFiles(db))
  ipcMain.handle('data:deleteBackupFile', (event, file: string) => deleteBackupFile(db, BrowserWindow.fromWebContents(event.sender), file))

  /* ---- 导出：Word / 单篇 Markdown ---- */
  ipcMain.handle('export:markdown', (event, reportId: number) => exportReportMarkdown(db, BrowserWindow.fromWebContents(event.sender), reportId))
  ipcMain.handle('export:word', async (event, reportId: number): Promise<IpcResult<string>> => {
    const report: Report | null = getReport(db, reportId)
    if (!report) return { ok: false, error: '报表不存在', canceled: false }
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePath } = await dialog.showSaveDialog(win!, {
      title: '导出 Word',
      defaultPath: `${report.title}.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }]
    })
    if (canceled || !filePath) return { ok: false, error: '已取消', canceled: true }
    const buf = await buildReportDocx(report)
    fs.writeFileSync(filePath, buf)
    return { ok: true, value: filePath }
  })
}
