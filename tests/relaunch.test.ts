/** 重启参数单测：保留原有启动参数（含开发模式入口路径与用户开关），并确保带 --no-sandbox */
import { describe, expect, it } from 'vitest'
import { relaunchArgs } from '../src/main/services/relaunch'

describe('relaunchArgs 重启参数', () => {
  it('保留开发模式入口路径与其他启动参数，并追加 --no-sandbox', () => {
    expect(relaunchArgs(['electron.exe', '.'])).toEqual(['.', '--no-sandbox'])
    expect(relaunchArgs(['MooLog.exe', '--inspect=9229', '--foo'])).toEqual(['--inspect=9229', '--foo', '--no-sandbox'])
  })

  it('已带 --no-sandbox 时不重复追加，且不修改入参数组', () => {
    const argv = ['MooLog.exe', '--no-sandbox', '--foo']
    const args = relaunchArgs(argv)
    expect(args).toEqual(['--no-sandbox', '--foo'])
    expect(args).not.toBe(argv)
    expect(argv).toEqual(['MooLog.exe', '--no-sandbox', '--foo'])
  })
})
