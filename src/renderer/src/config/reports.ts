/**
 * 前端报表配置：类型元信息、日期类型智能默认、AI 快捷时间段。
 * 新增报表类型（如半年/年度）时在此扩展即可，无需改数据库。
 */
import { DAY_TYPE_LABEL as SHARED_DAY_TYPE_LABEL } from '@shared/labels'
import type { DayType, ReportType } from '@shared/types'

/** 日期类型中文名（统一引用 shared 标签，避免多处嵌套三元） */
export const DAY_TYPE_LABEL: Record<DayType, string> = SHARED_DAY_TYPE_LABEL

/** 时长展示：整数去掉小数尾（如 8 → "8"，6.5 → "6.5"） */
export function fmtHours(n: number): string {
  const v = Math.round(n * 10) / 10
  return v % 1 === 0 ? String(v) : v.toFixed(1)
}

export interface ReportTypeMeta {
  /** 菜单与标题显示名 */
  label: string
  /** 页头描述 */
  desc: string
  /** 是否提供「AI 生成」入口 */
  ai: boolean
  /** 是否显示日期类型与加班字段（仅日报） */
  hasDayType: boolean
  /** 页头英文 kicker */
  kicker: string
}

export const REPORT_TYPES: Record<ReportType, ReportTypeMeta> = {
  daily: { label: '日报', desc: '记录每天的工作内容、日期类型与加班时长；粘贴素材即可 AI 帮写', ai: true, hasDayType: true, kicker: 'WORK ARCHIVE · 工作留痕' },
  weekly: { label: '周报', desc: '汇总一周日报，可一键 AI 生成初稿', ai: true, hasDayType: false, kicker: 'REVIEW & GROW · 复盘成长' },
  monthly: { label: '月度总结', desc: '汇总当月日报，可一键 AI 生成初稿', ai: true, hasDayType: false, kicker: 'REVIEW & GROW · 复盘成长' },
  quarterly: { label: '季度总结', desc: '汇总季度日报，可一键 AI 生成初稿', ai: true, hasDayType: false, kicker: 'REVIEW & GROW · 复盘成长' },
  halfYearly: { label: '半年总结', desc: '汇总半年日报，可一键 AI 生成初稿', ai: true, hasDayType: false, kicker: 'REVIEW & GROW · 复盘成长' },
  yearly: { label: '年度总结', desc: '汇总全年日报，可一键 AI 生成初稿', ai: true, hasDayType: false, kicker: 'REVIEW & GROW · 复盘成长' },
  custom: { label: '自定义总结', desc: '任意区间的总结：述职材料、专项复盘、转正总结……区间与名称都由你定', ai: true, hasDayType: false, kicker: 'YOUR OWN · 不设周期' }
}

/** 工具：日期格式化与解析 */
const pad = (n: number) => String(n).padStart(2, '0')
export const fmtDate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDate = (s: string): Date => new Date(s + 'T00:00:00')
export const WEEK_CN = ['日', '一', '二', '三', '四', '五', '六']

/**
 * 日期类型智能默认：周一~五 → 工作日；周六/日 → 休息日。
 * 法定节假日与调休补班按产品决策由用户手动选择（不内置节假日数据，避免过期错误）。
 */
export function smartDayType(dateStr: string): DayType {
  const day = parseDate(dateStr).getDay()
  return day === 0 || day === 6 ? 'weekend' : 'workday'
}

/** 判断日期字符串是否为周六/日（用于提示文案） */
export function isWeekend(dateStr: string): boolean {
  const day = parseDate(dateStr).getDay()
  return day === 0 || day === 6
}

/** 日报模板占位符替换：{{date}} = 日期（YYYY-MM-DD）、{{week}} = 周几（如 周五）；无占位符原样返回 */
export function applyDailyTemplate(tpl: string, dateStr: string): string {
  return tpl.replaceAll('{{date}}', dateStr).replaceAll('{{week}}', '周' + WEEK_CN[parseDate(dateStr).getDay()])
}

/**
 * AI 快捷时间段：按报表类型返回「本周期 / 上一周期」。
 * 周报以周一为一周起点；季度按自然季度。
 */
