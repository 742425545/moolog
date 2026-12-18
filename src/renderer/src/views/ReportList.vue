<script setup lang="ts">
/**
 * 报表列表视图：四类报表复用（route.params.type 切换）。
 * 日报额外显示统计概览条与「日期类型」筛选列。
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Search, Refresh, MagicStick, Download, EditPen, Delete } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, REPORT_TYPES, WEEK_CN, fmtHours, parseDate } from '../config/reports'
import { LEGAL_MONTHLY_OVERTIME } from '@shared/overtime'
import AiGenerateDialog from '../components/AiGenerateDialog.vue'
import TimelineList from '../components/TimelineList.vue'
import SplitList from '../components/SplitList.vue'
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
const appearance = ref<AppearanceSettings>({ theme: 'green', layout: 'sidebar', listStyle: 'table' })

/* ---- 筛选状态 ---- */
const keyword = ref('')
const dayTypeFilter = ref<DayType | ''>('')
/** 筛选日期范围（两个单日期选择器：daterange 双面板的年份视图无法向后翻十年） */
const fromDate = ref('')
const toDate = ref('')

/* ---- 统计概览（仅日报） ---- */
const stats = ref({ count: 0, total: 0, workday: 0, weekendHoliday: 0 })

/** 加载列表数据 */
async function load(): Promise<void> {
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
    items.value = result.items
    total.value = result.total
  } finally {
    loading.value = false
  }
}

/** 加载本月加班统计 */
async function loadStats(): Promise<void> {
  if (!isDaily.value) return
  const now = new Date()
  const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
  stats.value = await window.moolog.report.overtimeStats(ym)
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
  if (result.ok) ElMessage.success(`已导出：${result.message}`)
  else if (result.message !== '已取消') ElMessage.error(result.message)
}
async function onDelete(r: Report): Promise<void> {
  await ElMessageBox.confirm(`确定删除「${r.title}」吗？删除后不可恢复。`, '删除确认', { type: 'warning' })
  await window.moolog.report.remove(r.id)
  ElMessage.success('删除成功')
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
onMounted(() => {
  void window.moolog.settings.getAppearance().then((a) => (appearance.value = a))
  void load()
  void loadStats()
})
</script>

<template>
  <div>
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
      <div class="stat-card warn" :class="{ 'over-line': stats.total > LEGAL_MONTHLY_OVERTIME }">
        <div class="stat-ico">⏰</div>
        <div style="flex: 1; min-width: 0">
          <div class="stat-val">{{ fmtHours(stats.total) }}<small>h</small></div>
          <div class="stat-label">
            {{ stats.total > LEGAL_MONTHLY_OVERTIME
              ? `本月加班已超红线 ${fmtHours(stats.total - LEGAL_MONTHLY_OVERTIME)}h`
              : `本月加班 · 距 36h 红线还有 ${fmtHours(LEGAL_MONTHLY_OVERTIME - stats.total)}h` }}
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
        <el-table-column label="日期" width="168">
          <template #default="{ row }">
            <div style="font-size: 12.5px">
              {{ row.periodStart === row.periodEnd ? row.periodStart : `${row.periodStart.slice(5)} → ${row.periodEnd.slice(5)}` }}
              <span v-if="isDaily" style="font-size: 11px; color: var(--text-muted); margin-left: 4px">周{{ WEEK_CN[parseDate(row.periodStart).getDay()] }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column v-if="isDaily" label="日期类型" width="118">
          <template #default="{ row }">
            <span class="daytype-tag" :class="`daytype-${row.dayType}`"><span class="dot" />{{ DAY_TYPE_LABEL[row.dayType] }}</span>
          </template>
        </el-table-column>
        <el-table-column label="标题" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">
            <el-link :underline="false" style="font-weight: 600; color: var(--text)" @click="openEdit(row)">{{ row.title }}</el-link>
          </template>
        </el-table-column>
        <el-table-column v-if="isDaily" label="工时 / 加班" width="120">
          <template #default="{ row }">
            <span style="font-size: 12px; color: var(--text-secondary)">{{ row.workHours }}h</span>
            <span v-if="row.overtimeHours > 0" class="ot-badge" style="margin-left: 5px">+{{ row.overtimeHours }}h</span>
            <span v-else style="color: var(--text-muted); font-size: 11px; margin-left: 5px">无加班</span>
          </template>
        </el-table-column>
        <el-table-column label="内容摘要" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <span style="color: var(--text-muted); font-size: 12px">{{ row.content.replace(/[#\-*\n]/g, ' ').trim().slice(0, 50) }}</span>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="140" prop="updatedAt" />
        <el-table-column label="操作" :width="isDaily ? 72 : 104" fixed="right" align="center">
          <template #default="{ row }">
            <div class="row-actions">
              <el-tooltip content="编辑" placement="top" :show-after="300">
                <button class="icon-act" aria-label="编辑" @click="openEdit(row)"><el-icon><EditPen /></el-icon></button>
              </el-tooltip>
              <!-- 日报内容短，不提供 Word 导出（周报/月报等总结类保留） -->
              <el-tooltip v-if="!isDaily" content="导出 Word" placement="top" :show-after="300">
                <button class="icon-act" aria-label="导出 Word" @click="onExport(row)"><el-icon><Download /></el-icon></button>
              </el-tooltip>
              <el-tooltip content="删除" placement="top" :show-after="300">
                <button class="icon-act danger" aria-label="删除" @click="onDelete(row)"><el-icon><Delete /></el-icon></button>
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
