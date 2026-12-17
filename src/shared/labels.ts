/**
 * 跨进程共享的显示标签：主进程（AI 提示词 / Word / MD 导出）与
 * 渲染层（列表 / 标签）共用，避免多处硬编码后口径不一致。
 */
import type { DayType, ReportType } from './types'

/** 报表类型中文名 */
export const REPORT_TYPE_LABEL: Record<ReportType, string> = {
  daily: '日报',
  weekly: '周报',
  monthly: '月度总结',
  quarterly: '季度总结',
  halfYearly: '半年总结',
  yearly: '年度总结'
}

/** 日期类型中文名（仅日报使用） */
export const DAY_TYPE_LABEL: Record<DayType, string> = {
  workday: '工作日',
  weekend: '周末',
  holiday: '法定节假日'
}