export function quickPeriods(type: ReportType): Array<{ label: string; from: string; to: string }> {
  const now = new Date()
  const today = fmtDate(now)
  if (type === 'daily') {
    const yesterday = new Date(now)
    yesterday.setDate(now.getDate() - 1)
    return [
      { label: '今天', from: today, to: today },
      { label: '昨天', from: fmtDate(yesterday), to: fmtDate(yesterday) }
    ]
  }
  if (type === 'weekly') {
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    const lastMonday = new Date(monday)
    lastMonday.setDate(monday.getDate() - 7)
    const lastSunday = new Date(monday)
    lastSunday.setDate(monday.getDate() - 1)
    return [
      { label: '本周', from: fmtDate(monday), to: today },
      { label: '上周', from: fmtDate(lastMonday), to: fmtDate(lastSunday) }
    ]
  }
  if (type === 'monthly') {
    const monthFirst = new Date(now.getFullYear(), now.getMonth(), 1)
    const lastFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const lastEnd = new Date(now.getFullYear(), now.getMonth(), 0)
    return [
      { label: '本月', from: fmtDate(monthFirst), to: today },
      { label: '上月', from: fmtDate(lastFirst), to: fmtDate(lastEnd) }
    ]
  }
  // halfYearly / yearly / custom
  if (type === 'custom') {
    // 自定义总结没有固定周期，给几个常用区间做起点，用户可任意改
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    const monthFirst = new Date(now.getFullYear(), now.getMonth(), 1)
    const q = Math.floor(now.getMonth() / 3)
    const qFirst = new Date(now.getFullYear(), q * 3, 1)
    return [
      { label: '本周', from: fmtDate(monday), to: today },
      { label: '本月', from: fmtDate(monthFirst), to: today },
      { label: '本季度', from: fmtDate(qFirst), to: today }
    ]
  }
  if (type === 'halfYearly') {
    const h = now.getMonth() < 6 ? 0 : 6
    const thisFrom = new Date(now.getFullYear(), h, 1)
    // 当前在下半年 → 上一段是今年上半年；当前在上半年 → 上一段是去年下半年
    const prevFrom = h === 6 ? new Date(now.getFullYear(), 0, 1) : new Date(now.getFullYear() - 1, 6, 1)
    const prevEnd = h === 6 ? new Date(now.getFullYear(), 6, 0) : new Date(now.getFullYear() - 1, 12, 0)
    return [
      { label: '本半年', from: fmtDate(thisFrom), to: today },
      { label: '上一半年', from: fmtDate(prevFrom), to: fmtDate(prevEnd) }
    ]
  }
  if (type === 'yearly') {
    return [
      { label: '今年', from: `${now.getFullYear()}-01-01`, to: today },
      { label: '去年', from: `${now.getFullYear() - 1}-01-01`, to: `${now.getFullYear() - 1}-12-31` }
    ]
  }
  const q = Math.floor(now.getMonth() / 3)
  const qFirst = new Date(now.getFullYear(), q * 3, 1)
  const lastQFirst = new Date(now.getFullYear(), (q - 1) * 3, 1)
  const lastQEnd = new Date(now.getFullYear(), q * 3, 0)
  return [
    { label: '本季度', from: fmtDate(qFirst), to: today },
    { label: '上季度', from: fmtDate(lastQFirst), to: fmtDate(lastQEnd) }
  ]
}

/**
 * 统计面板时间范围快捷项：本月 / 上月 / 本季度 / 今年 / 全部。
 */
export function statsRanges(): Array<{ label: string; from?: string; to?: string }> {
  const now = new Date()
  const today = fmtDate(now)
  const monthFirst = new Date(now.getFullYear(), now.getMonth(), 1)
  const lastFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1)
  const lastEnd = new Date(now.getFullYear(), now.getMonth(), 0)
  const q = Math.floor(now.getMonth() / 3)
  const qFirst = new Date(now.getFullYear(), q * 3, 1)
  return [
    { label: '本月', from: fmtDate(monthFirst), to: today },
    { label: '上月', from: fmtDate(lastFirst), to: fmtDate(lastEnd) },
    { label: '本季度', from: fmtDate(qFirst), to: today },
    { label: '今年', from: `${now.getFullYear()}-01-01`, to: today },
    { label: '全部' }
  ]
}
