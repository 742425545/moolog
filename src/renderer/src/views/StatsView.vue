<script setup lang="ts">
/**
 * 加班统计：以「该拿多少加班费」为核心。
 * 时薪 = 月薪 ÷ 21.75 天 ÷ 8 小时（劳社部发〔2008〕3 号法定口径），用户只需填月薪。
 * 加班费 = Σ(各类型加班时长 × 倍率) × 时薪（劳动合同法第四十四条 1.5 / 2 / 3 倍）。
 * 辅助洞察：日均加班 / 有加班天数 / 单月最高 / 连续记录；说明「估算仅供参考」。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Setting } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { fmtHours, statsRanges } from '../config/reports'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { monthlyToHourly } from '@shared/overtime'
import { toPlain } from '../utils/plain'
import { useActivateRefresh } from '../composables/useActivateRefresh'
import type { MonthlyOvertime, OvertimeInsights, OvertimeSummary, StatsSettings } from '@shared/types'

const router = useRouter()

/* ---- 范围与数据 ---- */
const ranges = statsRanges()
const activeRange = ref(0)
/** 自定义区间（两个单日期选择器：daterange 双面板的年份视图无法向后翻十年） */
const customFrom = ref('')
const customTo = ref('')
const hasCustom = computed(() => !!(customFrom.value && customTo.value))
const summary = ref<OvertimeSummary>({ count: 0, workTotal: 0, total: 0, workday: 0, weekend: 0, holiday: 0 })
const months = ref<MonthlyOvertime[]>([])
const insights = ref<OvertimeInsights>({ recordedDays: 0, overtimeDays: 0, avgDaily: 0, maxMonth: 0, maxMonthYm: '', streak: 0 })
const statsSettings = ref<StatsSettings>({ ...DEFAULT_SETTINGS.stats, multiplier: { ...DEFAULT_SETTINGS.stats.multiplier } })

/** 当前生效的范围参数 */
const rangeArgs = computed<{ from?: string; to?: string }>(() => {
  if (hasCustom.value) return { from: customFrom.value, to: customTo.value }
  const r = ranges[activeRange.value]
  return { from: r.from, to: r.to }
})

/** 请求序号：快速切换范围时只认最后一次请求的结果（防旧响应乱序覆盖） */
let loadSeq = 0

async function load(): Promise<void> {
  const seq = ++loadSeq
  const args = rangeArgs.value
  const [s, m, i] = await Promise.all([
    window.moolog.stats.summary(args.from, args.to),
    window.moolog.stats.byMonth(args.from, args.to),
    window.moolog.stats.insights(args.from, args.to)
  ])
  if (seq !== loadSeq) return
  summary.value = s
  months.value = m
  insights.value = i
}

function pickRange(i: number): void {
  activeRange.value = i
  customFrom.value = ''
  customTo.value = ''
  void load()
}
function onCustomChange(): void {
  if (hasCustom.value) void load()
}

/* ---- 加班费折算 ---- */
/** 法定时薪（月薪 ÷ 21.75 ÷ 8） */
const hourlyRate = computed(() => monthlyToHourly(statsSettings.value.monthlySalary))

/** 加班费构成明细：每一项独立成行，让用户看清钱是怎么算出来的 */
const payBreakdown = computed(() => {
  const m = statsSettings.value.multiplier
  const rows = [
    { key: 'workday', label: '工作日加班', hours: summary.value.workday, rate: m.workday, cls: 'workday' },
    { key: 'weekend', label: '休息日加班', hours: summary.value.weekend, rate: m.weekend, cls: 'weekend' },
    { key: 'holiday', label: '法定节假日加班', hours: summary.value.holiday, rate: m.holiday, cls: 'holiday' }
  ]
  return rows.map((r) => ({ ...r, pay: r.hours * r.rate * hourlyRate.value }))
})

/** 加班费合计（元） */
const totalPay = computed(() => payBreakdown.value.reduce((s, r) => s + r.pay, 0))

/** 月薪直接保存（失焦即存） */
async function saveSalary(): Promise<void> {
  await window.moolog.settings.save('stats', toPlain(statsSettings.value))
  ElMessage.success('月薪已保存')
}

/* ---- 柱状图 ---- */
/** 图表最大值（小时），用于换算柱高 */
const chartMax = computed(() => Math.max(1, ...months.value.map((m) => m.workday + m.weekend + m.holiday)))

/** 单月柱高度换算 */
function segHeight(v: number): string {
  return (v / chartMax.value) * 100 + '%'
}

