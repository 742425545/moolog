import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

/**
 * MooLog 构建配置（electron-vite 三段式）
 * - main：Electron 主进程（数据库 / IPC / AI / 导出）
 * - preload：contextBridge 桥接层
 * - renderer：Vue 3 + Element Plus 界面
 * 说明：better-sqlite3 为原生模块，由 externalizeDepsPlugin 统一外置，不打进产物。
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve(__dirname, 'src/shared') }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: { '@shared': resolve(__dirname, 'src/shared') }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    plugins: [
      vue(),
      // Element Plus 按需引入：模板里的 <el-*> 就地解析为具名导入 + 组件样式，
      // 不再全量注册（app.use(ElementPlus) 会把整个组件库打进首屏包）。
      // 命令式 API（ElMessage / ElMessageBox）与 v-loading 指令在 main.ts 手动引入。
      Components({
        resolvers: [ElementPlusResolver({ importStyle: 'css' })],
        // 自有组件全部显式 import，不走目录扫描
        dirs: [],
        // dts 路径相对 vite renderer root（src/renderer）解析
        dts: 'src/components.d.ts'
      })
    ],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src/renderer/src'),
        '@shared': resolve(__dirname, 'src/shared')
      }
    }
  }
})
