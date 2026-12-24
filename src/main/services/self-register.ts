/**
 * 安装信息自愈：把卸载注册表项与快捷方式补写正确（仅打包版生效）。
 *
 * 为什么需要：本机实测 electron-builder NSIS 安装段后半程（registryAddInstallInfo /
 * 快捷方式创建）偶发整体不执行——文件装上了，但「应用和功能」里的记录停留在
 * 旧版本，升级链路因此反复误走旧卸载器。与其依赖安装器，应用启动时自查一次，
 * 版本号不一致或缺键就用 reg.exe 补齐（键位与 electron-builder 约定完全一致，
 * NSIS 卸载器仍能正常清理）。
 *
 * 触发条件（避免在版本已一致时打扰用户主动删除的快捷方式）：
 * - 卸载键缺失或 DisplayVersion 与当前版本不同 → 补写注册表 + 两个快捷方式
 * - 版本一致 → 什么都不做（用户后来删桌面快捷方式也不会被复活）
 */
import { app, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { log } from './logger'

const APP_ID = 'com.moolog.app'
/** appId(com.moolog.app) 经 UUID.v5(electron-builder 命名空间) 得到的安装 GUID */
const APP_GUID = 'c3ecaca7-1830-56d2-ae8e-ae6e3abc4658'
const INSTALL_KEY = `HKCU\\Software\\${APP_GUID}`
const UNINSTALL_KEY = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${APP_GUID}`
const APP_NAME = 'MooLog'
const UNINSTALL_EXE = 'Uninstall MooLog.exe'

/** 执行 reg.exe 查询/写入（绝对路径避免 PATH/WOW64 歧义；失败记日志并返回空串） */
function reg(args: string[]): Promise<string> {
  const regExe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
  return new Promise((resolve) => {
    execFile(regExe, args, { windowsHide: true }, (err, stdout, stderr) => {
      if (err) log(`reg ${args[0]} 失败（code=${err.code}）：${stderr?.toString().trim() || err.message}`)
      resolve(err ? '' : stdout.toString())
    })
  })
}

/** 读取卸载键的 DisplayVersion（缺失返回空串） */
async function readInstalledVersion(): Promise<string> {
  const out = await reg(['query', UNINSTALL_KEY, '/v', 'DisplayVersion'])
  const m = /DisplayVersion\s+REG_SZ\s+(\S+)/.exec(out)
  return m ? m[1] : ''
}

/** 补写全部卸载注册表项（与 electron-builder NSIS 约定的键值一致） */
async function writeRegistry(): Promise<void> {
  const installDir = path.dirname(process.execPath)
  const uninstallPath = path.join(installDir, UNINSTALL_EXE)
  const version = app.getVersion()
  const entries: Array<[key: string, name: string, value: string]> = [
    [INSTALL_KEY, 'InstallLocation', installDir],
    [INSTALL_KEY, 'KeepShortcuts', 'true'],
    [INSTALL_KEY, 'ShortcutName', APP_NAME],
    [UNINSTALL_KEY, 'DisplayName', `${APP_NAME} ${version}`],
    [UNINSTALL_KEY, 'UninstallString', `"${uninstallPath}" /currentuser`],
    [UNINSTALL_KEY, 'QuietUninstallString', `"${uninstallPath}" /currentuser /S`],
    [UNINSTALL_KEY, 'DisplayVersion', version],
    [UNINSTALL_KEY, 'DisplayIcon', `${process.execPath},0`],
    [UNINSTALL_KEY, 'Publisher', 'yangyao']
  ]
  for (const [key, name, value] of entries) {
    await reg(['add', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'])
  }
  await reg(['add', UNINSTALL_KEY, '/v', 'NoModify', '/t', 'REG_DWORD', '/d', '1', '/f'])
  await reg(['add', UNINSTALL_KEY, '/v', 'NoRepair', '/t', 'REG_DWORD', '/d', '1', '/f'])
}

/**
 * 创建/更新开始菜单 + 桌面快捷方式：
 * - 用 fs.existsSync 判断所在目录是否存在（reg query 只能查注册表，不能查文件系统目录）；
 * - 通过 Electron shell.writeShortcutLink 写入 --no-sandbox 与 appUserModelId，
 *   保证 Windows Toast 通知（下班提醒）仍能关联到本应用。
 */
function createShortcuts(): void {
  const locations = [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_NAME}.lnk`),
    path.join(app.getPath('desktop'), `${APP_NAME}.lnk`)
  ]
  for (const lnk of locations) {
    if (!fs.existsSync(path.dirname(lnk))) continue
    try {
      const ok = shell.writeShortcutLink(lnk, 'replace', {
        target: process.execPath,
        args: '--no-sandbox',
        appUserModelId: APP_ID
      })
      if (!ok) log(`创建快捷方式失败 ${lnk}：writeShortcutLink 返回 false`)
    } catch (err) {
      log(`创建快捷方式失败 ${lnk}：${(err as Error).message}`)
    }
  }
}

/** 启动自愈入口（app ready 后调用；异常全部吞掉，绝不影响启动） */
export function selfRegisterInstallInfo(): void {
  if (!app.isPackaged) return // 开发模式不动注册表
  void (async () => {
    try {
      const installed = await readInstalledVersion()
      if (installed === app.getVersion()) return // 已正确，无需自愈
      await writeRegistry()
      createShortcuts()
      log(`安装信息已自愈：${app.getVersion()}（原记录为「${installed || '无'}」）`)
    } catch (err) {
      log(`安装信息自愈失败：${(err as Error).stack ?? err}`)
    }
  })()
}
