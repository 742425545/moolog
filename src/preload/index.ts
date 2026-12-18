/**
 * preload 桥接：以 contextBridge 暴露类型化的 window.moolog API。
 * 渲染进程只能通过此白名单访问主进程能力（contextIsolation 开启）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  AiGenerateRequest,
  AiSettings,
  AppearanceSettings,
  AiStreamEvent,
  BackupSettings,
  DailyTemplateSettings,
  MonthlyOvertime,
  OvertimeSummary,
  PromptSettings,
  ReminderSettings,
  Report,
  ReportListQuery,
  ReportSaveRequest,
  StatsSettings
} from '@shared/types'

const api = {
  /** 报表 CRUD（入出参见 shared/types.ts 实体定义） */
  report: {
    list: (q: ReportListQuery) => ipcRenderer.invoke('report:list', q) as Promise<{ total: number; items: Report[] }>,
    get: (id: number) => ipcRenderer.invoke('report:get', id) as Promise<Report | null>,
    save: (req: ReportSaveRequest) => ipcRenderer.invoke('report:save', req) as Promise<Report>,
    remove: (id: number) => ipcRenderer.invoke('report:delete', id) as Promise<boolean>,
    /** 月度加班统计（统计概览条） */
    overtimeStats: (yearMonth: string) =>
      ipcRenderer.invoke('report:overtime-stats', yearMonth) as Promise<{ count: number; total: number; workday: number; weekendHoliday: number }>
  },
  /** 设置读写 */
  settings: {
    getAi: () => ipcRenderer.invoke('settings:getAi') as Promise<AiSettings>,
    saveAi: (v: AiSettings) => ipcRenderer.invoke('settings:saveAi', v) as Promise<void>,
    getAppearance: () => ipcRenderer.invoke('settings:getAppearance') as Promise<AppearanceSettings>,
    saveAppearance: (v: AppearanceSettings) => ipcRenderer.invoke('settings:saveAppearance', v) as Promise<void>,
    getPrompt: () => ipcRenderer.invoke('settings:getPrompt') as Promise<PromptSettings>,
    savePrompt: (v: PromptSettings) => ipcRenderer.invoke('settings:savePrompt', v) as Promise<void>,
    getStats: () => ipcRenderer.invoke('settings:getStats') as Promise<StatsSettings>,
    saveStats: (v: StatsSettings) => ipcRenderer.invoke('settings:saveStats', v) as Promise<void>,
    getReminder: () => ipcRenderer.invoke('settings:getReminder') as Promise<ReminderSettings>,
    saveReminder: (v: ReminderSettings) => ipcRenderer.invoke('settings:saveReminder', v) as Promise<void>,
    getDailyTemplate: () => ipcRenderer.invoke('settings:getDailyTemplate') as Promise<DailyTemplateSettings>,
    saveDailyTemplate: (v: DailyTemplateSettings) => ipcRenderer.invoke('settings:saveDailyTemplate', v) as Promise<void>,
    getBackup: () => ipcRenderer.invoke('settings:getBackup') as Promise<BackupSettings>,
    saveBackup: (v: BackupSettings) => ipcRenderer.invoke('settings:saveBackup', v) as Promise<void>,
    testAi: (v: AiSettings) => ipcRenderer.invoke('settings:testAi', v) as Promise<{ ok: boolean; message: string }>,
    dataPath: () => ipcRenderer.invoke('app:dataPath') as Promise<string>
  },
  /** 统计面板 */
  stats: {
    /** 加班汇总（from/to 可省略表示全部，含边界） */
    summary: (from?: string, to?: string) => ipcRenderer.invoke('stats:summary', from, to) as Promise<OvertimeSummary>,
    byMonth: (from?: string, to?: string) => ipcRenderer.invoke('stats:byMonth', from, to) as Promise<MonthlyOvertime[]>
  },
  /** 数据与备份 */
  data: {
    backup: () => ipcRenderer.invoke('data:backup') as Promise<{ ok: boolean; message: string }>,
    exportMd: () => ipcRenderer.invoke('data:exportMd') as Promise<{ ok: boolean; message: string }>,
    /** 弹原生目录选择框选自动备份目录（默认打开当前配置目录）；取消返回空串 */
    pickBackupDir: () => ipcRenderer.invoke('data:pickBackupDir') as Promise<string>,
    /** 从备份文件还原：覆盖当前数据并自动重启 */
    restoreBackup: () => ipcRenderer.invoke('data:restoreBackup') as Promise<{ ok: boolean; message: string }>
  },
  /** AI 生成：返回 requestId，增量文本经 onAiStream 订阅 */
  ai: {
    generate: (req: AiGenerateRequest) => ipcRenderer.invoke('ai:generate', req) as Promise<string>,
    cancel: (requestId: string) => ipcRenderer.invoke('ai:cancel', requestId) as Promise<void>,
    onStream: (listener: (event: AiStreamEvent) => void) => {
      const handler = (_e: IpcRendererEvent, event: AiStreamEvent) => listener(event)
      ipcRenderer.on('moolog:ai-stream', handler)
      return () => ipcRenderer.removeListener('moolog:ai-stream', handler)
    }
  },
  /** 导出 Word：弹系统保存框后生成 .docx */
  exportWord: (reportId: number) => ipcRenderer.invoke('export:word', reportId) as Promise<{ ok: boolean; message: string }>
}

contextBridge.exposeInMainWorld('moolog', api)
export type MoologApi = typeof api
