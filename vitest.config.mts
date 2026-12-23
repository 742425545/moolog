import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * vitest 配置：单测运行于纯 Node 环境，别名与工程一致。
 * pool=threads：用例在同进程线程池内跑（默认 forks 需要子进程，
 * 在限制 spawn 的环境会 EPERM；本工程用例均为纯函数 / 内存库，无需进程隔离）。
 * .mts 后缀：配置用 ESM 语法，避免被按 CommonJS 加载时的告警。
 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    pool: 'threads'
  },
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)) }
  }
})
