/** 安装信息自愈单测：验证快捷方式目录检查走文件系统、写入带 --no-sandbox 与 AUMID */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import path from 'node:path'

const mocks = vi.hoisted(() => ({
  app: {
    isPackaged: true,
    getVersion: vi.fn(),
    getPath: vi.fn()
  },
  shell: { writeShortcutLink: vi.fn() },
  execFile: vi.fn(),
  existsSync: vi.fn(),
  log: vi.fn()
}))

vi.mock('electron', () => ({ app: mocks.app, shell: mocks.shell }))
vi.mock('node:child_process', () => ({ execFile: mocks.execFile }))
vi.mock('node:fs', () => ({ default: { existsSync: mocks.existsSync } }))
vi.mock('../src/main/services/logger', () => ({ log: mocks.log }))

import { selfRegisterInstallInfo } from '../src/main/services/self-register'

const APP_DATA = 'C:\\Users\\tester\\AppData\\Roaming'
const DESKTOP = 'C:\\Users\\tester\\Desktop'
const START_MENU_LNK = path.join(APP_DATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'MooLog.lnk')
const DESKTOP_LNK = path.join(DESKTOP, 'MooLog.lnk')

/** 模拟 reg.exe：query 返回旧版本，其余写入成功 */
function mockReg(installedVersion: string): void {
  mocks.execFile.mockImplementation((_file: unknown, args: unknown, _opts: unknown, cb: unknown) => {
    const callback = cb as (err: Error | null, stdout: string, stderr: string) => void
    if ((args as string[])[0] === 'query') callback(null, `    DisplayVersion    REG_SZ    ${installedVersion}\r\n`, '')
    else callback(null, '', '')
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.app.isPackaged = true
  mocks.app.getVersion.mockReturnValue('0.3.1')
  mocks.app.getPath.mockImplementation((name: string) => (name === 'appData' ? APP_DATA : DESKTOP))
  mocks.shell.writeShortcutLink.mockReturnValue(true)
  mocks.existsSync.mockReturnValue(true)
  mockReg('0.2.0')
})

describe('selfRegisterInstallInfo 安装信息自愈', () => {
  it('版本不一致时补写注册表，并在目录存在时用 shell.writeShortcutLink 写入带 AUMID 的快捷方式', async () => {
    selfRegisterInstallInfo()
    await vi.waitFor(() => expect(mocks.shell.writeShortcutLink).toHaveBeenCalledTimes(2))

    // 目录检查使用 fs.existsSync，而不是拿目录路径去查询注册表
    expect(mocks.existsSync).toHaveBeenCalledWith(path.dirname(START_MENU_LNK))
    expect(mocks.existsSync).toHaveBeenCalledWith(DESKTOP)
    const regCalls = mocks.execFile.mock.calls.map((call) => call[1] as string[])
    const queries = regCalls.filter((args) => args[0] === 'query')
    expect(queries).toHaveLength(1)
    expect(queries[0][1]).toMatch(/^HKCU\\Software\\/)
    expect(mocks.shell.writeShortcutLink).toHaveBeenNthCalledWith(1, START_MENU_LNK, 'replace', {
      target: process.execPath,
      args: '--no-sandbox',
      appUserModelId: 'com.moolog.app'
    })
    expect(mocks.shell.writeShortcutLink).toHaveBeenNthCalledWith(2, DESKTOP_LNK, 'replace', {
      target: process.execPath,
      args: '--no-sandbox',
      appUserModelId: 'com.moolog.app'
    })
  })

  it('快捷方式所在目录不存在时跳过创建，不调用写入', async () => {
    mocks.existsSync.mockImplementation((dir: unknown) => dir === DESKTOP)
    selfRegisterInstallInfo()
    await vi.waitFor(() => expect(mocks.shell.writeShortcutLink).toHaveBeenCalledTimes(1))
    expect(mocks.shell.writeShortcutLink).toHaveBeenCalledWith(DESKTOP_LNK, 'replace', expect.any(Object))
  })

  it('已安装版本与当前版本一致时不写注册表也不重写快捷方式', async () => {
    mockReg('0.3.1')
    selfRegisterInstallInfo()
    await vi.waitFor(() => expect(mocks.execFile).toHaveBeenCalledTimes(1))
    expect(mocks.shell.writeShortcutLink).not.toHaveBeenCalled()
  })
})