/** 金额格式化：千分位 + 两位小数 */
function fmtMoney(n: number): string {
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 首次挂载与 keep-alive 回到本页共用：统计口径（倍率 / 月薪可能在设置页改过）+ 数据 */
async function refresh(): Promise<void> {
  statsSettings.value = await window.moolog.settings.get('stats')
  await load()
}
onMounted(() => void refresh())
useActivateRefresh(() => void refresh())

/** 辅助洞察展示项（无数据时有意义的降级文案） */
const insightCards = computed(() => {
  const i = insights.value
  return [
    { label: '日均加班', value: i.recordedDays ? `${fmtHours(i.avgDaily)}h` : '—', sub: i.recordedDays ? `按 ${i.recordedDays} 天有日报计` : '该范围暂无日报' },
    { label: '有加班天数', value: `${i.overtimeDays} 天`, sub: i.recordedDays ? `占比 ${Math.round((i.overtimeDays / i.recordedDays) * 100)}%` : '暂无数据' },
    { label: '单月最高', value: i.maxMonth > 0 ? `${fmtHours(i.maxMonth)}h` : '—', sub: i.maxMonthYm ? i.maxMonthYm : '暂无加班' },
    { label: '连续记录', value: `${i.streak} 天`, sub: i.streak > 0 ? '截至今天（昨天没写不算断）' : '今天或昨天写一篇开始' }
  ]
})
</script>

<template>
  <div>
    <header class="page-head">
      <div>
        <div class="page-kicker">STATS · 你的时间都去哪了</div>
        <h2>加班统计</h2>
        <p class="page-desc">加班该拿多少钱，一目了然。</p>
      </div>
    </header>

    <!-- 范围选择：独立成行，避免与页头挤在一起 -->
    <div class="range-bar">
      <button
        v-for="(r, i) in ranges"
        :key="r.label"
        type="button"
        class="quick-range-chip"
        :class="{ active: !hasCustom && activeRange === i }"
        :aria-pressed="!hasCustom && activeRange === i"
        @click="pickRange(i)"
      >{{ r.label }}</button>
      <span class="range-sep" />
      <el-date-picker
        v-model="customFrom"
        type="date"
        value-format="YYYY-MM-DD"
        placeholder="自定义起"
        style="width: 150px"
        :clearable="false"
        @change="onCustomChange"
      />
      <span style="color: var(--text-muted)">→</span>
      <el-date-picker
        v-model="customTo"
        type="date"
        value-format="YYYY-MM-DD"
        placeholder="自定义止"
        style="width: 150px"
        :clearable="false"
        @change="onCustomChange"
      />
    </div>

    <!-- 核心痛点区：加班费（占据视觉重心） -->
    <section class="pay-hero">
      <div class="pay-main">
        <div class="pay-kicker">该拿的加班费（估算）</div>
        <div v-if="hourlyRate > 0" class="pay-amount">¥ {{ fmtMoney(totalPay) }}</div>
        <div v-else class="pay-empty">
          <div class="pay-amount muted">¥ --</div>
          <div class="pay-tip">填好月薪，自动算出你该拿多少加班费</div>
        </div>
        <div class="pay-sub">
          加班 {{ fmtHours(summary.total) }} 小时 · 日报 {{ summary.count }} 篇 · 出勤 {{ fmtHours(summary.workTotal) }} 小时
        </div>
        <div class="pay-note">上述估算仅供个人参考，不构成法律意见；实际以劳动合同、公司制度与当地规定为准。</div>
      </div>

      <!-- 月薪输入：唯一需要用户填的东西 -->
      <div class="pay-salary">
        <div class="salary-label">月薪（元）</div>
        <el-input-number
          v-model="statsSettings.monthlySalary"
          :min="0"
          :max="1000000"
          :step="1000"
          :precision="0"
          controls-position="right"
          placeholder="输入月薪，如 15000"
          style="width: 100%"
          @change="saveSalary"
        />
        <div class="salary-hint">
          时薪 = 月薪 ÷ 21.75 天 ÷ 8 小时
          <b v-if="hourlyRate > 0">≈ ¥ {{ hourlyRate.toFixed(2) }} / 小时</b>
        </div>
        <div class="salary-hint">21.75 天为法定月计薪天数（劳社部发〔2008〕3 号）</div>
      </div>
    </section>

    <!-- 辅助洞察：日均 / 有加班天数 / 单月最高 / 连续记录 -->
    <div class="insights-row">
      <div v-for="c in insightCards" :key="c.label" class="insight-card">
        <div class="insight-val">{{ c.value }}</div>
        <div class="insight-label">{{ c.label }}</div>
        <div class="insight-sub">{{ c.sub }}</div>
      </div>
    </div>

    <!-- 加班费构成：每一项怎么算的 -->
    <section class="card breakdown">
      <div class="breakdown-head">
        <span class="breakdown-title">加班费是怎么算出来的</span>
        <el-button link type="primary" :icon="Setting" @click="router.push('/settings')">调整倍率</el-button>
      </div>
      <div class="breakdown-rows">
        <div v-for="row in payBreakdown" :key="row.key" class="breakdown-row">
          <span class="bd-dot" :class="row.cls" />
          <span class="bd-label">{{ row.label }}</span>
          <span class="bd-hours">{{ fmtHours(row.hours) }} h</span>
          <span class="bd-rate">× {{ row.rate }} 倍</span>
          <span class="bd-pay">{{ hourlyRate > 0 ? `¥ ${fmtMoney(row.pay)}` : '—' }}</span>
        </div>
      </div>
      <div class="breakdown-foot">公式：加班时长 × 倍率 × 时薪，倍率默认对齐《劳动合同法》第四十四条；结果为估算，仅供参考。</div>
    </section>

    <!-- 按月分布 -->
    <section class="card chart-card">
      <div class="chart-head">
        <span class="breakdown-title">按月加班分布</span>
        <span class="chart-legend">
          <span class="bd-dot workday" /> 工作日
          <span class="bd-dot weekend" style="margin-left: 10px" /> 休息日
          <span class="bd-dot holiday" style="margin-left: 10px" /> 法定节假日
        </span>
      </div>
      <div v-if="months.length" class="chart">
        <div v-for="m in months" :key="m.ym" class="chart-col">
          <div class="chart-val">{{ fmtHours(m.workday + m.weekend + m.holiday) }}h</div>
          <div class="chart-bar" :title="`${m.ym}：工作日 ${fmtHours(m.workday)}h / 休息日 ${fmtHours(m.weekend)}h / 节假日 ${fmtHours(m.holiday)}h`">
            <!-- 自下而上：工作日 → 休息日 → 节假日，与图例阅读顺序一致 -->
            <div class="bar-seg workday" :style="{ height: segHeight(m.workday) }" />
            <div class="bar-seg weekend" :style="{ height: segHeight(m.weekend) }" />
            <div class="bar-seg holiday" :style="{ height: segHeight(m.holiday) }" />
          </div>
          <div class="chart-label">{{ m.ym.slice(2).replace('-', '/') }}</div>
        </div>
      </div>
      <el-empty v-else description="该范围内暂无加班记录" :image-size="72" />

      <el-table v-if="months.length" :data="months" size="small" style="margin-top: 14px">
        <el-table-column label="月份" prop="ym" width="110" />
        <el-table-column label="工作日" width="100"><template #default="{ row }">{{ fmtHours(row.workday) }} h</template></el-table-column>
        <el-table-column label="休息日" width="100"><template #default="{ row }">{{ fmtHours(row.weekend) }} h</template></el-table-column>
        <el-table-column label="法定节假日" width="110"><template #default="{ row }">{{ fmtHours(row.holiday) }} h</template></el-table-column>
        <el-table-column label="合计"><template #default="{ row }"><b>{{ fmtHours(row.workday + row.weekend + row.holiday) }} h</b></template></el-table-column>
      </el-table>
    </section>
  </div>
</template>

<style scoped>
.card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 16px;
  box-shadow: var(--shadow-card);
  padding: 20px 22px;
  margin-bottom: 16px;
}

