<script setup lang="ts">
/**
 * 报表列表视图：各类型报表复用（route.params.type 切换）。
 * 日报额外显示统计概览条与「日期类型」筛选列。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, Refresh, MagicStick, Download, EditPen, Delete } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, REPORT_TYPES, WEEK_CN, fmtHours, parseDate } from '../config/reports'
import { summarize } from '@shared/text'
import { LEGAL_MONTHLY_OVERTIME } from '@shared/overtime'
import { DEFAULT_SETTINGS } from '@shared/settings'
import AiGenerateDialog from '../components/AiGenerateDialog.vue'
import TimelineList from '../components/TimelineList.vue'
import SplitList from '../components/SplitList.vue'
import { useActivateRefresh } from '../composables/useActivateRefresh'
import type { AppearanceSettings, DayType, Report, ReportType } from '@shared/types'

const route = useRoute()
const router = useRouter()

const type = computed<ReportType>(() => {
  const t = String(route.params.type) as ReportType
  return REPORT_TYPES[t] ? t : 'daily'
})
const meta = computed(() => REPORT_TYPES[type.value])
const isDaily = computed(() => type.value === 'daily')

/* ---- 列表状态 ---- */
const loading = ref(false)
const items = ref<Report[]>([])
const total = ref(0)
const page = ref(1)
const pageSize = ref(10)
/** 双栏模式选中项 */
const selectedId = ref<number | null>(null)
/** 外观设置（列表风格 table/timeline/split） */
const appearance = ref<AppearanceSettings>({ ...DEFAULT_SETTINGS.appearance })

/* ---- 筛选状态 ---- */
const keyword = ref('')
const dayTypeFilter = ref<DayType | ''>('')
/** 筛选日期范围（两个单日期选择器：daterange 双面板的年份视图无法向后翻十年） */
const fromDate = ref('')
const toDate = ref('')

/* ---- 统计概览（仅日报） ---- */
const stats = ref({ count: 0, total: 0, workday: 0, weekendHoliday: 0 })
/** 本月加班是否超过法定红线 */
const overLine = computed(() => stats.value.total > LEGAL_MONTHLY_OVERTIME)

/* ---- 响应式：窄窗口（≤1100）表格放不下「内容摘要」列，隐藏它保住标题列 ---- */
const narrowQuery = window.matchMedia('(max-width: 1100px)')
const isNarrow = ref(narrowQuery.matches)
const onNarrowChange = (e: MediaQueryListEvent): void => { isNarrow.value = e.matches }

/** 列表请求序号：快速翻页 / 连续切筛选时只认最后一次请求的结果（防旧响应乱序覆盖） */
let loadSeq = 0

