/**
 * IPC 注册：渲染进程经 preload 桥接调用，全部走 invoke/handle 模式；
 * AI 流式事件例外，经 moolog:ai-stream 频道推送。
 */
import { BrowserWindow, dialog, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DatabaseType } from './db/types'
import { getReport, listReports, saveReport, deleteReport, monthlyOvertimeStats } from './db/report'
import { getSettings, setSettings } from './db/settings'
import { cancelGenerate, generateReport, testConnection } from './services/ai'
import { buildReportDocx } from './services/export-word'
import type {
  AiGenerateRequest,
  AiSettings,
  AppearanceSettings,
  PromptSettings,
  Report,
  ReportListQuery,
  ReportSaveRequest
} from '@shared/types'

/** 默认设置值（首次使用时） */
const DEFAULT_AI: AiSettings = { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', apiKey: '', model: 'glm-4-flash' }
const DEFAULT_APPEARANCE: AppearanceSettings = { theme: 'green', layout: 'sidebar', listStyle: 'table' }
const DEFAULT_PROMPT: PromptSettings = { extra: '语言简洁务实，多用动词开头；量化成果优先；不夸大、不虚构未做的事。' }

/** 注册全部 IPC handler（应用启动时调用一次） */
export function registerIpc(db: DatabaseType): void {
  /* ---- 报表 CRUD ---- */
  ipcMain.handle('report:list', (_e, q: ReportListQuery) => listReports(db, q))
  ipcMain.handle('report:get', (_e, id: number) => getReport(db, id))
  ipcMain.handle('report:save', (_e, req: ReportSaveRequest) => saveReport(db, req))
  ipcMain.handle('report:delete', (_e, id: number) => deleteReport(db, id))
  ipcMain.handle('report:overtime-stats', (_e, yearMonth: string) => monthlyOvertimeStats(db, yearMonth))

  /* ---- 设置 ---- */
  ipcMain.handle('settings:getAi', () => getSettings(db, 'ai', DEFAULT_AI))
  ipcMain.handle('settings:saveAi', (_e, v: AiSettings) => setSettings(db, 'ai', v))
  ipcMain.handle('settings:getAppearance', () => getSettings(db, 'appearance', DEFAULT_APPEARANCE))
  ipcMain.handle('settings:saveAppearance', (_e, v: AppearanceSettings) => setSettings(db, 'appearance', v))
  ipcMain.handle('settings:getPrompt', () => getSettings(db, 'prompt', DEFAULT_PROMPT))
  ipcMain.handle('settings:savePrompt', (_e, v: PromptSettings) => setSettings(db, 'prompt', v))
  ipcMain.handle('settings:testAi', (_e, v: AiSettings) => testConnection(v))
  ipcMain.handle('app:dataPath', () => path.join(process.env.APPDATA ?? '', 'moolog'))

  /* ---- AI 流式生成 ---- */
  ipcMain.handle('ai:generate', (event, req: AiGenerateRequest) => {
    const requestId = randomUUID()
    const ai = getSettings(db, 'ai', DEFAULT_AI)
    const prompt = getSettings(db, 'prompt', DEFAULT_PROMPT)
    const win = BrowserWindow.fromWebContents(event.sender)
    // 异步执行，增量通过 moolog:ai-stream 推送回发起窗口
    void generateReport(db, req, ai, prompt, requestId, (ev) => {
      if (win && !win.isDestroyed()) win.webContents.send('moolog:ai-stream', { requestId, ...ev })
    })
    return requestId
  })
  ipcMain.handle('ai:cancel', (_e, requestId: string) => cancelGenerate(requestId))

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