/* ---- 范围选择条 ---- */
.range-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.range-bar .quick-range-chip { padding: 5px 11px; font-size: 12px; }
.range-sep {
  width: 1px;
  height: 20px;
  background: var(--border);
  margin: 0 4px;
}

/* ---- 核心痛点区：深色品牌色 + 大字号金额 ---- */
.pay-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(280px, 1fr);
  gap: 28px;
  padding: 22px 30px;
  border-radius: 20px;
  margin-bottom: 16px;
  color: #fff;
  background: linear-gradient(135deg, var(--sidebar-bg), color-mix(in srgb, var(--sidebar-bg) 72%, var(--primary)));
  box-shadow: 0 14px 34px color-mix(in srgb, var(--sidebar-bg) 28%, transparent);
  position: relative;
  overflow: hidden;
}
.pay-hero::after {
  content: '¥';
  position: absolute;
  right: 22px;
  bottom: -46px;
  font-size: 210px;
  font-weight: 900;
  opacity: .05;
  pointer-events: none;
}
.pay-kicker {
  font-size: 12px;
  letter-spacing: .14em;
  color: var(--sidebar-text);
  opacity: .85;
}
.pay-amount {
  font-size: 48px;
  font-weight: 800;
  letter-spacing: -.045em;
  line-height: 1.15;
  margin: 4px 0 8px;
  font-variant-numeric: tabular-nums;
}
.pay-amount.muted { color: var(--sidebar-text); opacity: .55 }
.pay-tip { font-size: 14px; color: var(--sidebar-text); margin-bottom: 8px }
.pay-sub { font-size: 12.5px; color: var(--sidebar-text); opacity: .85 }
.pay-note { font-size: 11px; color: var(--sidebar-text); opacity: .68; margin-top: 8px; line-height: 1.5 }
.pay-salary {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  padding: 14px 18px;
  border-radius: 14px;
  background: rgba(255, 255, 255, .08);
  border: 1px solid rgba(255, 255, 255, .14);
  position: relative;
  z-index: 1;
}
.salary-label { font-size: 12px; color: var(--sidebar-text); font-weight: 600 }
.salary-hint { font-size: 11.5px; color: var(--sidebar-text); opacity: .85; line-height: 1.6 }
.salary-hint b { color: #fff; opacity: 1; font-weight: 700 }

/* ---- 辅助洞察卡片 ---- */
.insights-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-bottom: 16px;
}
.insight-card {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 13px;
  padding: 13px 16px;
  box-shadow: var(--shadow-card);
}
.insight-val {
  font-size: 20px;
  font-weight: 750;
  letter-spacing: -.03em;
  line-height: 1.2;
  color: var(--text);
}
.insight-label { font-size: 12px; color: var(--text-secondary); font-weight: 600; margin-top: 3px }
.insight-sub { font-size: 11px; color: var(--text-muted); margin-top: 2px }

