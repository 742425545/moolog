/**
 * 报表保存入参校验（IPC 边界复用，纯函数不依赖 Electron）：
 * 数据完整性不以渲染层控件为准；返回错误文案，null 表示通过。
 */
import { DAY_TYPE_LABEL, REPORT_TYPE_LABEL } from '@shared/labels'
import { isValidDateStr } from '@shared/holiday'
import type { ReportSaveRequest } from '@shared/types'

export function validateReport(req: ReportSaveRequest): string | null {
  if (!req.title?.trim()) return '标题不能为空'
  if (!Object.hasOwn(REPORT_TYPE_LABEL, req.type)) return `未知的报表类型：${req.type}`
  if (!Object.hasOwn(DAY_TYPE_LABEL, req.dayType)) return `未知的日期类型：${req.dayType}`
  if (!isValidDateStr(req.periodStart)) return '开始日期需为真实存在的 YYYY-MM-DD 日期'
  if (!isValidDateStr(req.periodEnd)) return '结束日期需为真实存在的 YYYY-MM-DD 日期'
  if (req.periodEnd < req.periodStart) return '结束日期不能早于开始日期'
  if (!(req.workHours >= 0 && req.workHours <= 24)) return '当日工作时长需在 0~24 小时之间'
  if (!(req.overtimeHours >= 0 && req.overtimeHours <= 24)) return '加班时长需在 0~24 小时之间'
  // 仅在工时已记录（>0）时校验上限，兼容 v0.1 老数据（当时工时列为 0 未记录，仅有加班时长）
  if (req.type === 'daily' && req.workHours > 0 && req.overtimeHours > req.workHours) return '加班时长不能超过当日工作时长'
  return null
}
