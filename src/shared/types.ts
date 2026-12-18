/**
 * MooLog 全局类型契约（主进程 / preload / 渲染进程共用）
 * 约定：所有跨 IPC 的出入参一律使用本文件中的实体对象，
 *       出参字段名 camelCase，与数据库 snake_case 由 DAO 层映射。
 */

/**
 * 报表类型：新增类型时在此扩展，并同步前端 REPORT_TYPES 配置。
 * custom = 自定义总结：区间与名称均由用户指定（述职、专项复盘等非固定周期场景）。
 */
export type ReportType = 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'halfYearly' | 'yearly' | 'custom'

/**
 * 日期类型（仅日报使用）：对齐劳动合同加班倍率口径
 * workday=工作日(1.5 倍) / weekend=周末(2 倍) / holiday=法定节假日(3 倍)
 */
export type DayType = 'workday' | 'weekend' | 'holiday'

/** 报表实体（对应 report 表一行） */
export interface Report {
  /** 主键，新建时由数据库生成 */
  id: number
  /** 报表类型 */
  type: ReportType
  /** 标题 */
  title: string
  /** 正文（Markdown） */
  content: string
  /** 归属起始日 YYYY-MM-DD（daily=当天；weekly=周一；monthly=月初…） */
  periodStart: string
  /** 归属结束日 YYYY-MM-DD */
  periodEnd: string
  /** 日期类型（仅日报有意义，其余类型恒为 workday） */
  dayType: DayType
  /** 当日工作总时长（小时，仅日报；工作日通常为 8，周末/节假日未出勤为 0） */
  workHours: number
  /** 当日加班时长（小时，0.5 步进；仅日报有意义，>0 即视为有加班） */
  overtimeHours: number
  /** 创建时间 YYYY-MM-DD HH:mm */
  createdAt: string
  /** 最后更新时间 YYYY-MM-DD HH:mm */
  updatedAt: string
}

/** 保存报表入参（含 id 为更新，不含 id 为新建） */
export interface ReportSaveRequest {
  /** 更新时必填 */
  id?: number
  type: ReportType
  /** 标题（非空） */
  title: string
  /** 正文 Markdown */
  content: string
  periodStart: string
  periodEnd: string
  /** 仅日报；新建日报由前端按日期智能默认后传入 */
  dayType: DayType
  /** 仅日报；当日工作总时长 */
  workHours: number
  /** 仅日报；不加班传 0 */
  overtimeHours: number
}

/** 列表分页查询入参（字段均可选联动，全部条件为 AND） */
export interface ReportListQuery {
  /** 报表类型（必填，列表页按类型查询） */
  type: ReportType
  /** 标题 / 正文模糊关键词 */
  keyword?: string
  /** 日期类型筛选（仅日报列表使用） */
  dayType?: DayType
  /** 归属日期范围起点（含），按 periodStart 过滤 */
  fromDate?: string
  /** 归属日期范围终点（含） */
  toDate?: string
  /** 页码，从 1 起 */
  page: number
  /** 每页条数 */
  pageSize: number
}

/** 分页返回结构 */
export interface PageResult<T> {
  /** 满足条件的总条数 */
  total: number
  /** 当前页数据 */
  items: T[]
}

/** AI 生成请求入参 */
export interface AiGenerateRequest {
  /** 目标报表类型（weekly / monthly / quarterly） */
  type: ReportType
  /** 素材日报时间范围起点（含） */
  fromDate: string
  /** 素材日报时间范围终点（含） */
  toDate: string
  /** 领导要求 / 生成约束（字数限制、结构、风格等，自由文本，拼入系统提示） */
  requirement: string
  /** 日报 AI 生成时用户手动粘贴的今日素材（Git 提交 / 会议 / 任务等），提供时替代库内日报素材 */
  extraMaterial?: string
}

