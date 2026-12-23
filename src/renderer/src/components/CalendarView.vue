<script setup lang="ts">
/**
 * 日报日历视图：按月展示每天是否已写日报（日期类型着色点），
 * 点有记录的日期进入编辑，点空白日期直接补写当天日报。
 * 支持切换月份、返回今天；与列表筛选（日期范围）联动由父组件决定，
 * 本组件只负责「按月份取当天列表」的展示。
 */
import { computed } from 'vue'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, fmtDate } from '../config/reports'
import type { Report } from '@shared/types'

const props = defineProps<{ items: Report[]; activeMonth: string }>()
const emit = defineEmits<{
  (e: 'open', date: string, report: Report | null): void
  (e: 'create', date: string): void
  (e: 'change-month', ym: string): void
}>()

/** 某月第一天（YYYY-MM-01） */
function monthFirst(ym: string): Date {
  return new Date(`${ym}-01T00:00:00`)
}

/** 当月日历格：前置空白补齐到周一起始 + 每天日期 */
const cells = computed<Array<{ date: string; day: number; inMonth: boolean }>>(() => {
  const first = monthFirst(props.activeMonth)
  const year = first.getFullYear()
  const month = first.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  // 周一起始（周一=0…周日=6）
  const lead = (first.getDay() + 6) % 7
  const out: Array<{ date: string; day: number; inMonth: boolean }> = []
  for (let i = 0; i < lead; i++) out.push({ date: '', day: 0, inMonth: false })
  for (let d = 1; d <= daysInMonth; d++) {
    out.push({ date: fmtDate(new Date(year, month, d)), day: d, inMonth: true })
  }
  while (out.length % 7 !== 0) out.push({ date: '', day: 0, inMonth: false })
  return out
})

/** 日期 → 日报记录 */
const byDate = computed(() => {
  const m = new Map<string, Report>()
  for (const r of props.items) m.set(r.periodStart, r)
  return m
})

const today = fmtDate(new Date())
const isCurrentMonth = computed(() => props.activeMonth === today.slice(0, 7))
/** 月标题 */
const monthTitle = computed(() => `${props.activeMonth.slice(0, 4)} 年 ${Number(props.activeMonth.slice(5, 7))} 月`)

/** 本月记录统计 */
const monthStats = computed(() => {
  let count = 0
  let hours = 0
  let overtime = 0
  for (const r of props.items) {
    if (r.periodStart.startsWith(props.activeMonth)) {
      count++
      hours += r.workHours
      overtime += r.overtimeHours
    }
  }
  return { count, hours, overtime }
})

/** 当前月序号（YYYY-MM 便于前后翻） */
function shiftMonth(delta: number): void {
  const d = monthFirst(props.activeMonth)
  d.setMonth(d.getMonth() + delta)
  emit('change-month', fmtDate(d).slice(0, 7))
}

function goToday(): void {
  emit('change-month', today.slice(0, 7))
}

/** 点日期：有记录打开编辑；无记录补写（未来日期不创建） */
function onDay(date: string): void {
  if (!date) return
  const r = byDate.value.get(date) ?? null
  if (r) emit('open', date, r)
  else if (date <= today) emit('create', date)
}
</script>

