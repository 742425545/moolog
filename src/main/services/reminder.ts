/**
 * 下班写日报提醒调度器：主进程每 30 秒检查一次，
 * 到下班时间且当天还没写日报时弹一次系统通知（一天最多一次，重启后当天可再提醒）。
 * 点击通知会把主窗口带到前台。
 */
import { BrowserWindow, Notification } from 'electron'
import { getSettings } from '../db/settings'
import { shouldRemind, toDateStr } from '@shared/reminder'
import type { DatabaseType } from '../db/types'
import type { ReminderSettings } from '@shared/types'

/** 提醒设置默认值：关闭，18:00 */
export const DEFAULT_REMINDER: ReminderSettings = { enabled: false, offWorkTime: '18:00' }

/** 今天是否已写过日报（按 period_start 判断，走 report 表） */
function hasDailyReport(db: DatabaseType, date: string): boolean {
  const row = db.prepare("SELECT 1 FROM report WHERE type = 'daily' AND period_start = ? LIMIT 1").get(date) as unknown
  return row !== undefined
}

/** 启动调度器（app ready 后调用一次） */
export function startReminderScheduler(db: DatabaseType): void {
  let remindedDate = ''
  const timer = setInterval(() => {
    const today = toDateStr(new Date())
    const settings = getSettings<ReminderSettings>(db, 'reminder', DEFAULT_REMINDER)
    if (!shouldRemind({ settings, now: new Date(), hasTodayReport: hasDailyReport(db, today), remindedToday: remindedDate === today })) return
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
    })
    n.show()
  }, 30_000)
  // 定时器不阻止进程退出（无窗口时 app 正常关闭）
  timer.unref?.()
}
