<script setup lang="ts">
/**
 * 统计面板：时间范围快捷项 + 汇总卡片 + 按月堆叠柱状图（纯 CSS）+ 明细表。
 * 折算加班费 = Σ(分桶时长 × 倍率) × 时薪；时薪未设置（0）时提示去设置页配置。
 */
import { computed, onMounted, ref } from 'vue'
import { Setting } from '@element-plus/icons-vue'
import { statsRanges } from '../config/reports'
import type { MonthlyOvertime, OvertimeSummary, StatsSettings } from '@shared/types'
import { useRouter } from 'vue-router'

const router = useRouter()

/* ---- 范围与数据 ---- */
const ranges = statsRanges()
const activeRange = ref(0)
const customRange = ref<[string, string] | null>(null)
const summary = ref<OvertimeSummary>({ count: 0, workTotal: 0, total: 0, workday: 0, weekend: 0, holiday: 0 })
const months = ref<MonthlyOvertime[]>([])
const statsSettings = ref<StatsSettings>({ hourlyRate: 0, multiplier: { workday: 1.5, weekend: 2, holiday: 3 } })

/** 当前生效的范围参数 */
const rangeArgs = computed<{ from?: string; to?: string }>(() => {
  if (customRange.value) return { from: customRange.value[0], to: customRange.value[1] }
  const r = ranges[activeRange.value]
  return { from: r.from, to: r.to }
})

async function load(): Promise<void> {
  const [s, m] = await Promise.all([
    window.moolog.stats.summary(rangeArgs.value.from, rangeArgs.value.to),
    window.moolog.stats.byMonth(rangeArgs.value.from, rangeArgs.value.to)
  ])
  summary.value = s
  months.value = m
}

function pickRange(i: number): void {
  activeRange.value = i
  customRange.value = null
  void load()
}
function onCustomChange(v: [string, string] | null): void {
  customRange.value = v
  if (v) void load()
}

/* ---- 折算 ---- */
/** 时薪是否已配置 */
const hasRate = computed(() => statsSettings.value.hourlyRate > 0)
/** 折算加班费（元） */
const pay = computed(() => {
  const { hourlyRate, multiplier } = statsSettings.value
  const s = summary.value
  return (
    s.workday * multiplier.workday +
    s.weekend * multiplier.weekend +
    s.holiday * multiplier.holiday
  ) * hourlyRate
})

/* ---- 柱状图（纯 CSS 堆叠） ---- */
/** 图表最大值（小时），用于换算柱高 */
const chartMax = computed(() => Math.max(1, ...months.value.map((m) => m.workday + m.weekend + m.holiday)))

/** 单值格式化：整数去尾 */
function fmtHours(n: number): string {
  const v = Math.round(n * 10) / 10
  return v % 1 === 0 ? String(v) : v.toFixed(1)
}

onMounted(async () => {
  statsSettings.value = await window.moolog.settings.getStats()
  await load()
})
</script>

