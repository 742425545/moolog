import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

/** vitest 配置：单测运行于纯 Node 环境，别名与工程一致 */
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  },
  resolve: {
    alias: { '@shared': resolve(__dirname, 'src/shared') }
  }
})
