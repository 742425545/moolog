import { createApp } from 'vue'
import { ElMessage, ElLoading } from 'element-plus'
// 按需引入补充：ElMessage / ElMessageBox 是命令式 API（不经模板），v-loading 是指令，
// unplugin-vue-components 看不到它们，组件样式在此手动引入（JS 经命名导入按需打包）。
// 深色主题无需 dark/css-vars.css：应用从未设置 html.dark，EP 外观一直由 theme.css 桥接
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import 'element-plus/es/components/loading/style/css'
import App from './App.vue'
import router from './router'
import './styles/theme.css'

/** 渲染进程入口：注册 v-loading 指令与路由；中文 locale 由 App.vue 的 ElConfigProvider 提供；主题先于挂载应用（首屏不闪错色） */
async function bootstrap(): Promise<void> {
  const app = createApp(App)
  // 全局兜底：未捕获的渲染层错误给出可见反馈，而不是界面静默失败
  app.config.errorHandler = (err) => {
    console.error(err)
    ElMessage.error(`界面异常：${(err as Error)?.message ?? String(err)}`)
  }
  app.use(ElLoading) // v-loading（表格加载态）；ElLoading.install 只注册该指令与 $loading
  app.use(router)
  // 外观持久化在主进程 settings 表；挂载前取一次（theme.css 的 :root 已是默认绿，此处按用户设置校正）
  try {
    const appearance = await window.moolog.settings.get('appearance')
    document.documentElement.dataset.theme = appearance.theme
    document.body.dataset.layout = appearance.layout
  } catch {
    document.documentElement.dataset.theme = 'green'
  }
  app.mount('#app')
}

void bootstrap()
