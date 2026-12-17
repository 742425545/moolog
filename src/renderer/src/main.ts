import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import App from './App.vue'
import router from './router'
import './styles/theme.css'

/** 渲染进程入口：注册 Element Plus（中文）与路由，并按持久化设置应用主题 */
async function bootstrap(): Promise<void> {
  const app = createApp(App)
  app.use(ElementPlus, { locale: zhCn })
  app.use(router)
  app.mount('#app')
  // 主题尽早应用，避免闪白：外观设置持久化在主进程 settings 表
  try {
    const appearance = await window.moolog.settings.getAppearance()
    document.body.dataset.theme = appearance.theme
  } catch {
    document.body.dataset.theme = 'green'
  }
}

void bootstrap()