/** 加载列表数据 */
async function load(): Promise<void> {
  const seq = ++loadSeq
  loading.value = true
  try {
    const q = {
      type: type.value,
      keyword: keyword.value || undefined,
      dayType: isDaily.value ? dayTypeFilter.value || undefined : undefined,
      fromDate: fromDate.value || undefined,
      toDate: toDate.value || undefined,
      page: page.value,
      pageSize: pageSize.value
    }
    const result = await window.moolog.report.list(q)
    if (seq !== loadSeq) return // 已有更新的请求在途，丢弃本次结果
    items.value = result.items
    total.value = result.total
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/** 统计请求序号（同上防乱序） */
let statsSeq = 0

/** 加载本月加班统计 */
async function loadStats(): Promise<void> {
  if (!isDaily.value) return
  const seq = ++statsSeq
  const now = new Date()
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  const s = await window.moolog.report.overtimeStats(ym)
  if (seq === statsSeq) stats.value = s
}

/* ---- 操作 ---- */
function onSearch(): void {
  page.value = 1
  void load()
}
function onReset(): void {
  keyword.value = ''
  dayTypeFilter.value = ''
  fromDate.value = ''
  toDate.value = ''
  onSearch()
}
function openEdit(r: Report): void {
  void router.push({ name: 'edit', params: { type: type.value, id: String(r.id) } })
}
function openCreate(): void {
  void router.push({ name: 'edit', params: { type: type.value, id: 'new' } })
}
async function onExport(r: Report): Promise<void> {
  const result = await window.moolog.exportWord(r.id)
  if (result.ok) ElMessage.success(`已导出：${result.value}`)
  else if (!result.canceled) ElMessage.error(result.error)
}
async function onDelete(r: Report): Promise<void> {
  // 确认框「取消」是 reject，必须就地接住，否则会被全局错误处理当成异常弹红字；
  // 按钮文案显式指定（不依赖组件库 locale）
  try {
    await ElMessageBox.confirm(`确定删除「${r.title}」吗？删除后不可恢复。`, '删除确认', {
      type: 'warning',
      confirmButtonText: '删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  await window.moolog.report.remove(r.id)
  ElMessage.success('删除成功')
  // 删的是当前页最后一条且不在首页：回退一页，避免停在空页
  if (items.value.length === 1 && page.value > 1) page.value -= 1
  void load()
  void loadStats()
}

/* ---- AI 弹窗 ---- */
const aiVisible = ref(false)
function onAdopted(): void {
  aiVisible.value = false
  void load()
}

/* ---- 生命周期与路由变化 ---- */
watch(type, () => {
  page.value = 1
  keyword.value = ''
  dayTypeFilter.value = ''
  fromDate.value = ''
  toDate.value = ''
  void load()
  void loadStats()
})
/** 首次挂载与 keep-alive 回到本页共用的刷新：外观（列表风格可能在设置页改过）+ 列表 + 本月统计 */
function refresh(): void {
  void window.moolog.settings.get('appearance').then((a) => (appearance.value = a))
  void load()
  void loadStats()
}
onMounted(() => {
  narrowQuery.addEventListener('change', onNarrowChange)
  refresh()
})
useActivateRefresh(refresh)
onBeforeUnmount(() => narrowQuery.removeEventListener('change', onNarrowChange))
</script>

<template>
  <div :class="{ 'is-daily': isDaily }">
    <header class="page-head">
      <div>
        <div class="page-kicker">{{ meta.kicker }}</div>
        <h2>{{ meta.label }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div style="display: flex; gap: 9px">
        <el-button :icon="MagicStick" type="primary" plain @click="aiVisible = true">{{ isDaily ? 'AI 帮写日报' : `AI 生成${meta.label}` }}</el-button>
        <el-button :icon="Plus" type="primary" @click="openCreate">新建{{ meta.label }}</el-button>
      </div>
    </header>

    <!-- 统计概览条（仅日报） -->
    <div v-if="isDaily" class="stats-bar">
      <div class="stat-card"><div class="stat-ico">📄</div><div><div class="stat-val">{{ stats.count }}<small>篇</small></div><div class="stat-label">本月日报</div></div></div>
      <div class="stat-card warn" :class="{ 'over-line': overLine }">
        <div class="stat-ico">⏰</div>
        <div style="flex: 1; min-width: 0">
          <div class="stat-val">{{ fmtHours(stats.total) }}<small>h</small></div>
          <div class="stat-label">本月加班</div>
          <div class="stat-sub" :class="{ over: overLine }">
            {{ overLine ? `已超 36h 红线 ${fmtHours(stats.total - LEGAL_MONTHLY_OVERTIME)}h` : `距 36h 红线还有 ${fmtHours(LEGAL_MONTHLY_OVERTIME - stats.total)}h` }}
          </div>
          <div class="stat-progress"><i :style="{ width: Math.min(100, (stats.total / LEGAL_MONTHLY_OVERTIME) * 100) + '%' }" /></div>
        </div>
      </div>
      <div class="stat-card"><div class="stat-ico">📅</div><div><div class="stat-val">{{ fmtHours(stats.workday) }}<small>h</small></div><div class="stat-label">工作日加班</div></div></div>
      <div class="stat-card"><div class="stat-ico">🐂</div><div><div class="stat-val">{{ fmtHours(stats.weekendHoliday) }}<small>h</small></div><div class="stat-label">休息日/节假日加班</div></div></div>
    </div>

    <!-- 筛选栏 -->
    <el-card shadow="never" style="margin-bottom: 14px; border-radius: 14px">
      <div style="display: flex; flex-wrap: wrap; gap: 10px; align-items: center">
        <el-input
          v-model="keyword"
          placeholder="搜索标题或正文"
          :prefix-icon="Search"
          clearable
          style="width: 236px"
          @keyup.enter="onSearch"
          @clear="onSearch"
        />
        <el-select v-if="isDaily" v-model="dayTypeFilter" placeholder="全部类型" clearable style="width: 128px" @change="onSearch">
          <el-option label="工作日" value="workday" />
          <el-option label="休息日" value="weekend" />
          <el-option label="法定节假日" value="holiday" />
        </el-select>
        <el-date-picker
          v-model="fromDate"
          type="date"
          value-format="YYYY-MM-DD"
          placeholder="开始日期"
          style="width: 148px"
          @change="onSearch"
        />
        <span style="color: var(--text-muted)">→</span>
        <el-date-picker
          v-model="toDate"
          type="date"
          value-format="YYYY-MM-DD"
          placeholder="结束日期"
          style="width: 148px"
          @change="onSearch"
        />
        <el-button type="primary" :icon="Search" @click="onSearch">查询</el-button>
        <el-button :icon="Refresh" @click="onReset">重置</el-button>
      </div>
    </el-card>

    <!-- 列表内容：按外观「列表风格」渲染（table / timeline / split） -->
    <template v-if="appearance.listStyle === 'table'">
    <el-card shadow="never" style="border-radius: 14px; overflow: visible">
      <el-table :data="items" v-loading="loading" style="width: 100%">
        <!-- 列宽按默认窗口 1280 设计：日报页隐藏「更新时间」（与日期列重复），把宽度让给标题 -->
        <el-table-column label="日期" width="140">
          <template #default="{ row }">
            <div style="font-size: 12.5px">
              {{ row.periodStart === row.periodEnd ? row.periodStart : `${row.periodStart.slice(5)} → ${row.periodEnd.slice(5)}` }}
              <span v-if="isDaily" style="font-size: 11px; color: var(--text-muted); margin-left: 4px">周{{ WEEK_CN[parseDate(row.periodStart).getDay()] }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column v-if="isDaily" label="日期类型" width="112">
          <template #default="{ row }">
            <span class="daytype-tag" :class="`daytype-${row.dayType}`"><span class="dot" />{{ DAY_TYPE_LABEL[row.dayType as DayType] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="标题" min-width="240" show-overflow-tooltip>
          <template #default="{ row }">
            <el-link :underline="false" style="font-weight: 600; color: var(--text)" @click="openEdit(row as Report)">{{ row.title }}</el-link>
            <span v-if="row.aiAssisted" class="ai-tag" title="初稿由 AI 辅助生成">✨ AI</span>
          </template>
        </el-table-column>
        <el-table-column v-if="isDaily" label="工时 / 加班" width="120">
          <template #default="{ row }">
            <span style="font-size: 12px; color: var(--text-secondary)">{{ row.workHours }}h</span>
            <span v-if="row.overtimeHours > 0" class="ot-badge" style="margin-left: 5px">+{{ row.overtimeHours }}h</span>
            <span v-else style="color: var(--text-muted); font-size: 11px; margin-left: 5px">无加班</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!isNarrow" label="内容摘要" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <span style="color: var(--text-muted); font-size: 12px">{{ summarize(row.content, 50) }}</span>
          </template>
        </el-table-column>
        <el-table-column v-if="!isDaily" label="更新时间" width="150" prop="updatedAt" />
        <el-table-column label="操作" :width="isDaily ? 72 : 104" fixed="right" align="center">
          <template #default="{ row }">
            <div class="row-actions">
              <el-tooltip content="编辑" placement="top" :show-after="300">
                <button class="icon-act" aria-label="编辑" @click="openEdit(row as Report)"><el-icon><EditPen /></el-icon></button>
              </el-tooltip>
              <!-- 日报内容短，不提供 Word 导出（周报/月报等总结类保留） -->
              <el-tooltip v-if="!isDaily" content="导出 Word" placement="top" :show-after="300">
                <button class="icon-act" aria-label="导出 Word" @click="onExport(row as Report)"><el-icon><Download /></el-icon></button>
              </el-tooltip>
              <el-tooltip content="删除" placement="top" :show-after="300">
                <button class="icon-act danger" aria-label="删除" @click="onDelete(row as Report)"><el-icon><Delete /></el-icon></button>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty :description="`暂无${meta.label}，点击右上角「新建或 AI 生成${meta.label}」开始`" :image-size="72" />
        </template>
      </el-table>
    </el-card>
    </template>

    <TimelineList
      v-else-if="appearance.listStyle === 'timeline'"
      :items="items"
      :type="type"
      @open="openEdit"
      @export="onExport"
      @delete="onDelete"
    />
    <SplitList
      v-else
      v-model:selected-id="selectedId"
      :items="items"
      :type="type"
      @open="openEdit"
      @export="onExport"
      @delete="onDelete"
    />

    <!-- 分页条：三种列表风格共用（table 卡片外独立托盘） -->
    <div class="pager-bar">
      <span class="pager-hint">
        <template v-if="isDaily">🐄 已放牧 <b>{{ total }}</b> 天</template>
        <template v-else>共 <b>{{ total }}</b> 篇{{ meta.label }}</template>
      </span>
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="prev, pager, next, sizes"
        @current-change="load"
        @size-change="onSearch"
      />
    </div>

    <!-- AI 生成对话框（日报=手动素材帮写；总结类=汇总库内日报） -->
    <AiGenerateDialog v-model="aiVisible" :type="type" @adopted="onAdopted" />
  </div>
</template>
