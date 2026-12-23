/**
 * 下班写日报提醒调度器：主进程每 30 秒检查一次，
 * 到下班时间且当天还没写日报时弹一次系统通知（一天最多一次，重启后当天可再提醒）。
 * 点击通知会把主窗口带到前台并打开今日日报编辑页。
 * 节假日与调休日历参与判断：默认仅工作日提醒（周末 / 法定节假日不打扰，调休补班日提醒）。
 */
import { BrowserWindow, Notification } from 'electron'
import { getSetting } from '../db/settings'
import { effectiveCalendar, isReminderDay } from '@shared/holiday'
import { shouldRemind, toDateStr } from '@shared/reminder'
import type { DatabaseType } from '../db/types'

/** 今天是否已写过日报（按 period_start 判断，走 report 表） */
function hasDailyReport(db: DatabaseType, date: string): boolean {
  const row = db.prepare("SELECT 1 FROM report WHERE type = 'daily' AND period_start = ? LIMIT 1").get(date) as unknown
  return row !== undefined
}

/** 通知点击回调（主进程 index.ts 注入：聚焦窗口并导航到今日日报） */
export type RemindClickHandler = () => void

/** 启动调度器（app ready 后调用一次） */
export function startReminderScheduler(db: DatabaseType, onClick?: RemindClickHandler): void {
  let remindedDate = ''
  const timer = setInterval(() => {
    const now = new Date()
    const today = toDateStr(now)
    const settings = getSetting(db, 'reminder')
    const cal = effectiveCalendar(getSetting(db, 'holidayCalendar'), now.getFullYear())
    const isWorkday = isReminderDay(today, cal)
    if (!shouldRemind({ settings, now, hasTodayReport: hasDailyReport(db, today), remindedToday: remindedDate === today, isWorkday })) return
    remindedDate = today
    const n = new Notification({
      title: '🐄 该写日报啦',
      body: '下班时间到了，今天的日报还没写。花两分钟记下今天的成果，草原不亏待认真吃草的牛。'
    })
    n.on('click', () => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (w.isMinimized()) w.restore()
        w.show()
        w.focus()
      }
      onClick?.()
    })
    n.show()
  }, 30_000)
  // 定时器不阻止进程退出（无窗口时 app 正常关闭）
  timer.unref?.()
}
