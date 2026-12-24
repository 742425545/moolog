/**
 * 预启动：必须在所有其它模块 import 之前执行（bundle 里排在最前）。
 *
 * 沙箱兼容（2026-12 本机实测）：部分 Windows 环境（安全软件 / 系统策略组合）下，
 * 沙箱化的 Chromium 启动即崩（STATUS_BREAKPOINT 0x80000003）。
 *
 * 方案（三层）：
 * 1. 命令行 --no-sandbox：由快捷方式/安装器传入（唯一 100% 可靠的手段）
 * 2. app.relaunch 带旗标重启：主进程 JS 能跑到这里时，用 Electron 内置机制重启
 * 3. appendSwitch 兜底：对后续子进程生效
 * 安全边界不受影响：contextIsolation + DOMPurify + contextBridge 白名单。
 */
import { app } from 'electron'

const SANDBOX_FLAG = '--no-sandbox'
/** 防循环标记：重启时额外带上，带它启动则不再重启 */
const RELAUNCH_MARK = '--moolog-sandbox-ok'

if (app.isPackaged && !process.argv.includes(RELAUNCH_MARK) && !process.argv.includes(SANDBOX_FLAG)) {
  app.relaunch({ args: [...process.argv.slice(1), RELAUNCH_MARK, SANDBOX_FLAG] })
  app.exit(0)
  throw new Error('relaunch') // 终止后续模块加载
}

// 带 --no-sandbox 启动（或开发模式）时，追加开关兜底其它子进程
app.commandLine.appendSwitch('no-sandbox')
