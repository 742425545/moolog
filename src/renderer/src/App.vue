<script setup lang="ts">
/**
 * 应用壳：深林绿侧栏（默认）或顶部导航（外观设置 layout 驱动 body[data-layout]，
 * 主题与布局在 main.ts 挂载前已应用）。
 * 菜单结构：顶部「写日报」「日报」（主行动 + 全部日报），中间「汇报」组
 * （由日报汇总生成的周期报告 + 专题总结），底部「加班统计」「设置」。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Calendar, DataLine, PieChart, Setting, TrendCharts, Document, Sunny, EditPen, Trophy, Collection, Plus, Search } from '@element-plus/icons-vue'
import { ElConfigProvider, ElMessage } from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import CowMark from './components/CowMark.vue'
import SearchDialog from './components/SearchDialog.vue'
import { REPORT_TYPES, fmtDate, yesterdayLabel, yesterdayStr } from './config/reports'
import { version } from '../../../package.json'
import type { NavigateEvent, ReportType } from '@shared/types'
import { scratchTextOnDate, type ScratchItem } from '@shared/scratch'

const route = useRoute()
const router = useRouter()
const mainArea = ref<HTMLElement | null>(null)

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

/** 写日报：当天已有日报则打开编辑，未写则新建（可带日期参数用于「补昨天」与日历点选） */
async function openDaily(dateStr?: string): Promise<void> {
  const target = dateStr || fmtDate(new Date())
  const page = await window.moolog.report.list({ type: 'daily', fromDate: target, toDate: target, page: 1, pageSize: 1 })
  const id = page.items[0]?.id
  await router.push({
    name: 'edit',
    params: { type: 'daily', id: id ? String(id) : 'new' },
    query: id ? {} : { today: target === fmtDate(new Date()) ? '1' : undefined, date: target }
  })
}
function goToday(): void {
  void openDaily()
}

/** 托盘 / 通知 / 全局快捷键触发（主进程 → 渲染层）：今日日报、速记、设置、托盘提示 */
function handleNavigate(event: NavigateEvent): void {
  if (event.action === 'open-today') void openDaily()
  else if (event.action === 'open-settings') {
    const query = event.tab ? { tab: event.tab } : {}
    void router.push({ name: 'settings', query })
  } else if (event.action === 'open-scratch') {
    // 打开始速记：用内联弹层（避免新增复杂路由，可随时写不必离开当前页）
    scratchVisible.value = true
    void loadScratch()
  } else if (event.action === 'close-to-tray-hint') {
    ElMessage.info('MooLog 已最小化到系统托盘，下班提醒继续工作；完全退出请在托盘图标右键「退出 MooLog」')
  }
}

/* ---- 速记：随手记下今天的痕迹（存 localStorage，写日报或 AI 帮写时一键带入） ---- */
const SCRATCH_KEY = 'moolog:scratch'
const scratchVisible = ref(false)
const scratchText = ref('')
const scratchItems = ref<ScratchItem[]>([])
function loadScratch(): void {
  try {
    scratchItems.value = JSON.parse(localStorage.getItem(SCRATCH_KEY) || '[]') as ScratchItem[]
  } catch {
    scratchItems.value = []
  }
}
function persistScratch(): void {
  localStorage.setItem(SCRATCH_KEY, JSON.stringify(scratchItems.value))
}
function addScratch(): void {
  const text = scratchText.value.trim()
  if (!text) return
  const now = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  scratchItems.value.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    text,
    at: `${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`,
    date: fmtDate(now)
  })
  scratchText.value = ''
  persistScratch()
}
function removeScratch(id: string): void {
  scratchItems.value = scratchItems.value.filter((i) => i.id !== id)
  persistScratch()
}
function clearScratch(): void {
  scratchItems.value = []
  persistScratch()
}
function scratchPlainText(): string {
  return scratchItems.value.map((i) => i.text).join('\n')
}
async function copyScratch(): Promise<void> {
  if (!scratchItems.value.length) return
  try {
    await window.moolog.app.copyText(scratchPlainText())
    ElMessage.success('已复制速记内容')
  } catch {
    ElMessage.error('复制失败，请稍后重试')
  }
}
async function scratchToDaily(): Promise<void> {
  if (!scratchItems.value.length) return
  const today = fmtDate(new Date())
  const todayText = scratchTextOnDate(scratchItems.value, today)
  if (!todayText) return void ElMessage.info('今天还没有速记')
  const page = await window.moolog.report.list({ type: 'daily', fromDate: today, toDate: today, page: 1, pageSize: 1 })
  const existing = page.items[0]
  scratchVisible.value = false
  if (existing) {
    // 已有今日日报：直接打开编辑页，把速记作为待插入素材经路由 state 传入
    await router.push({ name: 'edit', params: { type: 'daily', id: String(existing.id) }, state: { moologScratch: todayText } })
  } else {
    await router.push({
      name: 'edit',
      params: { type: 'daily', id: 'new' },
      query: { today: '1' },
      state: { moologScratch: todayText }
    })
  }
}

