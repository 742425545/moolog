<script setup lang="ts">
/**
 * 应用壳：深林绿侧栏（默认）或顶部导航（外观设置 layout 驱动 body[data-layout]）。
 * 「今日日报」按当天是否已有日报决定打开编辑还是新建。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Calendar, DataLine, PieChart, Setting, TrendCharts, Document, Sunny } from '@element-plus/icons-vue'
import { fmtDate } from './config/reports'
import type { AppearanceSettings, ReportType } from '@shared/types'

const route = useRoute()
const router = useRouter()
const appearance = ref<AppearanceSettings>({ theme: 'green', layout: 'sidebar', listStyle: 'table' })

onMounted(async () => {
  appearance.value = await window.moolog.settings.getAppearance()
  document.body.dataset.layout = appearance.value.layout
})

/** 当前激活的列表类型（用于菜单高亮） */
const activeType = computed(() => (route.name === 'list' ? String(route.params.type ?? 'daily') : ''))
const isSettings = computed(() => route.name === 'settings')
const isStats = computed(() => route.name === 'stats')

/** 列表菜单项（与 REPORT_TYPES 对应） */
const menus: Array<{ type: ReportType; label: string; icon: unknown }> = [
  { type: 'daily', label: '日报', icon: Document },
  { type: 'weekly', label: '周报', icon: DataLine },
  { type: 'monthly', label: '月度总结', icon: Calendar },
  { type: 'quarterly', label: '季度总结', icon: PieChart },
  { type: 'halfYearly', label: '半年总结', icon: Sunny },
  { type: 'yearly', label: '年度总结', icon: TrendCharts }
]

/** 今日日报：已写则打开编辑，未写则新建 */
async function goToday(): Promise<void> {
  const todayStr = fmtDate(new Date())
  const page = await window.moolog.report.list({ type: 'daily', fromDate: todayStr, toDate: todayStr, page: 1, pageSize: 1 })
  const id = page.items[0]?.id
  await router.push({ name: 'edit', params: { type: 'daily', id: id ? String(id) : 'new' }, query: id ? {} : { today: '1' } })
}
</script>

<template>
  <div class="app-shell">
    <!-- 顶部导航（layout=topnav 时显示） -->
    <header class="topnav">
      <div class="brand">
        <div class="brand-logo">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4.5 7.5C3 6 3.2 3.8 4.8 3.4 6.4 3 8 4.8 8.2 7" />
            <path d="M19.5 7.5c1.5-1.5 1.3-3.7-.3-4.1-1.6-.4-3.2 1.4-3.4 3.6" />
            <circle cx="12" cy="13" r="7" />
            <ellipse cx="12" cy="16.2" rx="3.8" ry="2.8" />
          </svg>
        </div>
        <div><div class="brand-name">MooLog</div><div class="brand-sub">牛马日志</div></div>
      </div>
      <nav class="topnav-nav">
        <button class="menu-item" @click="goToday"><el-icon><Calendar /></el-icon>今日日报</button>
        <button v-for="m in menus" :key="m.type" class="menu-item" :class="{ active: activeType === m.type }" @click="router.push({ name: 'list', params: { type: m.type } })">
          <el-icon><component :is="m.icon" /></el-icon>{{ m.label }}
        </button>
        <button class="menu-item" :class="{ active: isStats }" @click="router.push('/stats')"><el-icon><TrendCharts /></el-icon>统计面板</button>
        <button class="menu-item" :class="{ active: isSettings }" @click="router.push('/settings')"><el-icon><Setting /></el-icon>设置</button>
      </nav>
    </header>

    <!-- 左侧菜单（默认） -->
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-logo">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <path d="M4.5 7.5C3 6 3.2 3.8 4.8 3.4 6.4 3 8 4.8 8.2 7" />
            <path d="M19.5 7.5c1.5-1.5 1.3-3.7-.3-4.1-1.6-.4-3.2 1.4-3.4 3.6" />
            <circle cx="12" cy="13" r="7" />
            <ellipse cx="12" cy="16.2" rx="3.8" ry="2.8" />
            <circle cx="10.6" cy="16" r=".4" fill="currentColor" />
            <circle cx="13.4" cy="16" r=".4" fill="currentColor" />
            <circle cx="9.3" cy="11.5" r=".5" fill="currentColor" />
            <circle cx="14.7" cy="11.5" r=".5" fill="currentColor" />
          </svg>
        </div>
        <div>
          <div class="brand-name">MooLog</div>
          <div class="brand-sub">牛马日志 · 打工人的日报本</div>
        </div>
      </div>

      <div class="sidebar-motto">
        <strong>认真记录，按时下班。</strong>
        <span>把每一天，过成有迹可循的成长。</span>
      </div>

      <nav class="side-menu">
        <div class="menu-label">快捷</div>
        <button class="menu-item" @click="goToday">
          <el-icon><Calendar /></el-icon>今日日报
        </button>
        <div class="menu-label">工作记录</div>
        <button
          v-for="m in menus"
          :key="m.type"
          class="menu-item"
          :class="{ active: activeType === m.type }"
          @click="router.push({ name: 'list', params: { type: m.type } })"
        >
          <el-icon><component :is="m.icon" /></el-icon>{{ m.label }}
        </button>
        <div class="menu-label">其他</div>
        <button class="menu-item" :class="{ active: isStats }" @click="router.push('/stats')">
          <el-icon><TrendCharts /></el-icon>统计面板
        </button>
        <button class="menu-item" :class="{ active: isSettings }" @click="router.push('/settings')">
          <el-icon><Setting /></el-icon>设置
        </button>
      </nav>

      <div class="sidebar-footer">MooLog v0.1.0 · 本地优先 · 开源</div>
    </aside>

    <main class="main-area">
      <div class="view-wrap">
        <router-view />
      </div>
    </main>
  </div>
</template>