<template>
  <div>
    <header class="page-head">
      <div>
        <div class="page-kicker">STATS · 你的时间都去哪了</div>
        <h2>统计面板</h2>
        <p class="page-desc">加班按日期类型分桶，倍率口径对齐劳动合同（1.5 / 2 / 3 倍）。</p>
      </div>
    </header>

    <!-- 范围选择 -->
    <el-card shadow="never" style="margin-bottom: 14px; border-radius: 14px">
      <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center">
        <el-tag
          v-for="(r, i) in ranges"
          :key="r.label"
          :effect="!customRange && activeRange === i ? 'dark' : 'plain'"
          style="cursor: pointer"
          @click="pickRange(i)"
        >{{ r.label }}</el-tag>
        <el-date-picker
          :model-value="customRange"
          type="daterange"
          value-format="YYYY-MM-DD"
          range-separator="→"
          start-placeholder="自定义起"
          end-placeholder="自定义止"
          style="width: 250px"
          @update:model-value="onCustomChange"
        />
      </div>
    </el-card>

    <!-- 汇总卡 -->
    <div class="stats-bar" style="grid-template-columns: repeat(6, 1fr)">
      <div class="stat-card"><div class="stat-ico">📄</div><div><div class="stat-val">{{ summary.count }}<small>篇</small></div><div class="stat-label">日报篇数</div></div></div>
      <div class="stat-card"><div class="stat-ico">🕗</div><div><div class="stat-val">{{ fmtHours(summary.workTotal) }}<small>h</small></div><div class="stat-label">出勤合计</div></div></div>
      <div class="stat-card warn"><div class="stat-ico">⏰</div><div><div class="stat-val">{{ fmtHours(summary.total) }}<small>h</small></div><div class="stat-label">加班合计</div></div></div>
      <div class="stat-card"><div class="stat-ico">📅</div><div><div class="stat-val">{{ fmtHours(summary.workday) }}<small>h</small></div><div class="stat-label">工作日加班 ×{{ statsSettings.multiplier.workday }}</div></div></div>
      <div class="stat-card"><div class="stat-ico">🌤</div><div><div class="stat-val">{{ fmtHours(summary.weekend) }}<small>h</small></div><div class="stat-label">周末加班 ×{{ statsSettings.multiplier.weekend }}</div></div></div>
      <div class="stat-card"><div class="stat-ico">🎉</div><div><div class="stat-val">{{ fmtHours(summary.holiday) }}<small>h</small></div><div class="stat-label">节假日加班 ×{{ statsSettings.multiplier.holiday }}</div></div></div>
    </div>

    <!-- 折算加班费 -->
    <el-card shadow="never" style="margin-bottom: 14px; border-radius: 14px">
      <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px">
        <div>
          <div style="font-size: 12px; color: var(--text-muted)">折算加班费（分桶时长 × 倍率 × 时薪）</div>
          <div v-if="hasRate" style="font-size: 26px; font-weight: 800; letter-spacing: -.03em; color: var(--primary); margin-top: 4px">
            ¥ {{ pay.toFixed(2) }}
          </div>
          <div v-else style="font-size: 13px; color: var(--text-muted); margin-top: 6px">
            时薪未设置——配置后即可按倍率折算金额
          </div>
        </div>
        <el-button :icon="Setting" @click="router.push('/settings')">设置时薪与倍率</el-button>
      </div>
    </el-card>

    <!-- 按月柱状图 + 明细表 -->
    <el-card shadow="never" style="border-radius: 14px">
      <template #header>
        <span style="font-weight: 700">按月加班分布</span>
        <span style="margin-left: 14px; font-size: 11px; color: var(--text-muted)">
          <span class="legend-dot" style="background: var(--primary)" /> 工作日
          <span class="legend-dot" style="background: #D97706; margin-left: 8px" /> 周末
          <span class="legend-dot" style="background: #DC2626; margin-left: 8px" /> 法定节假日
        </span>
      </template>

      <!-- 纯 CSS 堆叠柱状图 -->
      <div v-if="months.length" class="chart">
        <div v-for="m in months" :key="m.ym" class="chart-col">
          <div class="chart-bar" :title="`${m.ym}：工作日 ${fmtHours(m.workday)}h / 周末 ${fmtHours(m.weekend)}h / 节假日 ${fmtHours(m.holiday)}h`">
            <div class="bar-seg holiday" :style="{ height: (m.holiday / chartMax) * 100 + '%' }" />
            <div class="bar-seg weekend" :style="{ height: (m.weekend / chartMax) * 100 + '%' }" />
            <div class="bar-seg workday" :style="{ height: (m.workday / chartMax) * 100 + '%' }" />
          </div>
          <div class="chart-label">{{ m.ym.slice(2).replace('-', '/') }}</div>
        </div>
      </div>
      <el-empty v-else description="该范围内暂无加班记录" :image-size="72" />

      <el-table v-if="months.length" :data="months" style="margin-top: 16px" size="small">
        <el-table-column label="月份" prop="ym" width="110" />
        <el-table-column label="工作日" width="100"><template #default="{ row }">{{ fmtHours(row.workday) }} h</template></el-table-column>
        <el-table-column label="周末" width="100"><template #default="{ row }">{{ fmtHours(row.weekend) }} h</template></el-table-column>
        <el-table-column label="法定节假日" width="110"><template #default="{ row }">{{ fmtHours(row.holiday) }} h</template></el-table-column>
        <el-table-column label="合计"><template #default="{ row }"><b>{{ fmtHours(row.workday + row.weekend + row.holiday) }} h</b></template></el-table-column>
      </el-table>
    </el-card>
  </div>
</template>

<style scoped>
.legend-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; vertical-align: -1px }
.chart { display: flex; align-items: flex-end; gap: 14px; height: 200px; padding: 8px 4px 0; overflow-x: auto }
.chart-col { display: flex; flex-direction: column; align-items: center; gap: 8px; min-width: 46px; flex: 1 }
.chart-bar { width: 100%; max-width: 46px; height: 160px; display: flex; flex-direction: column-reverse; border-radius: 8px 8px 4px 4px; overflow: hidden; background: var(--thead-bg) }
.bar-seg { width: 100%; transition: height .3s ease }
.bar-seg.workday { background: var(--primary) }
.bar-seg.weekend { background: #d97706 }
.bar-seg.holiday { background: #dc2626 }
.chart-label { font-size: 10.5px; color: var(--text-muted) }
</style>
