/**
 * MooLog 主进程入口：创建窗口、初始化数据库、注册 IPC。
 */
import { app, BrowserWindow, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { migrate } from './db/report'
import { registerIpc } from './ipc'

/** 创建主窗口：1200×800 起步，最小尺寸保证表格布局不挤坏 */
function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: 'MooLog 牛马日志',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true
    }
  })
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
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