/* ---- 构成明细 ---- */
.breakdown-head, .chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 14px;
}
.breakdown-title { font-size: 15px; font-weight: 700; letter-spacing: -.01em }
.breakdown-rows { display: flex; flex-direction: column; gap: 2px }
.breakdown-row {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr) 90px 80px 130px;
  align-items: center;
  gap: 10px;
  padding: 11px 12px;
  border-radius: 10px;
  transition: background .15s;
}
.breakdown-row:hover { background: var(--thead-bg) }
.bd-dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block }
.bd-dot.workday { background: var(--primary) }
.bd-dot.weekend { background: #d97706 }
.bd-dot.holiday { background: #dc2626 }
.bd-label { font-size: 13.5px; font-weight: 600 }
.bd-hours { font-size: 13px; color: var(--text-secondary); text-align: right; font-variant-numeric: tabular-nums }
.bd-rate { font-size: 13px; color: var(--text-muted); text-align: right }
.bd-pay { font-size: 14.5px; font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; color: var(--primary) }
.breakdown-foot { margin-top: 10px; font-size: 11.5px; color: var(--text-muted) }

/* ---- 柱状图 ---- */
.chart-legend { font-size: 11.5px; color: var(--text-muted) }
.chart {
  display: flex;
  align-items: flex-end;
  gap: 18px;
  height: 220px;
  padding: 8px 8px 0;
  overflow-x: auto;
}
.chart-col { display: flex; flex-direction: column; align-items: center; gap: 6px; min-width: 64px; flex: 1; max-width: 110px }
.chart-val { font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums }
.chart-bar {
  width: 100%;
  height: 168px;
  display: flex;
  flex-direction: column-reverse;
  border-radius: 10px 10px 5px 5px;
  overflow: hidden;
  background: var(--thead-bg);
}
.bar-seg { width: 100%; transition: height .3s ease }
.bar-seg.workday { background: var(--primary) }
.bar-seg.weekend { background: #d97706 }
.bar-seg.holiday { background: #dc2626 }
.chart-label { font-size: 11px; color: var(--text-muted) }

@media (max-width: 1100px) {
  .pay-hero { grid-template-columns: 1fr }
  .pay-amount { font-size: 40px }
  .insights-row { grid-template-columns: repeat(2, 1fr) }
  .breakdown-row { grid-template-columns: 14px minmax(0, 1fr) 70px 64px 100px }
}
</style>
