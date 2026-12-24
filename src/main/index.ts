/**
 * MooLog 主进程入口：进程异常日志、启动兼容开关、单实例锁、
 * 创建窗口（安全加固）、初始化数据库（损坏自愈）、注册 IPC 与后台调度器。
 */
import './preboot'
import { app, BrowserWindow, dialog, session, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import Database from 'better-sqlite3'
import { migrate } from './db/report'
import { getSetting } from './db/settings'
import { registerIpc } from './ipc'
import { startBackupScheduler } from './services/data'
import { startReminderScheduler } from './services/reminder'
import { readCompat } from './services/compat'
import { installProcessErrorLogging, log } from './services/logger'
import { selfRegisterInstallInfo } from './services/self-register'
import {
  applySystemSettings,
  createTray,
  destroyTray,
  markQuitting,
  navigateTo,
  setTrayContext
} from './services/tray'

/** 主进程数据库引用（macOS 重建窗口时重新注入托盘上下文用） */
let mainDb: Database.Database | null = null

// 未捕获异常写日志（打包后出错也有迹可循；记录后不退出，保持应用可用）
installProcessErrorLogging()

// 界面兼容开关：仅白屏/花屏的受限环境改用软件渲染（默认走 GPU，滚动与大阴影渲染更流畅）
if (readCompat().disableGpu) app.disableHardwareAcceleration()

// Chromium 默认把缓存写到用户数据目录；若该目录不可写（如受限环境），进程会直接退出。
// 追加参数把缓存指向临时目录，避免"拒绝访问"导致的启动失败。
if (process.platform === 'win32') {
  const cacheDir = path.join(app.getPath('temp'), 'moolog-cache')
  app.commandLine.appendSwitch('disk-cache-dir', cacheDir)
  app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')
}

/** 只把 http(s) 链接交给系统浏览器；其它协议（file: / 各类自定义协议）一律忽略，防止被用来拉起本地程序 */
function openExternalHttp(url: string): void {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
}

/** 创建主窗口：1280×840 起步，最小尺寸保证表格布局不挤坏 */
function createWindow(): BrowserWindow {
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
      // 沙箱在本机安全软件（天擎/电脑管家等）下启动即崩（STATUS_BREAKPOINT，
      // 2026-12 实测），所有启动路径已带 --no-sandbox；渲染层关闭沙箱与之配套。
      // 安全边界由 contextIsolation + DOMPurify + contextBridge 白名单保障。
      sandbox: false,
      contextIsolation: true
    }
  })
  // 去掉 Electron 默认的 File/Edit/View 菜单栏（桌面工具用不到，按 Alt 也不弹出）
  win.setMenu(null)
  win.on('ready-to-show', () => win.show())
  // 外部链接交给系统浏览器，不在应用内打开（新窗口与同窗口导航两条路都只放行 http(s)）
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalHttp(url)
    return { action: 'deny' }
  })
  // 同窗口导航同样拦下（Markdown 预览里的链接点击即此类）：导航会把 preload 一起带过去，
  // 等于把 window.moolog 暴露给外部页面，必须阻止
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault()
    openExternalHttp(url)
  })
  // 开发模式走 dev server，生产加载打包产物
  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
  return win
}

/** 初始化 SQLite：数据库文件存于用户数据目录 */
function initDatabase(): Database.Database {
  const dir = app.getPath('userData')
  fs.mkdirSync(dir, { recursive: true })
  const db = new Database(path.join(dir, 'moolog.db'))
  db.pragma('journal_mode = WAL')
  // WAL 模式下的官方推荐档位：掉电最多丢最后一个事务，不会损坏数据库文件
  db.pragma('synchronous = NORMAL')
  migrate(db)
  return db
}

/**
 * 数据库初始化兜底：文件损坏（如还原了错误文件）时，把坏文件改名隔离后用空库启动，
 * 让应用始终能打开、用户始终能从「设置 → 数据与备份」还原；而不是无窗口无提示地起不来。
 */
function initDatabaseSafe(): Database.Database {
  try {
    return initDatabase()
  } catch (err) {
    log(`数据库初始化失败，隔离损坏文件：${(err as Error).stack ?? err}`)
    const dir = app.getPath('userData')
    const stamp = toDateStamp(new Date())
    for (const suffix of ['', '-wal', '-shm']) {
      const p = path.join(dir, `moolog.db${suffix}`)
      if (fs.existsSync(p)) {
        try {
          fs.renameSync(p, path.join(dir, `moolog.db.broken-${stamp}${suffix}`))
        } catch {
          /* 改名失败只能继续尝试 */
        }
      }
    }
    try {
      const db = initDatabase() // 空库重开
      void dialog.showMessageBox({
        type: 'warning',
        title: 'MooLog',
        message: '数据库文件损坏，已用空数据库启动',
        detail: `原文件已保留为 ${path.join(dir, `moolog.db.broken-${stamp}`)}。\n如需恢复数据，请在「设置 → 数据与备份」从备份还原。`,
        buttons: ['知道了']
      })
      return db
    } catch (fatal) {
      dialog.showMessageBoxSync({
        type: 'error',
        title: 'MooLog 无法启动',
        message: '初始化数据库仍然失败',
        detail: `${(fatal as Error).message}\n\n日志文件：${path.join(dir, 'moolog.log')}`
      })
      app.exit(1)
      throw fatal // 不可达（上面已 exit），仅为满足返回类型
    }
  }
}

/** 时间戳（坏库隔离文件名用）：YYYYMMDD-HHmmss */
function toDateStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

// 单实例锁：双开会跑两套调度器、还原备份时互锁数据库文件，一律聚焦已有窗口
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })

  app.whenReady().then(() => {
    // 渲染层不需要任何系统权限（通知走主进程）：权限请求与权限检查一律拒绝
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    const db = initDatabaseSafe()
    mainDb = db
    registerIpc(db)
    // 通知归组到 MooLog（Windows 上系统通知依赖 AppUserModelId）
    app.setAppUserModelId('com.moolog.app')
    const win = createWindow()
    // 系统托盘 + 关闭到托盘 + 全局速记快捷键（关闭窗口后调度器继续工作）
    setTrayContext(db, win)
    createTray(() => win)
    applySystemSettings(db)
    // 下班写日报提醒 + 每日自动备份（均为静默后台任务，失败不阻断启动）
    // 通知点击：聚焦窗口并直接打开今日日报
    startReminderScheduler(db, () => navigateTo({ action: 'open-today' }))
    startBackupScheduler(db, () => getSetting(db, 'backup'))
    // 安装信息自愈：注册表/快捷方式补写（打包版生效，见 services/self-register.ts）
    selfRegisterInstallInfo()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        const w = createWindow()
        if (mainDb) setTrayContext(mainDb, w)
      } else {
        const existing = BrowserWindow.getAllWindows()[0]
        if (existing.isMinimized()) existing.restore()
        existing.show()
        existing.focus()
      }
    })
  })

  app.on('before-quit', () => {
    markQuitting()
    destroyTray()
  })

  app.on('window-all-closed', () => {
    // 启用关闭到托盘时窗口只是隐藏，不会走到这里；走到这里表示用户没有托盘意图（如托盘被关闭）
    if (process.platform !== 'darwin') app.quit()
  })
}
