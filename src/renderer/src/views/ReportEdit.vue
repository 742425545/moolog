<script setup lang="ts">
/**
 * 报表编辑视图：新建 / 编辑复用（route.params.id = new 表示新建）。
 * 日报：日期选择后智能默认日期类型（调休补班 > 法定节假日 > 周末规则），
 * 用户手动选择始终优先；加班时长 0.5 步进。
 * 草稿防丢：编辑中的内容防抖写入 localStorage（崩溃 / 误离开兜底），
 * 再次进入同页且与已保存内容确有差异时恢复（可一键放弃），保存成功后清除。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, REPORT_TYPES, applyDailyTemplate, fmtDate } from '../config/reports'
import { renderMarkdown } from '../utils/markdown'
import { EMPTY_CALENDAR, parseDateSet, resolveDayType, type HolidayCalendar } from '@shared/holiday'
import type { DayType, Report, ReportType } from '@shared/types'

const route = useRoute()
const router = useRouter()

const type = computed<ReportType>(() => {
  const t = String(route.params.type) as ReportType
  return REPORT_TYPES[t] ? t : 'daily'
})
const meta = computed(() => REPORT_TYPES[type.value])
const isDaily = computed(() => type.value === 'daily')
const isNew = computed(() => route.params.id === 'new')
const pageTitle = computed(() => `${isNew.value ? '新建' : '编辑'}${meta.value.label}`)

/* ---- 表单状态 ---- */
const reportId = ref<number | null>(null)
const title = ref('')
const periodStart = ref('')
const periodEnd = ref('')
const dayType = ref<DayType>('workday')
const workHours = ref(0)
const overtimeHours = ref(0)
const content = ref('')
/** 用户是否手动改过日期类型 / 工时（未改过则跟随智能默认） */
const daytypeTouched = ref(false)
const workHoursTouched = ref(false)
const previewMode = ref<'edit' | 'preview'>('edit')
/** AI 辅助标记：AI「采用并编辑」带入的初稿为 true；编辑已有记录沿用原值 */
const aiAssisted = ref(false)
/** 节假日与调休日历（设置维护，日期类型智能默认的数据源） */
const calendar = ref<HolidayCalendar>({ holidays: new Set(EMPTY_CALENDAR.holidays), workdays: new Set(EMPTY_CALENDAR.workdays) })

/* ---- 本地草稿（防丢） ---- */
/** 保存中标记：防重复提交（非日报无同日唯一约束，连点会连建两条） */
const saving = ref(false)
/** 草稿内容 = 表单字段 */
interface DraftPayload {
  title: string
  periodStart: string
  periodEnd: string
  dayType: DayType
  workHours: number
  overtimeHours: number
  content: string
  aiAssisted?: boolean
}
/** 草稿键按「类型 + 页面 id」区分（new = 该类型的新建页共用一份） */
const draftKey = computed(() => `moolog:draft:${type.value}:${String(route.params.id)}`)
/** 装载 / 恢复期间挂起自动保存（避免回填触发写入） */
let restoring = true
let draftTimer: number | undefined
/** 装载完成时的表单快照（不含草稿）：判断草稿是否真的改过 */
let savedSnapshot = ''
/** 当前页面恢复了本地草稿（显示横幅，可放弃） */
const draftRestored = ref(false)

function fieldsObj(): DraftPayload {
  return {
    title: title.value,
    periodStart: periodStart.value,
    periodEnd: periodEnd.value,
    dayType: dayType.value,
    workHours: workHours.value,
    overtimeHours: overtimeHours.value,
    content: content.value,
    aiAssisted: aiAssisted.value
  }
}

/** 应用草稿：只覆盖传入的字段（AI 草稿可能只带正文） */
function applyDraft(d: Partial<DraftPayload>): void {
  if (d.title !== undefined) title.value = d.title
  if (d.periodStart !== undefined) periodStart.value = d.periodStart
  if (d.periodEnd !== undefined) periodEnd.value = d.periodEnd
  if (d.dayType !== undefined) dayType.value = d.dayType
  if (d.workHours !== undefined) workHours.value = d.workHours
  if (d.overtimeHours !== undefined) overtimeHours.value = d.overtimeHours
  if (d.content !== undefined) content.value = d.content
  if (d.aiAssisted !== undefined) aiAssisted.value = d.aiAssisted
}