<template>
  <div class="cal-wrap">
    <div class="cal-head">
      <div class="cal-nav">
        <button class="icon-act" aria-label="上个月" @click="shiftMonth(-1)"><el-icon><ArrowLeft /></el-icon></button>
        <b class="cal-title">{{ monthTitle }}</b>
        <button class="icon-act" aria-label="下个月" @click="shiftMonth(1)"><el-icon><ArrowRight /></el-icon></button>
        <el-button v-if="!isCurrentMonth" size="small" text type="primary" @click="goToday">回到本月</el-button>
      </div>
      <div class="cal-stats">
        <span>本月已写 <b>{{ monthStats.count }}</b> 篇</span>
        <span>工作 <b>{{ monthStats.hours }}</b> h</span>
        <span>加班 <b>{{ monthStats.overtime }}</b> h</span>
      </div>
    </div>

    <div class="cal-week">
      <span v-for="d in ['一', '二', '三', '四', '五', '六', '日']" :key="d">{{ d }}</span>
    </div>

    <div class="cal-grid">
      <button
        v-for="(c, i) in cells"
        :key="i"
        class="cal-cell"
        :class="{
          blank: !c.inMonth,
          today: c.date === today,
          recorded: c.inMonth && byDate.has(c.date),
          future: c.inMonth && c.date > today
        }"
        :disabled="!c.inMonth || c.date > today"
        @click="onDay(c.date)"
      >
        <template v-if="c.inMonth">
          <div class="cal-day">
            <span>{{ c.day }}</span>
            <i v-if="byDate.get(c.date)" class="cal-dot" :class="byDate.get(c.date)!.dayType" />
          </div>
          <template v-if="byDate.get(c.date)">
            <div class="cal-title-cell">{{ byDate.get(c.date)!.title }}</div>
            <div class="cal-meta">
              <span class="cal-type" :class="byDate.get(c.date)!.dayType">{{ DAY_TYPE_LABEL[byDate.get(c.date)!.dayType] }}</span>
              <span v-if="byDate.get(c.date)!.overtimeHours > 0" class="cal-ot">+{{ byDate.get(c.date)!.overtimeHours }}h</span>
              <span v-else-if="byDate.get(c.date)!.workHours > 0" class="cal-hours">{{ byDate.get(c.date)!.workHours }}h</span>
            </div>
          </template>
          <div v-else class="cal-empty-hint">＋ 补写</div>
        </template>
      </button>
    </div>
  </div>
</template>

<style scoped>
.cal-wrap {
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow-card);
  padding: 18px 20px;
}
.cal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}
.cal-nav {
  display: flex;
  align-items: center;
  gap: 6px;
}
.cal-title {
  font-size: 17px;
  letter-spacing: -.02em;
  min-width: 130px;
  text-align: center;
}
.cal-stats {
  display: flex;
  gap: 16px;
  font-size: 12px;
  color: var(--text-muted);
}
.cal-stats b {
  color: var(--text-secondary);
  font-weight: 700;
}
.cal-week {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 8px;
  font-size: 11.5px;
  color: var(--text-muted);
  text-align: center;
  margin-bottom: 8px;
}
.cal-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: 8px;
}
.cal-cell {
  min-height: 92px;
  padding: 8px 9px;
  border: 1px solid var(--border-light);
  border-radius: 10px;
  background: var(--card);
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  display: flex;
  flex-direction: column;
  gap: 4px;
  transition: border-color .16s, background .16s, transform .16s;
}
.cal-cell:hover:not(:disabled) {
  border-color: var(--primary-tint-2);
  background: var(--primary-tint);
  transform: translateY(-1px);
}
.cal-cell.blank {
  visibility: hidden;
}
.cal-cell.today {
  border-color: var(--primary);
  box-shadow: inset 0 0 0 1px var(--primary);
}
.cal-cell.recorded {
  background: var(--card);
}
.cal-cell.recorded:hover {
  background: var(--primary-tint);
}
.cal-cell.future {
  cursor: default;
  opacity: .5;
}
.cal-day {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text-secondary);
}
.cal-cell.today .cal-day span {
  color: var(--primary);
}
.cal-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--primary);
}
.cal-dot.weekend { background: var(--dot-weekend) }
.cal-dot.holiday { background: var(--dot-holiday) }
.cal-title-cell {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cal-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: auto;
}
.cal-type {
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 5px;
  color: var(--primary);
  background: var(--primary-tint);
}
.cal-type.weekend { color: var(--warn-fg); background: var(--warn-bg) }
.cal-type.holiday { color: var(--danger-fg); background: var(--danger-bg) }
.cal-ot {
  font-size: 10.5px;
  font-weight: 700;
  color: var(--warn-fg);
}
.cal-hours {
  font-size: 10.5px;
  color: var(--text-muted);
}
.cal-empty-hint {
  margin-top: auto;
  font-size: 11px;
  color: var(--text-muted);
  opacity: 0;
  transition: opacity .15s;
}
.cal-cell:hover .cal-empty-hint {
  opacity: .8;
}
@media (max-width: 900px) {
  .cal-cell { min-height: 72px; }
  .cal-stats { font-size: 11px; gap: 10px; }
}
</style>
