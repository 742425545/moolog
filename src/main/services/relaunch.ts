/**
 * 重启应用的参数（纯函数，便于单测）：
 * app.relaunch 会用传入参数完全替换原启动参数，因此必须保留 process.argv[1:]——
 * 开发模式下其中包含 electron-vite 的入口路径（如 `.`），丢掉后重启无法打开本应用；
 * 同时确保带 --no-sandbox（见 preboot.ts：部分 Windows 环境需关闭 Chromium 沙箱）。
 */
export function relaunchArgs(argv: readonly string[] = process.argv): string[] {
  const args = argv.slice(1)
  return args.includes('--no-sandbox') ? [...args] : [...args, '--no-sandbox']
}
