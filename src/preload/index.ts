/**
 * preload 桥接：以 contextBridge 暴露类型化的 window.moolog API。
 * 渲染进程只能通过此白名单访问主进程能力（contextIsolation 开启、沙箱 preload）。
 * 实现以 shared/api.ts 的 MoologApi 契约为准（satisfies 编译期校验，防两边漂移）。
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { MoologApi } from '@shared/api'
import type { SettingsKey, SettingsMap } from '@shared/settings'
import type {
  AiGenerateRequest,
  AiStreamEvent,
  BackupFileInfo,
  BackupStatus,
  CompatSettings,
  DailyBatchImportItem,
  DailyBatchImportResult,
  DailyBatchParseResult,
  ExistingDailyInfo,
  IpcResult,
  MonthlyOvertime,
  NavigateEvent,
  OvertimeInsights,
  OvertimeSummary,
  Report,
  ReportListQuery,
  ReportOverlapQuery,
  ReportSaveRequest,
  AiSettings
} from '@shared/types'

const api = {
  /** 报表 CRUD（出入参见 shared/types.ts 实体定义） */
  report: {
    list: (q: ReportListQuery) => ipcRenderer.invoke('report:list', q) as Promise<{ total: number; items: Report[] }>,
    get: (id: number) => ipcRenderer.invoke('report:get', id) as Promise<Report | null>,
    save: (req: ReportSaveRequest) => ipcRenderer.invoke('report:save', req) as Promise<IpcResult<Report>>,
    remove: (id: number) => ipcRenderer.invoke('report:delete', id) as Promise<boolean>,
    /** 月度加班统计（统计概览条） */
    overtimeStats: (yearMonth: string) =>
      ipcRenderer.invoke('report:overtime-stats', yearMonth) as Promise<{ count: number; total: number; workday: number; weekendHoliday: number }>,
    /** 按节假日日历批量修正已有日报的日期类型（可选重算加班）；dryRun 只统计；返回修正篇数 */
    recomputeDayTypes: (holidays: string, workdays: string, opts: { dryRun?: boolean; recomputeOvertime?: boolean }) =>
      ipcRenderer.invoke('report:recomputeDayTypes', holidays, workdays, opts) as Promise<number>,
    /** 同周期已有总结类报告 */
    overlap: (q: ReportOverlapQuery) => ipcRenderer.invoke('report:overlap', q) as Promise<Report[]>,
    /** 导入 Markdown 文件批量生成日报 */
    importMarkdown: () =>
      ipcRenderer.invoke('report:importMarkdown') as Promise<IpcResult<{ imported: number; skipped: number }>>,
    /** AI 批量补录：查询已有日报的日期（冲突提示） */
    existingDailies: (dates: string[]) =>
      ipcRenderer.invoke('report:existingDailies', dates) as Promise<Record<string, ExistingDailyInfo>>,
    /** AI 批量补录：整批校验 + 单事务写入 */
    importBatch: (items: DailyBatchImportItem[]) =>
      ipcRenderer.invoke('report:importBatch', items) as Promise<IpcResult<DailyBatchImportResult>>,
    /** 老库遗留的同日重复日报分组 */
    duplicateDailies: () => ipcRenderer.invoke('report:duplicateDailies') as Promise<Array<{ date: string; count: number }>>,
    /** 清理某天多余的重复日报 */
    dedupeDaily: (date: string) => ipcRenderer.invoke('report:dedupeDaily', date) as Promise<number>,
    /** 全局搜索（Ctrl+K） */
    search: (keyword: string) => ipcRenderer.invoke('report:search', keyword) as Promise<Report[]>
  },
  /** 设置读写（按 key 泛型取值，主进程自动补默认值） */
  settings: {
    get: <K extends SettingsKey>(key: K) => ipcRenderer.invoke('settings:get', key) as Promise<SettingsMap[K]>,
    save: <K extends SettingsKey>(key: K, value: SettingsMap[K]) =>
      ipcRenderer.invoke('settings:save', key, value) as Promise<void>,
    /** 测试 AI 连接（用表单当前值，不落库） */
    testAi: (v: AiSettings) => ipcRenderer.invoke('settings:testAi', v) as Promise<{ ok: boolean; message: string }>
  },
  /** 应用级信息 */
  app: {
    /** 数据目录（SQLite 所在） */
    dataPath: () => ipcRenderer.invoke('app:dataPath') as Promise<string>,
    /** 启动兼容开关（需重启生效） */
    compat: () => ipcRenderer.invoke('app:compat') as Promise<CompatSettings>,
    setCompat: (v: CompatSettings) => ipcRenderer.invoke('app:setCompat', v) as Promise<void>,
    copyText: (text: string) => ipcRenderer.invoke('app:copyText', text) as Promise<void>,
    /** 打开数据目录 / 备份目录 */
    openDir: (target: 'data' | 'backups') => ipcRenderer.invoke('app:openDir', target) as Promise<void>,
    /** 主进程 → 渲染层导航事件（托盘 / 通知 / 全局速记快捷键） */
    onNavigate: (listener: (event: NavigateEvent) => void) => {
      const handler = (_e: IpcRendererEvent, event: NavigateEvent) => listener(event)
      ipcRenderer.on('moolog:navigate', handler)
      return () => ipcRenderer.removeListener('moolog:navigate', handler)
    },
    /** 检查 GitHub Release 新版本 */
    checkUpdate: () => ipcRenderer.invoke('app:checkUpdate') as Promise<{ ok: boolean; message: string }>,
    /** 重启应用（让系统级开关生效） */
    relaunch: () => ipcRenderer.invoke('app:relaunch') as Promise<void>
  },
  /** 加班统计 */
  stats: {
    /** 加班汇总（from/to 可省略表示全部，含边界） */
    summary: (from?: string, to?: string) => ipcRenderer.invoke('stats:summary', from, to) as Promise<OvertimeSummary>,
    byMonth: (from?: string, to?: string) => ipcRenderer.invoke('stats:byMonth', from, to) as Promise<MonthlyOvertime[]>,
    insights: (from?: string, to?: string) => ipcRenderer.invoke('stats:insights', from, to) as Promise<OvertimeInsights>
  },
  /** 数据与备份 */
  data: {
    backup: () => ipcRenderer.invoke('data:backup') as Promise<IpcResult<string>>,
    exportMd: () => ipcRenderer.invoke('data:exportMd') as Promise<IpcResult<string>>,
    /** 弹原生目录选择框选自动备份目录（默认打开当前配置目录）；取消返回空串 */
    pickBackupDir: () => ipcRenderer.invoke('data:pickBackupDir') as Promise<string>,
    /** 从备份文件还原：覆盖当前数据并自动重启 */
    restoreBackup: () => ipcRenderer.invoke('data:restoreBackup') as Promise<IpcResult<string>>,
    /** 从备份目录中的指定文件还原 */
    restoreBackupFile: (file: string) => ipcRenderer.invoke('data:restoreBackupFile', file) as Promise<IpcResult<string>>,
    /** 列出备份目录中的 .db 文件 */
    listBackups: () => ipcRenderer.invoke('data:listBackups') as Promise<BackupFileInfo[]>,
    /** 删除指定备份文件 */
    deleteBackupFile: (file: string) => ipcRenderer.invoke('data:deleteBackupFile', file) as Promise<IpcResult<string>>,
    /** 自动备份最近一次运行状态（设置页展示） */
    backupStatus: () => ipcRenderer.invoke('data:backupStatus') as Promise<BackupStatus>
  },
  /** AI 生成：返回 requestId，增量文本经 onStream 订阅 */
  ai: {
    generate: (req: AiGenerateRequest, requestId: string) =>
      ipcRenderer.invoke('ai:generate', req, requestId) as Promise<string>,
    cancel: (requestId: string) => ipcRenderer.invoke('ai:cancel', requestId) as Promise<void>,
    onStream: (listener: (event: AiStreamEvent) => void) => {
      const handler = (_e: IpcRendererEvent, event: AiStreamEvent) => listener(event)
      ipcRenderer.on('moolog:ai-stream', handler)
      return () => ipcRenderer.removeListener('moolog:ai-stream', handler)
    },
    /** 素材预算预览 */
    previewMaterial: (fromDate: string, toDate: string) =>
      ipcRenderer.invoke('ai:previewMaterial', fromDate, toDate) as Promise<{ total: number; kept: number; omitted: number; truncated: boolean }>,
    /** AI 批量补录：识别多天原文为日报草稿（不落库） */
    parseDailyBatch: (requestId: string, text: string) =>
      ipcRenderer.invoke('ai:parseDailyBatch', requestId, text) as Promise<IpcResult<DailyBatchParseResult>>
  },
  /** 导出 Word：弹系统保存框后生成 .docx */
  exportWord: (reportId: number) => ipcRenderer.invoke('export:word', reportId) as Promise<IpcResult<string>>,
  /** 单篇导出 Markdown */
  exportMarkdown: (reportId: number) => ipcRenderer.invoke('export:markdown', reportId) as Promise<IpcResult<string>>
} satisfies MoologApi

contextBridge.exposeInMainWorld('moolog', api)