/** AI 流式事件（主进程 → 渲染进程，channel: moolog:ai-stream） */
export interface AiStreamEvent {
  /** 本次生成请求的关联 id，与 ai.generate 返回值一致 */
  requestId: string
  /** chunk=增量文本 / done=完成 / error=失败 */
  kind: 'chunk' | 'done' | 'error'
  /** kind=chunk 时的增量文本 */
  text?: string
  /** kind=error 时的错误说明 */
  message?: string
}

/** AI 接口协议：openai=OpenAI 兼容（行业事实标准）/ anthropic=Claude 官方 / gemini=Google 官方 */
export type AiProtocol = 'openai' | 'anthropic' | 'gemini'

/** AI 接入设置（settings 表 key='ai' 的 JSON 值） */
export interface AiSettings {
  /** 接口协议 */
  protocol: AiProtocol
  /** 服务地址（OpenAI 兼容填到 /v1 层级，如 https://open.bigmodel.cn/api/paas/v4） */
  baseUrl: string
  /** API 密钥（仅存本地） */
  apiKey: string
  /** 模型名，如 glm-4-flash / deepseek-chat / claude-sonnet-4-5 */
  model: string
}

/** 外观设置（settings 表 key='appearance' 的 JSON 值） */
export interface AppearanceSettings {
  /** 主题色调 */
  theme: 'light' | 'dark' | 'cream' | 'green'
  /** 界面布局（二期开放 topnav） */
  layout: 'sidebar' | 'topnav'
  /** 列表风格（二期开放 timeline / split） */
  listStyle: 'table' | 'timeline' | 'split'
}

/** 默认附加 Prompt（settings 表 key='prompt' 的 JSON 值） */
export interface PromptSettings {
  /** 每次 AI 生成时自动拼接的默认要求 */
  extra: string
}

/**
 * 统计口径设置（settings 表 key='stats' 的 JSON 值）
 * 时薪由月薪按法定口径换算：月薪 ÷ 21.75 天 ÷ 8 小时
 * （依据：劳社部发〔2008〕3 号，月计薪天数 21.75）
 */
export interface StatsSettings {
  /** 月薪（元），0 表示未设置（统计面板不显示折算金额） */
  monthlySalary: number
  /** 各日期类型的加班倍率（对齐劳动合同法第四十四条，可按需调整） */
  multiplier: { workday: number; weekend: number; holiday: number }
}

/** 加班汇总（按日期类型分桶，用于统计面板顶部卡片） */
export interface OvertimeSummary {
  /** 时间段内日报篇数 */
  count: number
  /** 工作总时长合计（小时） */
  workTotal: number
  /** 加班总时长（小时） */
  total: number
  workday: number
  weekend: number
  holiday: number
}

/** 按月加班明细（用于柱状图与明细表） */
export interface MonthlyOvertime {
  /** 月份 YYYY-MM */
  ym: string
  workday: number
  weekend: number
  holiday: number
}

/** 下班提醒设置（settings 表 key='reminder' 的 JSON 值） */
export interface ReminderSettings {
  /** 是否启用下班写日报提醒 */
  enabled: boolean
  /** 下班时间 HH:mm（24 小时制，各公司不同可自行调整），到点且当天未写日报时弹系统通知 */
  offWorkTime: string
}

/** 日报模板设置（settings 表 key='dailyTemplate' 的 JSON 值） */
export interface DailyTemplateSettings {
  /** Markdown 模板正文，新建日报时预填；支持占位符 {{date}}（日期）/ {{week}}（周几） */
  content: string
}

/** 自动备份设置（settings 表 key='backup' 的 JSON 值） */
export interface BackupSettings {
  /** 是否启用每日自动备份（到备份时间且当天未备份时执行一份，滚动保留 keepCount 份） */
  enabled: boolean
  /** 自动备份保留份数 */
  keepCount: number
  /** 备份目录（空 = 默认「数据目录\backups」），目录不存在时自动创建 */
  dir: string
  /** 每天备份时间 HH:mm（空 = 每天首次启动时立即备份） */
  time: string
}

/** 设置键的联合类型 */
export type SettingsKey = 'ai' | 'appearance' | 'prompt' | 'stats' | 'reminder' | 'dailyTemplate' | 'backup'
