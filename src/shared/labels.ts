/**
 * 跨进程共享的显示标签：主进程（AI 提示词 / Word / MD 导出）与
 * 渲染层（列表 / 标签）共用，避免多处硬编码后口径不一致。
 */
import type { DayType, ReportType } from './types'

/**
 * 报表类型中文名（菜单 / 页面标题 / 按钮文案 / 生成文档的标题 / 导出目录名共用）。
 * 周期类统一用「X报」：日报、周报、月报、季报、半年报、年报——读起来成一组；
 * 专题总结不属周期（述职 / 专项复盘 / 转正等自定区间），故不带「报」以示区分。
 */
export const REPORT_TYPE_LABEL: Record<ReportType, string> = {
  daily: '日报',
  weekly: '周报',
  monthly: '月报',
  quarterly: '季报',
  halfYearly: '半年报',
  yearly: '年报',
  custom: '专题总结'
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
