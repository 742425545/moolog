/**
 * window.moolog API 契约：preload 实现以此为准（satisfies 校验），
 * 渲染层经 env.d.ts 引用同一份类型——两边不会再各自漂移。
 * 本文件只含类型，主进程（tsconfig.node）与渲染层（tsconfig.web）均可 import。
 */
import type { SettingsKey, SettingsMap } from './settings'
import type {
  AiGenerateRequest,
  AiMaterialPreview,
  AiSettings,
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
  ReportSaveRequest
} from './types'

export interface MoologApi {
  /** 报表 CRUD（出入参见 shared/types.ts 实体定义） */
  report: {
    list(q: ReportListQuery): Promise<{ total: number; items: Report[] }>
    get(id: number): Promise<Report | null>
    /** 保存（含校验与同日唯一约束；失败时 ok=false，取消不可能出现） */
    save(req: ReportSaveRequest): Promise<IpcResult<Report>>
    remove(id: number): Promise<boolean>
    /** 月度加班统计（统计概览条） */
    overtimeStats(yearMonth: string): Promise<{ count: number; total: number; workday: number; weekendHoliday: number }>
    /** 按节假日日历批量修正已有日报的日期类型（可选重算加班）；dryRun 只统计；返回修正篇数 */
    recomputeDayTypes(holidays: string, workdays: string, opts: { dryRun?: boolean; recomputeOvertime?: boolean }): Promise<number>
    /** 同周期已有总结类报告（AI 采用时提示覆盖更新 / 另存为新篇） */
    overlap(q: ReportOverlapQuery): Promise<Report[]>
    /** 导入 Markdown 文件批量生成日报（追加 / 覆盖同名日期由用户确认） */
    importMarkdown(): Promise<IpcResult<{ imported: number; skipped: number }>>
    /** AI 批量补录：查询给定日期中已有日报的篇目（冲突提示用） */
    existingDailies(dates: string[]): Promise<Record<string, ExistingDailyInfo>>
    /** AI 批量补录：整批校验 + 单事务写入（已存在日期按每篇 conflictMode 跳过或覆盖） */
    importBatch(items: DailyBatchImportItem[]): Promise<IpcResult<DailyBatchImportResult>>
    /** 老库遗留的同日重复日报分组（修复入口用） */
    duplicateDailies(): Promise<Array<{ date: string; count: number }>>
    /** 清理某天多余的重复日报（保留最新更新的一篇），返回删除篇数 */
    dedupeDaily(date: string): Promise<number>
    /** 全局搜索（Ctrl+K）：跨类型按标题 / 正文匹配 */
    search(keyword: string): Promise<Report[]>
  }
  /** 设置读写（按 key 泛型取值，主进程自动补默认值） */
  settings: {
    get<K extends SettingsKey>(key: K): Promise<SettingsMap[K]>
    save<K extends SettingsKey>(key: K, value: SettingsMap[K]): Promise<void>
    /** 测试 AI 连接（用表单当前值，不落库） */
    testAi(v: AiSettings): Promise<{ ok: boolean; message: string }>
  }
  /** 应用级信息 */
  app: {
    /** 数据目录（SQLite 所在） */
    dataPath(): Promise<string>
    /** 启动兼容开关（界面白屏/花屏时开启软件渲染，需重启生效） */
    compat(): Promise<CompatSettings>
    setCompat(v: CompatSettings): Promise<void>
    /** 通过主进程写入系统剪贴板（不受渲染层剪贴板权限影响） */
    copyText(text: string): Promise<void>
    /** 在系统文件管理器中打开数据目录 / 备份目录（path 由主进程校验在数据目录内） */
    openDir(target: 'data' | 'backups'): Promise<void>
    /** 主进程 → 渲染层导航事件（托盘 / 通知 / 全局速记快捷键）；返回取消订阅 */
    onNavigate(listener: (event: NavigateEvent) => void): () => void
    /** 手动检查新版本（仅查询 GitHub Release，不上传任何数据） */
    checkUpdate(): Promise<{ ok: boolean; message: string }>
    /** 重启应用，让「开机自启 / 托盘」等系统级开关生效 */
    relaunch(): Promise<void>
  }
  /** 加班统计 */
  stats: {
    /** 加班汇总（from/to 可省略表示全部，含边界） */
    summary(from?: string, to?: string): Promise<OvertimeSummary>
    byMonth(from?: string, to?: string): Promise<MonthlyOvertime[]>
    /** 辅助洞察：日均 / 有加班天数 / 单月最高 / 连续记录 */
    insights(from?: string, to?: string): Promise<OvertimeInsights>
  }
  /** 数据与备份 */
  data: {
    backup(): Promise<IpcResult<string>>
    exportMd(): Promise<IpcResult<string>>
    /** 弹原生目录选择框选自动备份目录（默认打开当前配置目录）；取消返回空串 */
    pickBackupDir(): Promise<string>
    /** 从备份文件还原：覆盖当前数据并自动重启 */
    restoreBackup(): Promise<IpcResult<string>>
    /** 从备份目录中的指定文件还原（备份中心列表点击还原） */
    restoreBackupFile(file: string): Promise<IpcResult<string>>
    /** 列出备份目录中的 .db 文件（按修改时间倒序） */
    listBackups(): Promise<BackupFileInfo[]>
    /** 删除指定备份文件（带确认由主进程弹原生框） */
    deleteBackupFile(file: string): Promise<IpcResult<string>>
    /** 自动备份最近一次运行状态（设置页展示） */
    backupStatus(): Promise<BackupStatus>
  }
  /** AI 生成：返回 requestId，增量文本经 onStream 订阅 */
  ai: {
    generate(req: AiGenerateRequest, requestId: string): Promise<string>
    cancel(requestId: string): Promise<void>
    onStream(listener: (event: AiStreamEvent) => void): () => void
    /** 素材预算预览（真实会发给模型的篇数 / 截断情况） */
    previewMaterial(fromDate: string, toDate: string): Promise<AiMaterialPreview>
    /** AI 批量补录：识别任意格式的多天原文为日报草稿（不落库；可用 cancel(requestId) 中止） */
    parseDailyBatch(requestId: string, text: string): Promise<IpcResult<DailyBatchParseResult>>
  }
  /** 导出 Word：弹系统保存框后生成 .docx */
  exportWord(reportId: number): Promise<IpcResult<string>>
  /** 单篇导出 Markdown：弹保存框写 .md（带元数据头） */
  exportMarkdown(reportId: number): Promise<IpcResult<string>>
}
