/**
 * 主进程极简日志：写入 userData/moolog.log（超过 2MB 轮转到 moolog.log.1），
 * 并挂接进程级未捕获异常，避免打包后出错时毫无痕迹。
 */
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

/** 日志文件大小上限（超出即轮转到 .1，防止无限增长） */
const MAX_LOG_SIZE = 2 * 1024 * 1024

/** 追加一行日志（带时间戳；日志失败本身不再记录，避免递归） */
export function log(line: string): void {
  try {
    const file = path.join(app.getPath('userData'), 'moolog.log')
    if (fs.existsSync(file) && fs.statSync(file).size > MAX_LOG_SIZE) {
      // 轮转而不是清空：保留上一代（moolog.log.1），「轮转前」的问题仍有据可查
      try {
        fs.rmSync(`${file}.1`, { force: true })
        fs.renameSync(file, `${file}.1`)
      } catch {
        fs.writeFileSync(file, '') // 轮转失败退回清空（丢新不丢用）
      }
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${line}\n`)
  } catch {
    /* userData 不可写等场景只能放弃 */
  }
}

/** 挂接进程级异常日志（应用启动时调用一次；记录后不退出，保持应用可用） */
export function installProcessErrorLogging(): void {
  process.on('uncaughtException', (err) => log(`uncaughtException: ${(err as Error)?.stack ?? String(err)}`))
  process.on('unhandledRejection', (reason) => log(`unhandledRejection: ${String(reason)}`))
}
