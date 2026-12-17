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
  yearly: '年度总结',
  custom: '自定义总结'
}

/**
 * 日期类型中文名（仅日报使用）。
 * 加班倍率（1.5 / 2 / 3 倍）是后台统计口径，不在界面展示。
 */
export const DAY_TYPE_LABEL: Record<DayType, string> = {
  workday: '工作日',
  weekend: '休息日',
  holiday: '法定节假日'
}
