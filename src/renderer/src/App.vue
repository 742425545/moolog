<script setup lang="ts">
/**
 * 应用壳：深林绿侧栏（默认）或顶部导航（外观设置 layout 驱动 body[data-layout]，
 * 主题与布局在 main.ts 挂载前已应用）。
 * 菜单结构：顶部「写日报」「日报」（主行动 + 全部日报），中间「汇报」组
 * （由日报汇总生成的周期报告 + 专题总结），底部「加班统计」「设置」。
 */
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Calendar, DataLine, PieChart, Setting, TrendCharts, Document, Sunny, EditPen, Trophy, Collection } from '@element-plus/icons-vue'
import { ElConfigProvider } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import CowMark from './components/CowMark.vue'
import { REPORT_TYPES, fmtDate } from './config/reports'
import { version } from '../../../package.json'
import type { ReportType } from '@shared/types'

const route = useRoute()
const router = useRouter()

/** 当前激活的列表类型（用于菜单高亮） */
const activeType = computed(() => (route.name === 'list' ? String(route.params.type ?? 'daily') : ''))
/** keep-alive 缓存的视图：返回时保住页码 / 筛选 / 当前标签页；数据新鲜度由各视图的 onActivated 刷新兜底 */
const CACHED_VIEWS = ['ReportList', 'StatsView', 'SettingsView']
/** 正在写 / 编辑日报时高亮「写日报」（动作入口），而不是「日报」列表 */
const isWritingDaily = computed(() => route.name === 'edit' && route.params.type === 'daily')
const isSettings = computed(() => route.name === 'settings')
const isStats = computed(() => route.name === 'stats')

/** 「汇报」组：周期报告（周报 → 年报）+ 专题总结；名称统一取自 REPORT_TYPES */
const reports: Array<{ type: ReportType; icon: unknown }> = [
  { type: 'weekly', icon: DataLine },
  { type: 'monthly', icon: Calendar },
  { type: 'quarterly', icon: PieChart },
  { type: 'halfYearly', icon: Sunny },
  { type: 'yearly', icon: Trophy },
  { type: 'custom', icon: Collection }
]

function goList(type: ReportType): void {
  void router.push({ name: 'list', params: { type } })
}

/** 写日报：当天已有日报则打开编辑，未写则新建 */
async function goToday(): Promise<void> {
  const todayStr = fmtDate(new Date())
  const page = await window.moolog.report.list({ type: 'daily', fromDate: todayStr, toDate: todayStr, page: 1, pageSize: 1 })
  const id = page.items[0]?.id
  await router.push({ name: 'edit', params: { type: 'daily', id: id ? String(id) : 'new' }, query: id ? {} : { today: '1' } })
}
</script>

<template>
  <!-- ElConfigProvider 无包装 DOM（renderSlot 直出插槽）；中文 locale 覆盖模板组件
       （日期面板月份 / 星期名等），命令式 ElMessage / ElMessageBox 经模块级 globalConfig 回退同样生效 -->
  <el-config-provider :locale="zhCn">
  <div class="app-shell">
    <!-- 顶部导航（layout=topnav 时显示；「汇报」分组标题在此布局下隐藏，故每项名称都需自解释） -->
    <header class="topnav">
      <div class="brand">
        <div class="brand-logo"><CowMark /></div>
        <div><div class="brand-name">MooLog</div><div class="brand-sub">牛马日志</div></div>
      </div>
      <nav class="topnav-nav">
        <button class="menu-item" :class="{ active: isWritingDaily }" @click="goToday"><el-icon><EditPen /></el-icon>写日报</button>
        <button class="menu-item" :class="{ active: activeType === 'daily' }" @click="goList('daily')"><el-icon><Document /></el-icon>日报</button>
        <div class="menu-group">
          <div class="menu-label">汇报</div>
          <button v-for="m in reports" :key="m.type" class="menu-item" :class="{ active: activeType === m.type }" @click="goList(m.type)">
            <el-icon><component :is="m.icon" /></el-icon>{{ REPORT_TYPES[m.type].label }}
          </button>
        </div>
        <button class="menu-item" :class="{ active: isStats }" @click="router.push('/stats')"><el-icon><TrendCharts /></el-icon>加班统计</button>
        <button class="menu-item" :class="{ active: isSettings }" @click="router.push('/settings')"><el-icon><Setting /></el-icon>设置</button>
      </nav>
    </header>

    <!-- 左侧菜单（默认） -->
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-logo"><CowMark /></div>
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
        <button class="menu-item" :class="{ active: isWritingDaily }" @click="goToday">
          <el-icon><EditPen /></el-icon>写日报
        </button>
        <button class="menu-item" :class="{ active: activeType === 'daily' }" @click="goList('daily')">
          <el-icon><Document /></el-icon>日报
        </button>
        <div class="menu-group">
          <div class="menu-label">汇报</div>
          <button
            v-for="m in reports"
            :key="m.type"
            class="menu-item"
            :class="{ active: activeType === m.type }"
            @click="goList(m.type)"
          >
            <el-icon><component :is="m.icon" /></el-icon>{{ REPORT_TYPES[m.type].label }}
          </button>
        </div>
        <button class="menu-item" :class="{ active: isStats }" @click="router.push('/stats')">
          <el-icon><TrendCharts /></el-icon>加班统计
        </button>
        <button class="menu-item" :class="{ active: isSettings }" @click="router.push('/settings')">
          <el-icon><Setting /></el-icon>设置
        </button>
      </nav>

      <div class="sidebar-footer">MooLog v{{ version }} · 本地优先 · 开源</div>
    </aside>

    <main class="main-area">
      <div class="view-wrap">
        <router-view v-slot="{ Component }">
          <keep-alive :include="CACHED_VIEWS">
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </div>
    </main>
  </div>
  </el-config-provider>
</template>
