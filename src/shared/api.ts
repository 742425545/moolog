/**
 * window.moolog API 契约：preload 实现以此为准（satisfies 校验），
 * 渲染层经 env.d.ts 引用同一份类型——两边不会再各自漂移。
 * 本文件只含类型，主进程（tsconfig.node）与渲染层（tsconfig.web）均可 import。
 */
import type { SettingsKey, SettingsMap } from './settings'
import type {
  AiGenerateRequest,
  AiSettings,
  AiStreamEvent,
  BackupStatus,
  CompatSettings,
  IpcResult,
  MonthlyOvertime,
  OvertimeSummary,
  Report,
  ReportListQuery,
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
  }
  /** 加班统计 */
  stats: {
    /** 加班汇总（from/to 可省略表示全部，含边界） */
    summary(from?: string, to?: string): Promise<OvertimeSummary>
    byMonth(from?: string, to?: string): Promise<MonthlyOvertime[]>
  }
  /** 数据与备份 */
  data: {
    backup(): Promise<IpcResult<string>>
    exportMd(): Promise<IpcResult<string>>
    /** 弹原生目录选择框选自动备份目录（默认打开当前配置目录）；取消返回空串 */
    pickBackupDir(): Promise<string>
    /** 从备份文件还原：覆盖当前数据并自动重启 */
    restoreBackup(): Promise<IpcResult<string>>
    /** 自动备份最近一次运行状态（设置页展示） */
    backupStatus(): Promise<BackupStatus>
  }
  /** AI 生成：返回 requestId，增量文本经 onStream 订阅 */
  ai: {
    generate(req: AiGenerateRequest): Promise<string>
    cancel(requestId: string): Promise<void>
    onStream(listener: (event: AiStreamEvent) => void): () => void
  }
  /** 导出 Word：弹系统保存框后生成 .docx */
  exportWord(reportId: number): Promise<IpcResult<string>>
}