function readDraft(): DraftPayload | null {
  try {
    const raw = localStorage.getItem(draftKey.value)
    return raw ? (JSON.parse(raw) as DraftPayload) : null
  } catch {
    return null
  }
}

function clearDraft(): void {
  localStorage.removeItem(draftKey.value)
}

// 字段变化 → 防抖 600ms 落草稿。键与内容在变化当场取好：定时器触发时不再读当前表单——
// 否则输入后立刻切页，会把上一篇的内容写进新页面的草稿里
watch([title, periodStart, periodEnd, dayType, workHours, overtimeHours, content], () => {
  if (restoring) return
  window.clearTimeout(draftTimer)
  const key = draftKey.value
  const payload = JSON.stringify(fieldsObj())
  draftTimer = window.setTimeout(() => {
    if (payload !== savedSnapshot) localStorage.setItem(key, payload)
  }, 600)
})

/** 日期类型选项：由共享标签派生，避免两处维护 */
const DAY_TYPE_OPTIONS = (Object.entries(DAY_TYPE_LABEL) as Array<[DayType, string]>).map(([value, label]) => ({ value, label }))

/** 日期类型提示文案 */
const dateHint = computed(() => {
  if (daytypeTouched.value) return '已手动调整（法定节假日 / 调休补班以此为准）'
  return '周末自动识别休息日；法定节假日与调休补班可在「设置 → 日报习惯」维护后自动识别'
})

/** 出勤区块标题：休息日来加班时给出明确场景提示 */
const attendanceTitle = computed(() => {
  if (dayType.value === 'workday') return '当日出勤'
  return overtimeHours.value > 0 ? '当日出勤 · 休息日加班' : '当日出勤 · 未出勤'
})

/** 日期变化 → 智能默认日期类型（用户未手动改过时；按「节假日与调休」日历解析）；工时联动由下方 dayType watch 接管 */
watch(
  () => periodStart.value,
  (ds) => {
    if (!isDaily.value || !ds) return
    if (!daytypeTouched.value) dayType.value = resolveDayType(ds, calendar.value)
  }
)

/** 日期类型切换（含智能默认触发）→ 工时跟随默认（工作日 8，休息日/节假日 0），除非用户改过工时 */
watch(
  () => dayType.value,
  (t) => {
    if (!workHoursTouched.value) workHours.value = defaultWorkHours(t)
  }
)

/** 智能默认工时：工作日按标准 8 小时，休息日 / 法定节假日默认未出勤 */
function defaultWorkHours(t: DayType): number {
  return t === 'workday' ? 8 : 0
}

/** 是否加班（加班时长 > 0 即视为有加班；关闭开关时清零） */
const hasOvertime = computed({
  get: () => overtimeHours.value > 0,
  set: (v: boolean) => {
    overtimeHours.value = v ? Math.max(overtimeHours.value, 1) : 0
  }
})

/** 休息日 / 节假日打开加班开关时，若工时仍为 0 则按加班时长补上（来加班必然有时长） */
watch(hasOvertime, (on) => {
  if (on && dayType.value !== 'workday' && workHours.value === 0) workHours.value = overtimeHours.value
})

/** Markdown 预览 HTML（DOMPurify 净化后渲染，正文与 AI 输出一律视为不可信输入） */
const previewHtml = computed(() => renderMarkdown(content.value))

/**
 * 装载页面：基础数据（新建空表单 / 已有记录）→ AI 草稿（路由 state）或本地草稿。
 * 装载完成后记下快照，供草稿判断「是否真的改过」。
 */
