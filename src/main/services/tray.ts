/**
 * 系统托盘、全局速记快捷键与窗口最小化到托盘：
 * - 关闭主窗口时若开启「关闭到托盘」则隐藏窗口而非退出，调度器继续工作（下班提醒不失效）；
 * - 托盘菜单可写今日日报 / 记录速记 / 显示主窗口 / 打开设置 / 退出；
 * - 全局快捷键 Ctrl+Shift+M 唤起速记（可在设置 → 日常习惯里关闭）。
 */
import { BrowserWindow, Menu, Tray, nativeImage, globalShortcut, app } from 'electron'
import path from 'node:path'
import { getSetting } from '../db/settings'
import type { DatabaseType } from '../db/types'
import type { NavigateEvent } from '@shared/types'

/** 走后端定时器不受窗口影响；这里只管理窗口与系统入口 */
let tray: Tray | null = null
let mainWindow: BrowserWindow | null = null
/** 主进程持有数据库引用（setupCloseToTray 读取设置用；init 时注入） */
let appDb: DatabaseType | null = null
/** 应用是否正在退出（before-quit 置 true）：此时关闭窗口不拦截 */
let quitting = false

/** 向渲染层发送导航事件（窗口隐藏时先显示） */
export function navigateTo(event: NavigateEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
  mainWindow.webContents.send('moolog:navigate', event)
}

/** 托盘菜单（每次打开前重建，避免菜单项状态陈旧） */
function buildMenu(): Menu {
  return Menu.buildFromTemplate([
    { label: '写今日日报', click: () => navigateTo({ action: 'open-today' }) },
    { label: '记录速记', click: () => navigateTo({ action: 'open-scratch' }) },
    { type: 'separator' },
    {
      label: '显示主窗口',
      click: () => {
        if (!mainWindow) return
        mainWindow.show()
        mainWindow.focus()
      }
    },
    { label: '打开设置', click: () => navigateTo({ action: 'open-settings' }) },
    { type: 'separator' },
    {
      label: '退出 MooLog',
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ])
}

/** 托盘图标路径：开发期 resources/，打包后 process.resourcesPath/resources */
function iconPath(): string {
  const root = app.isPackaged ? process.resourcesPath : path.join(__dirname, '../..')
  return path.join(root, 'resources/icon.png')
}

/** 创建托盘（单例） */
export function createTray(getWindow: () => BrowserWindow | null): void {
  if (tray) return
  mainWindow = getWindow()
  const image = nativeImage.createFromPath(iconPath())
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image.resize({ width: 16, height: 16 }))
  tray.setToolTip('MooLog 牛马日志')
  tray.setContextMenu(buildMenu())
  tray.on('click', () => {
    if (!mainWindow) return
    if (mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.hide()
    else {
      mainWindow.show()
      mainWindow.focus()
    }
  })
}

/** 更新托盘菜单（系统设置变化后调用，保持菜单最新） */
export function refreshTrayMenu(): void {
  if (tray) tray.setContextMenu(buildMenu())
}

/** 关闭主窗口时若开启「关闭到托盘」则隐藏窗口而非退出；应用真正退出（quitting）放行 */
function setupCloseToTray(win: BrowserWindow): void {
  let hintShown = false
  win.on('close', (e) => {
    if (quitting) return
    if (appDb && getSetting(appDb, 'system').closeToTray) {
      e.preventDefault()
      win.hide()
      // 首次隐藏时提示用户应用仍在托盘运行（每次会话一次）
      if (!hintShown && !win.isDestroyed()) {
        hintShown = true
        win.webContents.send('moolog:navigate', { action: 'close-to-tray-hint' } satisfies NavigateEvent)
      }
    }
  })
}

/** 注入数据库与主窗口（初始化时调用一次） */
export function setTrayContext(db: DatabaseType, win: BrowserWindow): void {
  appDb = db
  mainWindow = win
  setupCloseToTray(win)
  win.on('closed', () => {
    mainWindow = null
  })
}

/** 退出流程标记（before-quit 时调用，放行真正退出） */
export function markQuitting(): void {
  quitting = true
}

/** 应用系统设置：开机自启 + 全局速记快捷键（启动与设置变更时调用） */
export function applySystemSettings(db: DatabaseType): void {
  const s = getSetting(db, 'system')
  // 开机自启：仅安装版生效（开发模式下 Electron 可执行文件不是应用本体）；
  // args 带 --no-sandbox：沙箱在本机安全环境下启动即崩，见 preboot.ts 说明
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: s.autoStart, args: ['--no-sandbox'] })
  }
  // 全局快捷键：Ctrl+Shift+M 打开速记
  globalShortcut.unregister('CommandOrControl+Shift+M')
  if (s.globalShortcut) {
    try {
      globalShortcut.register('CommandOrControl+Shift+M', () => navigateTo({ action: 'open-scratch' }))
    } catch {
      /* 快捷键被其它应用占用时忽略，不影响应用运行 */
    }
  }
}

/** 销毁托盘与快捷键（退出时调用） */
export function destroyTray(): void {
  globalShortcut.unregisterAll()
  if (tray) {
    tray.destroy()
    tray = null
  }
}
