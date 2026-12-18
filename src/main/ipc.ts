/**
 * IPC 注册：渲染进程经 preload 桥接调用，全部走 invoke/handle 模式；
 * AI 流式事件例外，经 moolog:ai-stream 频道推送。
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
import { getSettings, setSettings } from './db/settings'
import { cancelGenerate, generateReport, testConnection } from './services/ai'
import { buildReportDocx } from './services/export-word'
import { backupDatabase, DEFAULT_BACKUP, exportAllMarkdown, restoreFromBackup } from './services/data'
import { DEFAULT_REMINDER } from './services/reminder'
import { DEFAULT_STATS } from '@shared/overtime'
import type {
  AiGenerateRequest,
  AiSettings,
  AppearanceSettings,
  BackupSettings,
  DailyTemplateSettings,
  PromptSettings,
  ReminderSettings,
  Report,
  ReportListQuery,
  ReportSaveRequest,
  StatsSettings
} from '@shared/types'

/** 默认设置值（首次使用时） */
const DEFAULT_APPEARANCE: AppearanceSettings = { theme: 'green', layout: 'sidebar', listStyle: 'table' }
const DEFAULT_PROMPT: PromptSettings = { extra: '语言简洁务实，多用动词开头；量化成果优先；不夸大、不虚构未做的事。' }
const DEFAULT_TEMPLATE: DailyTemplateSettings = { content: '' }

/** 读取 AI 设置：旧结构（无 protocol 字段）补默认协议 openai，其余原样返回 */
function normalizeAi(db: DatabaseType): AiSettings {
  const raw = getSettings<Partial<AiSettings>>(db, 'ai', {})
  return {
    protocol: raw.protocol ?? 'openai',
    baseUrl: raw.baseUrl ?? '',
    apiKey: raw.apiKey ?? '',
    model: raw.model ?? ''
  }
}

/** 注册全部 IPC handler（应用启动时调用一次） */
export function registerIpc(db: DatabaseType): void {
  /* ---- 报表 CRUD ---- */
  ipcMain.handle('report:list', (_e, q: ReportListQuery) => listReports(db, q))
  ipcMain.handle('report:get', (_e, id: number) => getReport(db, id))
  ipcMain.handle('report:save', (_e, req: ReportSaveRequest) => saveReport(db, req))
  ipcMain.handle('report:delete', (_e, id: number) => deleteReport(db, id))
  ipcMain.handle('report:overtime-stats', (_e, yearMonth: string) => monthlyOvertimeStats(db, yearMonth))

  /* ---- 设置 ---- */
  ipcMain.handle('settings:getAi', () => normalizeAi(db))
  ipcMain.handle('settings:saveAi', (_e, v: AiSettings) => setSettings(db, 'ai', v))
  ipcMain.handle('settings:getAppearance', () => getSettings(db, 'appearance', DEFAULT_APPEARANCE))
  ipcMain.handle('settings:saveAppearance', (_e, v: AppearanceSettings) => setSettings(db, 'appearance', v))
  ipcMain.handle('settings:getPrompt', () => getSettings(db, 'prompt', DEFAULT_PROMPT))
  ipcMain.handle('settings:savePrompt', (_e, v: PromptSettings) => setSettings(db, 'prompt', v))
  ipcMain.handle('settings:getStats', () => getSettings(db, 'stats', DEFAULT_STATS))
  ipcMain.handle('settings:saveStats', (_e, v: StatsSettings) => setSettings(db, 'stats', v))
  ipcMain.handle('settings:getReminder', () => getSettings(db, 'reminder', DEFAULT_REMINDER))
  ipcMain.handle('settings:saveReminder', (_e, v: ReminderSettings) => setSettings(db, 'reminder', v))
  ipcMain.handle('settings:getDailyTemplate', () => getSettings(db, 'dailyTemplate', DEFAULT_TEMPLATE))
  ipcMain.handle('settings:saveDailyTemplate', (_e, v: DailyTemplateSettings) => setSettings(db, 'dailyTemplate', v))
  // 读取备份设置：旧结构缺 dir/time 字段时由默认值补齐（展开覆盖，不回写库）
  ipcMain.handle('settings:getBackup', (): BackupSettings => ({ ...DEFAULT_BACKUP, ...getSettings<Partial<BackupSettings>>(db, 'backup', {}) }))
  ipcMain.handle('settings:saveBackup', (_e, v: BackupSettings) => setSettings(db, 'backup', v))
  ipcMain.handle('settings:testAi', (_e, v: AiSettings) => testConnection(v))
  // 与数据库实际位置保持一致（app.getPath('userData')）
  ipcMain.handle('app:dataPath', () => app.getPath('userData'))

  /* ---- AI 流式生成 ---- */
  ipcMain.handle('ai:generate', (event, req: AiGenerateRequest) => {
    const requestId = randomUUID()
    const ai = normalizeAi(db)
    const prompt = getSettings(db, 'prompt', DEFAULT_PROMPT)
    const win = BrowserWindow.fromWebContents(event.sender)
    // 异步执行，增量通过 moolog:ai-stream 推送回发起窗口
    void generateReport(db, req, ai, prompt, requestId, (ev) => {
      if (win && !win.isDestroyed()) win.webContents.send('moolog:ai-stream', { requestId, ...ev })
    })
    return requestId
  })
  ipcMain.handle('ai:cancel', (_e, requestId: string) => cancelGenerate(requestId))

  /* ---- 统计面板 ---- */
  // from/to 为 YYYY-MM-DD（含边界），可省略表示全部
  ipcMain.handle('stats:summary', (_e, from?: string, to?: string) => overtimeSummary(db, from, to))
  ipcMain.handle('stats:byMonth', (_e, from?: string, to?: string) => overtimeByMonth(db, from, to))

  /* ---- 数据与备份 ---- */
  ipcMain.handle('data:backup', () => backupDatabase(db))
  ipcMain.handle('data:exportMd', () => exportAllMarkdown(db))
  // 自动备份：弹原生目录选择框（渲染层无法弹系统对话框），返回所选目录或空串表示取消
  ipcMain.handle('data:pickBackupDir', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePaths } = await dialog.showOpenDialog(win!, {
      title: '选择自动备份目录',
      defaultPath: getSettings<Partial<BackupSettings>>(db, 'backup', {}).dir || undefined,
      properties: ['openDirectory', 'createDirectory']
    })
    return canceled || !filePaths[0] ? '' : filePaths[0]
  })
  ipcMain.handle('data:restoreBackup', () => restoreFromBackup(db))

  /* ---- Word 导出 ---- */
  ipcMain.handle('export:word', async (event, reportId: number) => {
    const report: Report | null = getReport(db, reportId)
    if (!report) return { ok: false, message: '报表不存在' }
    const win = BrowserWindow.fromWebContents(event.sender)
    const { canceled, filePath } = await dialog.showSaveDialog(win!, {
      title: '导出 Word',
      defaultPath: `${report.title}.docx`,
      filters: [{ name: 'Word 文档', extensions: ['docx'] }]
    })
    if (canceled || !filePath) return { ok: false, message: '已取消' }
    const buf = await buildReportDocx(report)
    fs.writeFileSync(filePath, buf)
    return { ok: true, message: filePath }
  })
}