async function load(): Promise<void> {
  restoring = true
  window.clearTimeout(draftTimer)
  draftRestored.value = false
  previewMode.value = 'edit'
  if (isNew.value) {
    reportId.value = null
    title.value = ''
    content.value = ''
    daytypeTouched.value = false
    workHoursTouched.value = false
    aiAssisted.value = false
    periodStart.value = ''
    periodEnd.value = ''
    if (isDaily.value) {
      periodStart.value = route.query.today === '1' ? fmtDate(new Date()) : ''
      workHours.value = 8
      overtimeHours.value = 0
      // 预填用户自定义日报模板（占位符按今天/所选日期替换；未配置则保持空白）
      const tpl = await window.moolog.settings.get('dailyTemplate')
      content.value = applyDailyTemplate(tpl.content, periodStart.value || fmtDate(new Date()))
    }
  } else {
    const id = Number(route.params.id)
    const r: Report | null = await window.moolog.report.get(id)
    if (!r) {
      ElMessage.error('记录不存在或已删除')
      await router.push({ name: 'list', params: { type: type.value } })
      return
    }
    reportId.value = r.id
    title.value = r.title
    content.value = r.content
    periodStart.value = r.periodStart
    periodEnd.value = r.periodEnd
    dayType.value = r.dayType
    workHours.value = r.workHours
    overtimeHours.value = r.overtimeHours
    aiAssisted.value = r.aiAssisted
    daytypeTouched.value = true // 编辑已有记录不覆盖用户上次的选择
    workHoursTouched.value = true
  }
  savedSnapshot = JSON.stringify(fieldsObj())

  // AI 弹窗「采用并编辑」经路由 state 传入草稿：覆盖在基础数据之上（新建与已有日报都适用）；
  // 读完即清（防刷新重复带入）
  const stateDraft = (history.state as { moologDraft?: Partial<DraftPayload> } | null)?.moologDraft
  if (stateDraft) {
    history.replaceState({ ...history.state, moologDraft: undefined }, '')
    applyDraft(stateDraft)
    previewMode.value = 'preview'
    ElMessage.success('已带入草稿，编辑确认后保存')
  } else {
    // 本地草稿（崩溃 / 误离开兜底）：与已保存内容确有差异才恢复；一致的是陈旧草稿，直接清掉
    const draft = readDraft()
    if (draft && JSON.stringify(draft) !== savedSnapshot) {
      applyDraft(draft)
      draftRestored.value = true
    } else if (draft) {
      clearDraft()
    }
  }
  // 等回填触发的 watcher 跑完再放开自动保存
  void nextTick(() => {
    restoring = false
  })
}

/** 放弃恢复的草稿：清掉后按已保存内容重新装载 */
function discardDraft(): void {
  clearDraft()
  void load()
}

/** 保存：校验 → 提交 → 清草稿 → 返回列表 */
async function save(): Promise<void> {
  if (saving.value) return
  if (!title.value.trim()) return void ElMessage.warning('请填写标题')
  if (!periodStart.value || (!isDaily.value && !periodEnd.value)) return void ElMessage.warning('请选择日期')
  if (!content.value.trim()) return void ElMessage.warning('请填写正文内容')
  saving.value = true
  try {
    const r = await window.moolog.report.save({
      id: reportId.value ?? undefined,
      type: type.value,
      title: title.value.trim(),
      content: content.value,
      periodStart: periodStart.value,
      periodEnd: isDaily.value ? periodStart.value : periodEnd.value,
      dayType: dayType.value,
      workHours: workHours.value,
      overtimeHours: overtimeHours.value,
      aiAssisted: aiAssisted.value
    })
    if (!r.ok) return void ElMessage.error(r.error)
    clearDraft()
    ElMessage.success('保存成功')
    await router.push({ name: 'list', params: { type: type.value } })
  } catch (err) {
    ElMessage.error(`保存失败：${(err as Error).message}`)
  } finally {
    saving.value = false
  }
}

function back(): void {
  void router.push({ name: 'list', params: { type: type.value } })
}

