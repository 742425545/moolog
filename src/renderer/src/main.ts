import { createApp } from 'vue'
import ElementPlus, { ElMessage } from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import App from './App.vue'
import router from './router'
import './styles/theme.css'

/** 渲染进程入口：注册 Element Plus（中文）与路由；主题先于挂载应用（首屏不闪错色） */
async function bootstrap(): Promise<void> {
  const app = createApp(App)
  // 全局兜底：未捕获的渲染层错误给出可见反馈，而不是界面静默失败
  app.config.errorHandler = (err) => {
    console.error(err)
    ElMessage.error(`界面异常：${(err as Error)?.message ?? String(err)}`)
  }
  app.use(ElementPlus, { locale: zhCn })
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