/* ---- 全局搜索（Ctrl+K） ---- */
const searchVisible = ref(false)
const ONBOARDING_KEY = 'moolog:onboardingDismissed'
const onboardingVisible = ref(localStorage.getItem(ONBOARDING_KEY) !== '1')
function dismissOnboarding(): void {
  onboardingVisible.value = false
  localStorage.setItem(ONBOARDING_KEY, '1')
}
async function onboardingGo(path: string): Promise<void> {
  dismissOnboarding()
  await router.push(path)
}

/* ---- 首次引导：没有任何报表时显示一次（欢迎 + 上手 3 步 + 数据边界说明） ---- */
const hasAnyReport = ref(true)
async function checkFirstUse(): Promise<void> {
  if (localStorage.getItem(ONBOARDING_KEY) === '1') return
  try {
    // 任一类型已有报表就不再展示引导
    const types = Object.keys(REPORT_TYPES) as ReportType[]
    const pages = await Promise.all(types.map((t) => window.moolog.report.list({ type: t, page: 1, pageSize: 1 })))
    if (pages.some((p) => p.total > 0)) {
      dismissOnboarding()
      return
    }
    hasAnyReport.value = false
  } catch {
    hasAnyReport.value = true
  }
}

/** 切页后回到顶部，并复查首次引导（写入首篇日报后立即收起，无需等下次启动） */
watch(
  () => route.fullPath,
  async () => {
    await nextTick()
    mainArea.value?.scrollTo(0, 0)
    if (onboardingVisible.value) void checkFirstUse()
  }
)

let unsubscribeNavigate: (() => void) | null = null
onMounted(() => {
  unsubscribeNavigate = window.moolog.app.onNavigate(handleNavigate)
  void loadScratch()
  void checkFirstUse()
})
onBeforeUnmount(() => {
  unsubscribeNavigate?.()
})