onMounted(() => {
  void load()
  // 节假日与调休日历（日期类型智能默认的数据源）
  void window.moolog.settings.get('holidayCalendar').then((cfg) => {
    calendar.value = { holidays: parseDateSet(cfg.holidays), workdays: parseDateSet(cfg.workdays) }
  })
})
watch(() => route.fullPath, () => void load())
onBeforeUnmount(() => window.clearTimeout(draftTimer))
</script>

<style scoped>
/* 表单分区：轻量卡片——细边框 + 白底，只用左侧色条区分层级，避免灰底割裂感 */
.form-block {
  padding: 16px 20px 4px;
  margin-bottom: 18px;
  border: 1px solid var(--border-light);
  border-radius: 14px;
  background: var(--card);
  position: relative;
}
.form-block::before {
  content: '';
  position: absolute;
  left: 0;
  top: 14px;
  bottom: 14px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--primary);
  opacity: .55;
}
.block-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 14px;
}
.block-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text);
  white-space: nowrap;
}
.block-note {
  font-size: 11.5px;
  color: var(--text-muted);
}
.block-foot {
  font-size: 11.5px;
  color: var(--text-muted);
  padding: 0 0 12px;
  border-top: 1px dashed var(--border-light);
  padding-top: 10px;
  margin-top: 2px;
}
.block-grid {
  display: grid;
  gap: 18px;
}
.block-grid.two { grid-template-columns: 1fr 1fr; }

/* 工时 + 加班：一行排布，加班做成带开关的胶囊区 */
.hours-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr);
  gap: 18px;
  align-items: start;
}
.hours-item { margin-bottom: 14px }
.hours-input { width: 100% }
.ot-cell { margin-bottom: 14px }
.ot-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin-bottom: 8px;
}
.ot-box {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  transition: border-color .18s, background .18s;
}
.ot-box.on {
  border-color: var(--primary-tint-2);
  background: var(--primary-tint);
}
.ot-text {
  font-size: 13px;
  color: var(--text-secondary);
  white-space: nowrap;
}
.ot-box.on .ot-text { color: var(--primary); font-weight: 600 }
.ot-input { flex: 1; min-width: 110px }
.ot-placeholder { font-size: 12px; color: var(--text-muted) }

/* 草稿恢复横幅 */
.draft-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
  padding: 8px 14px;
  border: 1px solid var(--primary-tint-2);
  border-radius: 10px;
  background: var(--primary-tint);
  font-size: 12.5px;
  color: var(--text-secondary);
}

/* 正文标签行：label-position=top 下标签宽度是 fit-content，本项撑满整行，
   必填星号与右侧的「编辑 / 预览」切换器才能各就各位 */
.content-item :deep(.el-form-item__label) {
  width: 100%;
}
.content-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}
.req {
  color: var(--danger);
  font-style: normal;
  margin-right: 4px;
}
/* 预览框撑满表单宽度（表单项内容区是 flex 容器，默认会收缩成内容宽） */
.md-preview {
  width: 100%;
  box-sizing: border-box;
}

@media (max-width: 900px) {
  .block-grid.two, .hours-row { grid-template-columns: 1fr; }
  .block-head { flex-direction: column; gap: 4px; }
}
</style>

