/**
 * IPC 注册：渲染进程经 preload 桥接调用，全部走 invoke/handle 模式；
 * AI 流式事件例外，经 moolog:ai-stream 频道推送。
 * 带对话框 / IO 的通道统一返回 IpcResult（canceled 区分用户取消与真失败）。
 */
import { BrowserWindow, app, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { DatabaseType } from './db/types'
import {
  getReport,
  listReports,
  saveReport,
  deleteReport,
  monthlyOvertimeStats,
  overtimeByMonth,
  overtimeSummary
} from './db/report'
import { getSetting, setSetting } from './db/settings'
import { readAiSettings, writeAiSettings } from './services/ai-secret'
import { cancelGenerate, generateReport, testConnection } from './services/ai'
import { buildReportDocx } from './services/export-word'
import { backupDatabase, exportAllMarkdown, getBackupStatus, restoreFromBackup } from './services/data'
import { readCompat, writeCompat } from './services/compat'
import { DAY_TYPE_LABEL, REPORT_TYPE_LABEL } from '@shared/labels'
import { DEFAULT_SETTINGS, type SettingsKey, type SettingsMap } from '@shared/settings'
import type {
  AiGenerateRequest,
  AiSettings,
  BackupStatus,
  CompatSettings,
  IpcResult,
  Report,
  ReportListQuery,
  ReportSaveRequest
} from '@shared/types'

/**
 * 报表保存入参校验（数据完整性不以渲染层控件为准）：
 * 返回错误文案，null 表示通过。
 */
function validateReport(req: ReportSaveRequest): string | null {
  if (!req.title?.trim()) return '标题不能为空'
  if (!REPORT_TYPE_LABEL[req.type]) return `未知的报表类型：${req.type}`
  if (!DAY_TYPE_LABEL[req.dayType]) return `未知的日期类型：${req.dayType}`
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.periodStart)) return '开始日期格式应为 YYYY-MM-DD'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(req.periodEnd)) return '结束日期格式应为 YYYY-MM-DD'
  if (req.periodEnd < req.periodStart) return '结束日期不能早于开始日期'
  if (!(req.workHours >= 0 && req.workHours <= 24)) return '当日工作时长需在 0~24 小时之间'
  if (!(req.overtimeHours >= 0 && req.overtimeHours <= 24)) return '加班时长需在 0~24 小时之间'
  return null
}

/** 报表 id 合法性（IPC 边界不信渲染层） */
function requireId(id: unknown): number {
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) throw new Error(`非法的报表 id：${String(id)}`)
  return id
}

/** 设置键白名单（只允许读写已登记的键） */
function assertSettingsKey(key: unknown): asserts key is SettingsKey {
  if (typeof key !== 'string' || !Object.hasOwn(DEFAULT_SETTINGS, key)) throw new Error(`未知的设置项：${String(key)}`)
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

  /* ---- 设置：按 key 读写（默认值由 shared/settings 统一补齐；AI 密钥加解密单独处理） ---- */
  ipcMain.handle('settings:get', (_e, key: SettingsKey): SettingsMap[SettingsKey] => {
    assertSettingsKey(key)
    return key === 'ai' ? readAiSettings(db) : getSetting(db, key)
  })
  ipcMain.handle('settings:save', (_e, key: SettingsKey, v: unknown): void => {
    assertSettingsKey(key)
    if (key === 'ai') writeAiSettings(db, v as AiSettings)
    else setSetting(db, key, v as SettingsMap[typeof key])
  })
  ipcMain.handle('settings:testAi', (_e, v: AiSettings) => testConnection(v))

  /* ---- 应用信息 ---- */
  ipcMain.handle('app:dataPath', () => app.getPath('userData'))
  ipcMain.handle('app:compat', (): CompatSettings => readCompat())
  ipcMain.handle('app:setCompat', (_e, v: CompatSettings) => writeCompat(v))

  /* ---- AI 流式生成 ---- */
  ipcMain.handle('ai:generate', (event, req: AiGenerateRequest) => {
    // 入参校验：非法请求直接让 invoke 报错（渲染层会提示），不进入流式流程
    const dateOk = (s: unknown) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
    if (!req || !REPORT_TYPE_LABEL[req.type] || !dateOk(req.fromDate) || !dateOk(req.toDate) || req.toDate < req.fromDate) {
      throw new Error('生成请求的报表类型或时间段不合法')
    }
    const requestId = randomUUID()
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

  /* ---- 加班统计 ---- */
  // from/to 为 YYYY-MM-DD（含边界），可省略表示全部
  ipcMain.handle('stats:summary', (_e, from?: string, to?: string) => overtimeSummary(db, from, to))
  ipcMain.handle('stats:byMonth', (_e, from?: string, to?: string) => overtimeByMonth(db, from, to))

  /* ---- 数据与备份 ---- */
  ipcMain.handle('data:backup', (event) => backupDatabase(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('data:exportMd', (event) => exportAllMarkdown(db, BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('data:backupStatus', (): BackupStatus => getBackupStatus(db))
  // 自动备份：弹原生目录选择框（渲染层无法弹系统对话框），返回所选目录或空串表示取消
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

  /* ---- Word 导出 ---- */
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
