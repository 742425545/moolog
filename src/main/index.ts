/**
 * MooLog 主进程入口：创建窗口、初始化数据库、注册 IPC。
 */
import { app, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { migrate } from './db/report'
import { getSettings } from './db/settings'
import { registerIpc } from './ipc'
import { DEFAULT_BACKUP, startBackupScheduler } from './services/data'
import { startReminderScheduler } from './services/reminder'
import type { BackupSettings } from '@shared/types'

// 部分 Windows 环境（无独显 / 远程桌面 / 受限账户）GPU 进程会崩溃导致白屏，
// 禁用硬件加速改用软件渲染，保证窗口可靠显示（界面无重度动画，性能影响可忽略）。
app.disableHardwareAcceleration()

// Chromium 默认把缓存写到用户数据目录；若该目录不可写（如受限环境），进程会直接退出。
// 追加参数把缓存指向临时目录，避免"拒绝访问"导致的启动失败。
if (process.platform === 'win32') {
  const cacheDir = path.join(app.getPath('temp'), 'moolog-cache')
  app.commandLine.appendSwitch('disk-cache-dir', cacheDir)
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
}

/** 创建主窗口：1200×800 起步，最小尺寸保证表格布局不挤坏 */
function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'MooLog 牛马日志',
    // 窗口/任务栏图标：开发期读项目 resources/，打包后由 electron-builder 放至 process.resourcesPath
    icon: path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '../..'), 'resources/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
  // 去掉 Electron 默认的 File/Edit/View 菜单栏（桌面工具用不到，按 Alt 也不弹出）
  win.setMenu(null)
  win.on('ready-to-show', () => win.show())
  // 外部链接交给系统浏览器，不在应用内打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  // 开发模式走 dev server，生产加载打包产物
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

/** 初始化 SQLite：数据库文件存于用户数据目录 */
function initDatabase(): Database.Database {
  const dir = app.getPath('userData')
  fs.mkdirSync(dir, { recursive: true })
  const db = new Database(path.join(dir, 'moolog.db'))
  db.pragma('journal_mode = WAL')
  migrate(db)
  return db
}

app.whenReady().then(() => {
  const db = initDatabase()
  registerIpc(db)
  // 通知归组到 MooLog（Windows 上系统通知依赖 AppUserModelId）
  app.setAppUserModelId('com.moolog.app')
  // 下班写日报提醒 + 每日自动备份（均为静默后台任务，失败不阻断启动）
  startReminderScheduler(db)
  startBackupScheduler(db, () => getSettings<BackupSettings>(db, 'backup', DEFAULT_BACKUP))
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