/** 侧栏分组：写日报主按钮 + 日报 / 汇报组 / 加班统计 / 设置 */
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
        <button class="menu-item primary-action" :class="{ active: isWritingDaily }" @click="goToday"><el-icon><EditPen /></el-icon>写日报</button>
        <button class="menu-item" :class="{ active: activeType === 'daily' }" @click="goList('daily')"><el-icon><Document /></el-icon>日报</button>
        <div class="menu-group">
          <div class="menu-label">汇报</div>
          <button v-for="m in reports" :key="m.type" class="menu-item" :class="{ active: activeType === m.type }" @click="goList(m.type)">
            <el-icon><component :is="m.icon" /></el-icon>{{ REPORT_TYPES[m.type].label }}
          </button>
        </div>
        <button class="menu-item" :class="{ active: isStats }" @click="router.push('/stats')"><el-icon><TrendCharts /></el-icon>加班统计</button>
        <button class="menu-item" @click="searchVisible = true"><el-icon><Search /></el-icon>搜索 <span class="menu-hint">Ctrl+K</span></button>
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
        <!-- 主行动：写今日日报，另有「补昨天」轻入口 -->
        <div class="primary-write-row">
          <button class="menu-item primary-action" :class="{ active: isWritingDaily }" @click="goToday">
            <el-icon><EditPen /></el-icon>写日报
          </button>
        </div>
        <div class="secondary-write-row">
          <button class="menu-item subtle-action" @click="openDaily(yesterdayStr())">
            <el-icon><Plus /></el-icon>补昨天（{{ yesterdayLabel() }}）
          </button>
        </div>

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
        <button class="menu-item" @click="searchVisible = true">
          <el-icon><Search /></el-icon>搜索 <span class="sidebar-hint">Ctrl+K</span>
        </button>
        <button class="menu-item" :class="{ active: isSettings }" @click="router.push('/settings')">
          <el-icon><Setting /></el-icon>设置
        </button>
      </nav>

      <div class="sidebar-footer">MooLog v{{ version }} · 本地优先 · 开源</div>
    </aside>

    <main ref="mainArea" class="main-area">
      <div class="view-wrap">
        <!-- 首次使用引导：空库欢迎 + 3 步上手 + 数据边界说明（可关闭，之后不再打扰） -->
        <section v-if="onboardingVisible && !hasAnyReport" class="onboarding">
          <div class="onboarding-main">
            <div class="onboarding-kicker">欢迎使用 MooLog</div>
            <h3>给认真工作的普通人，一本真正属于自己的工作日志。</h3>
            <p>数据只存在这台电脑上（SQLite 单文件），不用注册账号；AI 是可选的，不用也不影响记录、统计和导出。</p>
            <ol class="onboarding-steps">
              <li><b>写今天的第一篇日报</b> —— 标题、工时、正文，30 秒就能记完</li>
              <li><b>（可选）配置 AI</b> —— 在设置里选择常用服务商预设或「自定义」协议/地址/模型并填入密钥，日报和总结类可一键生成初稿</li>
              <li><b>打开下班提醒</b> —— 到点还没写日报会弹系统通知；关窗口会缩到托盘继续提醒</li>
            </ol>
          </div>
          <div class="onboarding-actions">
            <el-button type="primary" @click="onboardingGo('/edit/daily/new?today=1')">写第一篇日报</el-button>
            <el-button plain @click="onboardingGo('/settings?tab=ai')">配置 AI</el-button>
            <el-button text @click="onboardingGo('/settings?tab=daily')">打开下班提醒</el-button>
            <button class="onboarding-close" aria-label="关闭引导" @click="dismissOnboarding">×</button>
          </div>
        </section>

        <router-view v-slot="{ Component }">
          <keep-alive :include="CACHED_VIEWS">
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </div>
    </main>

    <!-- 速记弹层（托盘 / 全局快捷键 / 侧栏速记） -->
    <el-dialog v-model="scratchVisible" title="🐄 随手速记" width="520px">
      <p class="scratch-tip">把今天的痕迹随手记下来——Git 提交、会议要点、做完的事。写日报或 AI 帮写时可一键带入，不用等到晚上回忆。</p>
      <el-input
        v-model="scratchText"
        type="textarea"
        :rows="3"
        placeholder="记一条（Ctrl+Enter 提交）"
        @keydown.ctrl.enter.prevent="addScratch"
      />
      <div style="display: flex; justify-content: flex-end; margin-top: 8px">
        <el-button type="primary" size="small" :disabled="!scratchText.trim()" @click="addScratch">添加</el-button>
      </div>
      <div v-if="scratchItems.length" class="scratch-list">
        <div v-for="i in scratchItems" :key="i.id" class="scratch-item">
          <div class="scratch-item-main">
            <span class="scratch-item-text">{{ i.text }}</span>
            <span class="scratch-item-at">{{ i.at }}</span>
          </div>
          <button class="icon-act danger" aria-label="删除速记" @click="removeScratch(i.id)">×</button>
        </div>
      </div>
      <div v-else class="scratch-empty">还没有速记。想到什么记什么，两秒一条。</div>
      <template #footer>
        <el-button v-if="scratchItems.length" text type="danger" @click="clearScratch">清空</el-button>
        <el-button :disabled="!scratchItems.length" @click="copyScratch">复制全部</el-button>
        <el-button type="primary" :disabled="!scratchTextOnDate(scratchItems, fmtDate(new Date()))" @click="scratchToDaily">带入今日日报</el-button>
      </template>
    </el-dialog>

    <!-- 全局搜索（Ctrl+K） -->
    <SearchDialog v-model="searchVisible" />
  </div>
  </el-config-provider>
</template>

<style scoped>
/* 速记弹层（主行动按钮样式统一在 theme.css 的 .menu-item.primary-action） */
.scratch-tip { font-size: 12px; color: var(--text-muted); margin: 0 0 10px; line-height: 1.6 }
.scratch-list { margin-top: 12px; max-height: 240px; overflow-y: auto; border-top: 1px dashed var(--border-light); }
.scratch-item {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
  padding: 8px 2px; border-bottom: 1px dashed var(--border-light);
}
.scratch-item-main { display: flex; flex-direction: column; gap: 2px; min-width: 0 }
.scratch-item-text { font-size: 13px; color: var(--text); white-space: pre-wrap; word-break: break-word }
.scratch-item-at { font-size: 11px; color: var(--text-muted) }
.scratch-empty { margin-top: 12px; font-size: 12px; color: var(--text-muted); text-align: center; padding: 12px 0 }
</style>