<template>
  <div>
    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 20px">
      <el-button :icon="ArrowLeft" text style="padding: 6px 8px" @click="back">返回</el-button>
      <h2 style="font-size: 26px; font-weight: 800; letter-spacing: -.04em; margin: 0">{{ pageTitle }}</h2>
      <span v-if="aiAssisted && !isNew" class="ai-tag" title="初稿由 AI 辅助生成">✨ AI 初稿</span>
    </div>

    <div v-if="draftRestored" class="draft-banner">
      <span>已恢复上次未保存的修改</span>
      <el-button link type="primary" @click="discardDraft">放弃这些修改</el-button>
    </div>

    <div class="form-card">
      <el-form label-position="top">
        <!-- 标题：独立置顶，作为整篇的起点 -->
        <el-form-item label="标题" required>
          <el-input
            v-model="title"
            size="large"
            placeholder="一句话概括今天，例如：订单中心联调 + 慢 SQL 优化"
            maxlength="100"
            show-word-limit
          />
        </el-form-item>

        <!-- 日报专属：出勤信息（日期 / 类型 / 工时 / 加班 合为一区） -->
        <template v-if="isDaily">
          <section class="form-block">
            <div class="block-head">
              <span class="block-title">出勤信息</span>
              <span class="block-note">{{ dateHint }}</span>
            </div>

            <div class="block-grid two">
              <el-form-item label="日期" required>
                <el-date-picker
                  v-model="periodStart"
                  type="date"
                  value-format="YYYY-MM-DD"
                  placeholder="选择日期"
                  style="width: 100%"
                  :clearable="false"
                />
              </el-form-item>
              <el-form-item label="日期类型">
                <el-radio-group v-model="dayType" @change="daytypeTouched = true">
                  <el-radio-button v-for="opt in DAY_TYPE_OPTIONS" :key="opt.value" :value="opt.value">
                    {{ opt.label }}
                  </el-radio-button>
                </el-radio-group>
              </el-form-item>
            </div>

            <div class="hours-row">
              <el-form-item label="当日工作时长（小时）" class="hours-item">
                <el-input-number
                  v-model="workHours"
                  :min="0"
                  :max="24"
                  :step="0.5"
                  :precision="1"
                  controls-position="right"
                  class="hours-input"
                  @change="workHoursTouched = true"
                />
              </el-form-item>

              <div class="ot-cell">
                <div class="ot-label">加班</div>
                <div class="ot-box" :class="{ on: hasOvertime }">
                  <el-switch v-model="hasOvertime" />
                  <span class="ot-text">{{ hasOvertime ? '有加班' : '无加班' }}</span>
                  <el-input-number
                    v-if="hasOvertime"
                    v-model="overtimeHours"
                    :min="0.5"
                    :max="12"
                    :step="0.5"
                    :precision="1"
                    controls-position="right"
                    class="ot-input"
                  />
                  <span v-else class="ot-placeholder">打开开关填时长</span>
                </div>
              </div>
            </div>

            <div class="block-foot">{{ attendanceTitle }} · 加班只记超出正常工时的部分，统计时按日期类型自动折算</div>
          </section>
        </template>

        <!-- 非日报：期间范围 -->
        <section v-else class="form-block">
          <div class="block-head">
            <span class="block-title">统计期间</span>
            <span class="block-note">该报告覆盖的日期范围</span>
          </div>
          <div class="block-grid two">
            <el-form-item label="开始日期" required>
              <el-date-picker v-model="periodStart" type="date" value-format="YYYY-MM-DD" placeholder="开始日期" style="width: 100%" :clearable="false" />
            </el-form-item>
            <el-form-item label="结束日期" required>
              <el-date-picker v-model="periodEnd" type="date" value-format="YYYY-MM-DD" placeholder="结束日期" style="width: 100%" :clearable="false" />
            </el-form-item>
          </div>
        </section>

        <el-form-item class="content-item">
          <template #label>
            <div class="content-label">
              <span><i class="req">*</i>正文（Markdown）</span>
              <el-segmented
                :model-value="previewMode"
                :options="[
                  { label: '编辑', value: 'edit' },
                  { label: '预览', value: 'preview' }
                ]"
                @change="(v: unknown) => (previewMode = v as 'edit' | 'preview')"
              />
            </div>
          </template>
          <el-input
            v-if="previewMode === 'edit'"
            v-model="content"
            type="textarea"
            :rows="14"
            spellcheck="false"
            placeholder="## 今日完成&#10;- 完成了……&#10;&#10;## 明日计划&#10;- 计划……&#10;&#10;## 问题与风险&#10;- 无"
            style="font-family: inherit"
          />
          <div v-else class="md-preview" v-html="previewHtml" />
        </el-form-item>
      </el-form>

      <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px">
        <el-button @click="back">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </div>
    </div>
  </div>
</template>
