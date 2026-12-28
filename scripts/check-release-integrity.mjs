// 打包后校验：
// 1) 修复并检查 Windows 产物完整性级别，防止继承工作区 Low 标签导致安装器以低权限运行、安装失败
// 2) 检查顶层安装包的 Authenticode 签名：配置了签名凭据（或 REQUIRE_SIGNED=1）但验签失败时阻止发布
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'win32') process.exit(0)

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = join(root, process.argv[2] || 'release')
const icacls = (args) => execFileSync('icacls', args, { encoding: 'utf8' })

if (!existsSync(outDir)) {
  console.error(`[release-check] 未找到输出目录：${outDir}`)
  process.exit(1)
}

// 收集全部 exe：它们若带 Low 标签，Windows 会以低权限启动
const exes = []
function collectExes(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) collectExes(full)
    else if (name.toLowerCase().endsWith('.exe')) exes.push(full)
  }
}
collectExes(outDir)

// 先把输出目录及子项统一为 Medium，再逐个 exe 显式覆写（目录 /T 不覆盖显式 Low 标签）
icacls([outDir, '/setintegritylevel', '(OI)(CI)M', '/T'])
for (const file of exes) icacls([file, '/setintegritylevel', 'M'])
const bad = exes.filter((file) => /Low Mandatory Level/i.test(icacls([file])))
if (bad.length) {
  console.error('[release-check] 以下文件仍为 Low 完整性级别，禁止发布：\n' + bad.join('\n'))
  process.exit(1)
}

// 顶层安装包（*Setup*.exe）必须存在；逐个检查 Authenticode 签名
const installers = readdirSync(outDir)
  .filter((name) => /setup.*\.exe$/i.test(name))
  .map((name) => join(outDir, name))
if (!installers.length) {
  console.error(`[release-check] 未找到 *Setup*.exe 安装包：${outDir}`)
  process.exit(1)
}
const signingConfigured = Boolean(
  process.env.CSC_LINK || process.env.WIN_CSC_LINK || process.env.CSC_KEY_PASSWORD || process.env.WIN_CSC_KEY_PASSWORD
)
const requireSigned = signingConfigured || process.env.REQUIRE_SIGNED === '1'
const psQuote = (s) => "'" + s.replace(/'/g, "''") + "'"
for (const installer of installers) {
  let status = 'Unknown'
  try {
    status = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-AuthenticodeSignature -LiteralPath ${psQuote(installer)}).Status.ToString()`
      ],
      { encoding: 'utf8' }
    ).trim()
  } catch {
    status = 'Unknown'
  }
  if (status === 'Valid') {
    console.log(`[release-check] 签名有效：${installer}`)
  } else if (requireSigned) {
    console.error(`[release-check] 已要求代码签名但验签失败（${status}）：${installer}`)
    process.exit(1)
  } else {
    console.warn(`[release-check] 安装包未签名（${status}）：从网络下载后 Windows SmartScreen 仍可能提示“更多信息 → 仍要运行”`)
  }
  console.log(`[release-check] 完整性级别正常：${installer}`)
}