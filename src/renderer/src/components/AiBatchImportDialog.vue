<script setup lang="ts">
/**
 * AI 批量补录日报对话框：
 * 1) 粘贴任意格式的多天工作记录 → 调用已配置的 AI 流式识别为结构化草稿（不落库，可停止/取消）；
 * 2) 逐天核对：可编辑日期、工时、标题、正文，可移除误识别项；
 * 3) 已有日报的日期默认「保留原篇」，需明确选择「覆盖更新」才会覆盖；
 * 4) 确认后整批单事务写入，全部日报标记 AI 辅助（留痕透明）。
 * 日期类型与加班时长不采用模型输出，由本地日历与工时口径推导，编辑日期/工时时实时重算。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowLeft, Delete, EditPen, MagicStick, WarningFilled } from '@element-plus/icons-vue'
import {
  DAILY_BATCH_MAX_INPUT,
  defaultBatchWorkHours,
  resolveDailySchedule
} from '@shared/daily-batch'
import { effectiveCalendar, resolveDayType, type HolidayCalendar } from '@shared/holiday'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { DAY_TYPE_LABEL, WEEK_CN, fmtHours, parseDate } from '../config/reports'
import type {
  DailyBatchConflictMode,
  DailyBatchDraft,
  DailyBatchImportItem,
  DailyBatchImportResult
} from '@shared/types'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void
  (e: 'imported', result: DailyBatchImportResult): void
}>()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v)
})

/** 用户给出的格式示例（填入示例按钮用） */
const SAMPLE_TEXT = [
  '2026-12-22',
  '1. 参加需求评审，整理会议纪要',
  '2. 完成订单列表接口联调',
  '2026-12-23 修复登录页偶发超时问题，补充回归测试',
  '2026-12-24',
  '1. 编写版本发布说明',
  '2. 配合完成版本上线'
].join('\n')

const inputPlaceholder = [
  '把多天的日报或工作记录直接粘到这里，格式不限。例如：',
  '2026-12-22',
  '1. 参加需求评审，整理会议纪要',
  '2. 完成订单列表接口联调',
  '2026-12-23 修复登录页偶发超时问题…',
  '……'
].join('\n')

/** 默认可再次使用的内置日历（自定义日历读取失败时也回退到它） */
const defaultCalendar = effectiveCalendar(DEFAULT_SETTINGS.holidayCalendar)

interface DraftRow extends DailyBatchDraft {
  /** 稳定的行 key（重排/删除不影响） */
  key: string
  conflictMode: DailyBatchConflictMode
  expanded: boolean
}

const phase = ref<'input' | 'parsing' | 'review'>('input')
const inputText = ref('')
const errorMsg = ref('')
const elapsed = ref(0)
const drafts = ref<DraftRow[]>([])
const warnings = ref<string[]>([])
/** 已有日报映射：date → { id, title } */
const existing = ref<Record<string, { id: number; title: string }>>({})
const checkingExisting = ref(false)
const importing = ref(false)

/** 生效节假日日历（内置 2026 安排 / 用户自定义；主进程识别后渲染层编辑时复用同一口径） */
const calendar = ref<HolidayCalendar>(defaultCalendar)

async function loadCalendar(): Promise<void> {
  try {
    const cfg = await window.moolog.settings.get('holidayCalendar')
    calendar.value = effectiveCalendar(cfg)
  } catch {
    calendar.value = defaultCalendar
  }
}

/* ---- 生命周期：打开重置，关闭/卸载时取消在途识别 ---- */
let requestId = ''
let parseSeq = 0
let existingSeq = 0
let timerId: number | undefined

function stopTimer(): void {
  if (timerId !== undefined) {
    window.clearInterval(timerId)
    timerId = undefined
  }
}

function stopParsing(): void {
  parseSeq++
  existingSeq++
  if (requestId) {
    const id = requestId
    requestId = ''
    void window.moolog.ai.cancel(id)
  }
  stopTimer()
  checkingExisting.value = false
  if (phase.value === 'parsing') phase.value = 'input'
}

function makeRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `batch-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      stopParsing()
      phase.value = 'input'
      inputText.value = ''
      errorMsg.value = ''
      elapsed.value = 0
      drafts.value = []
      warnings.value = []
      existing.value = {}
      importing.value = false
      void loadCalendar()
    } else {
      stopParsing()
    }
  }
)

onBeforeUnmount(() => stopParsing())

/* ---- 第一步：粘贴并识别 ---- */
// 用户修改原文时清掉上一次的错误提示，避免红色报错一直挂着看起来像没改成功
watch(inputText, () => {
  errorMsg.value = ''
})

function fillSample(): void {
  if (phase.value === 'parsing') return
  inputText.value = SAMPLE_TEXT
  errorMsg.value = ''
}

async function startParse(): Promise<void> {
  if (phase.value === 'parsing') return
  const text = inputText.value
  if (!text.trim()) return void ElMessage.warning('请先粘贴要识别的日报内容')
  if (text.length > DAILY_BATCH_MAX_INPUT) {
    return void ElMessage.warning(`一次最多粘贴 ${DAILY_BATCH_MAX_INPUT} 字，请分成多批识别`)
  }
  errorMsg.value = ''
  phase.value = 'parsing'
  elapsed.value = 0
  stopTimer()
  timerId = window.setInterval(() => {
    elapsed.value++
  }, 1000)
  const seq = ++parseSeq
  const rid = makeRequestId()
  requestId = rid
  try {
    const res = await window.moolog.ai.parseDailyBatch(rid, text)
    if (seq !== parseSeq) return // 已停止 / 已关闭弹窗 / 已发起新请求
    if (!res.ok) {
      errorMsg.value = res.canceled ? '' : res.error
      phase.value = 'input'
      return
    }
    const stamp = Date.now()
    drafts.value = res.value.drafts.map((d, i) => ({
      ...d,
      key: `d${stamp}-${i}`,
      conflictMode: 'skip',
      expanded: false
    }))
    warnings.value = [...res.value.warnings]
    existing.value = {}
    phase.value = 'review'
    await refreshExisting(new Set(drafts.value.map((row) => row.key)))
  } catch (err) {
    if (seq === parseSeq) {
      errorMsg.value = `识别失败：${(err as Error).message}`
      phase.value = 'input'
    }
  } finally {
    if (seq === parseSeq) {
      stopTimer()
      requestId = ''
    }
  }
}

function backToInput(): void {
  if (importing.value) return
  existingSeq++
  checkingExisting.value = false
  phase.value = 'input'
  errorMsg.value = ''
}

/* ---- 第二步：预览核对与编辑 ---- */
const dateCounts = computed(() => {
  const map = new Map<string, number>()
  for (const row of drafts.value) map.set(row.date, (map.get(row.date) ?? 0) + 1)
  return map
})

/** 单行校验：日期重复、必填为空等；返回错误文案，空串表示通过 */
function rowError(row: DraftRow): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return '日期格式无效'
  if ((dateCounts.value.get(row.date) ?? 0) > 1) return '与列表中另一天的日期重复，请修改其中一天的日期'
  if (!row.title.trim()) return '标题不能为空'
  if (!row.content.trim()) return '正文不能为空'
  if (typeof row.workHours !== 'number' || !Number.isFinite(row.workHours) || row.workHours < 0 || row.workHours > 24) {
    return '当日工作时长需在 0~24 小时之间'
  }
  if (row.workHours > 0 && row.overtimeHours > row.workHours) return '加班时长不能超过当日工作时长'
  return ''
}

const hasRowErrors = computed(() => drafts.value.some((row) => !!rowError(row)))

/** 录入计数：新增 / 覆盖 / 保留原篇（跳过） */
const counts = computed(() => {
  let create = 0
  let update = 0
  let skip = 0
  for (const row of drafts.value) {
    const hit = existing.value[row.date]
    if (!hit) create++
    else if (row.conflictMode === 'overwrite') update++
    else skip++
  }
  return { create, update, skip, total: create + update }
})

function weekdayOf(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return ''
  const d = parseDate(date)
  return Number.isNaN(d.getTime()) ? '' : `周${WEEK_CN[d.getDay()]}`
}

/** 按当前日历与工时重算日期类型/加班；若工时来自默认值，日期变化时先换为新日期的默认工时 */
function applySchedule(row: DraftRow, resetInferred = false): void {
  if (resetInferred && row.workHoursInferred) {
    row.workHours = defaultBatchWorkHours(resolveDayType(row.date, calendar.value))
  }
  const s = resolveDailySchedule(row.date, row.workHours, calendar.value)
  row.dayType = s.dayType
  row.overtimeHours = s.overtimeHours
}

function onDateChange(row: DraftRow): void {
  row.conflictMode = 'skip'
  applySchedule(row, true)
  void refreshExisting(new Set([row.key]))
}

function onHoursChange(row: DraftRow): void {
  if (typeof row.workHours !== 'number' || !Number.isFinite(row.workHours)) row.workHours = 0
  row.workHoursInferred = false
  applySchedule(row, false)
}

function toggleExpand(row: DraftRow): void {
  row.expanded = !row.expanded
}

function removeDraft(row: DraftRow): void {
  drafts.value = drafts.value.filter((r) => r.key !== row.key)
}

/**
 * 刷新“日期是否已有日报”（初识别、改日期后调用）。
 * resetKeys 指定需要把冲突选择重置为“保留原篇”的行；新识别时全部重置。
 */
async function refreshExisting(resetKeys: ReadonlySet<string>): Promise<void> {
  const seq = ++existingSeq
  const dates = [
    ...new Set(drafts.value.map((r) => r.date).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
  ]
  checkingExisting.value = true
  try {
    const map = dates.length ? await window.moolog.report.existingDailies(dates) : {}
    if (seq !== existingSeq) return
    existing.value = map
    for (const row of drafts.value) {
      if (!map[row.date] || resetKeys.has(row.key)) row.conflictMode = 'skip'
    }
  } catch (err) {
    if (seq === existingSeq) ElMessage.error(`检查已有日报失败：${(err as Error).message}`)
  } finally {
    if (seq === existingSeq) checkingExisting.value = false
  }
}

/* ---- 第三步：确认录入（覆盖需二次确认） ---- */
function handleBeforeClose(done: () => void): void {
  if (importing.value) return // 录入事务进行中，避免关闭丢失结果提示
  done()
}

async function confirmImport(): Promise<void> {
  if (importing.value) return
  if (!drafts.value.length) return void ElMessage.warning('没有可录入的草稿')
  if (hasRowErrors.value) return void ElMessage.warning('请先修正标红的草稿')
  if (checkingExisting.value) return void ElMessage.info('正在核对已有日报，请稍候')
  if (counts.value.total === 0) {
    return void ElMessage.warning('已有日报的日期均选择了「保留原篇」，当前没有可写入的日报')
  }
  if (counts.value.update > 0) {
    try {
      await ElMessageBox.confirm(
        `有 ${counts.value.update} 篇已有日报将被覆盖更新（标题与正文替换为下面核对的内容，保留原记录 id）。\n覆盖后不可撤销；另有 ${counts.value.create} 篇将新增。`,
        '覆盖已有日报？',
        {
          type: 'warning',
          confirmButtonText: '确认覆盖并录入',
          cancelButtonText: '再核对一下'
        }
      )
    } catch {
      return
    }
  }
  const items: DailyBatchImportItem[] = drafts.value.map((row) => ({
    date: row.date,
    title: row.title.trim(),
    content: row.content.trim(),
    workHours: row.workHours,
    overtimeHours: row.overtimeHours,
    dayType: row.dayType,
    conflictMode: existing.value[row.date] ? row.conflictMode : 'skip'
  }))
  importing.value = true
  try {
    const res = await window.moolog.report.importBatch(items)
    if (!res.ok) {
      ElMessage.error(res.error)
      return
    }
    const r = res.value
    const parts = [`已新增 ${r.created} 篇`]
    if (r.updated) parts.push(`覆盖更新 ${r.updated} 篇`)
    if (r.skipped) parts.push(`保留原篇 ${r.skipped} 篇`)
    ElMessage.success(parts.join('，'))
    emit('imported', r)
    visible.value = false
  } catch (err) {
    ElMessage.error(`批量录入失败，未写入任何日报：${(err as Error).message}`)
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    title="AI 批量补录日报"
    width="860px"
    top="4vh"
    :close-on-click-modal="false"
    :before-close="handleBeforeClose"
    class="batch-import-dialog"
  >
    <div class="batch-flow">
      <div class="batch-steps" aria-label="操作步骤">
        <div class="batch-step" :class="{ active: phase !== 'review', done: phase === 'review' }">
          <span>{{ phase === 'review' ? '✓' : '1' }}</span>粘贴多天记录
        </div>
        <i class="step-line" />
        <div class="batch-step" :class="{ active: phase === 'review' }"><span>2</span>核对并录入</div>
      </div>

      <!-- 第一步：粘贴原文 + 识别中状态 -->
      <template v-if="phase !== 'review'">
        <p class="batch-lead">
          漏写了好几天？把别处记的工作记录一次粘进来，格式不限。AI 负责按日期拆成独立日报，
          <b>核对后才会写入</b>。
        </p>
        <div class="input-label-row">
          <span class="field-label">粘贴内容</span>
          <div class="input-actions">
            <el-button link type="primary" size="small" :disabled="phase === 'parsing'" @click="fillSample">填入示例</el-button>
            <span class="char-count">{{ inputText.length }} / {{ DAILY_BATCH_MAX_INPUT }}</span>
          </div>
        </div>
        <el-input
          v-model="inputText"
          type="textarea"
          :rows="12"
          :maxlength="DAILY_BATCH_MAX_INPUT"
          resize="vertical"
          spellcheck="false"
          :disabled="phase === 'parsing'"
          class="batch-textarea"
          :placeholder="inputPlaceholder"
          aria-label="待识别的多天工作记录"
        />
        <div v-if="phase === 'parsing'" class="parsing-box" role="status" aria-live="polite">
          <span class="parsing-spinner" aria-hidden="true" />
          <div>
            <div class="parsing-title">AI 正在拆分 {{ inputText.trim().length.toLocaleString() }} 字原文…</div>
            <div class="parsing-sub">
              正在识别日期、工时与工作事项，已用时 {{ elapsed }} 秒。长文或推理型模型可能需要多等一会儿，可随时停止。
            </div>
          </div>
        </div>
        <el-alert v-if="errorMsg" :title="errorMsg" type="error" :closable="false" show-icon style="margin-top: 12px" />
        <div class="privacy-note">
          🔒 点击识别后，粘贴的内容会发送给你在「设置 → AI 助手」配置的模型服务；不点识别不会发送。识别只生成待确认草稿，不直接写入日报。
        </div>
        <div class="format-hint">
          支持各种自然写法：有日期和当天事项即可，不要求固定格式。原文明确写了工时（如
          <code>工时 8 小时</code>、<code>8h</code>）会尽量识别；没写或含义不明确时按日期类型预填默认值（工作日 8h），下一步可修改。
        </div>
      </template>

      <!-- 第二步：逐天核对、编辑与冲突选择 -->
      <template v-else>
        <div v-if="warnings.length" class="warn-box" role="alert">
          <div class="warn-title"><el-icon><WarningFilled /></el-icon>识别提示，请留意核对</div>
          <ul>
            <li v-for="(w, i) in warnings" :key="i">{{ w }}</li>
          </ul>
        </div>
        <div class="review-top">
          <div class="review-title">
            识别到 <b>{{ drafts.length }}</b> 天日报
            <span class="review-sub">· 逐天核对后再录入，可编辑明细或移除误识别项</span>
          </div>
          <el-button link type="primary" size="small" :icon="ArrowLeft" :disabled="importing" @click="backToInput">返回原文</el-button>
        </div>
        <div class="review-summary">
          <span class="sum-pill created">新增 {{ counts.create }} 篇</span>
          <span v-if="counts.update" class="sum-pill updated">覆盖 {{ counts.update }} 篇</span>
          <span v-if="counts.skip" class="sum-pill skipped">保留原篇 {{ counts.skip }} 篇</span>
          <span class="sum-note">日期类型按日历识别 · 加班时长按工时自动推算</span>
        </div>

        <div class="draft-list">
          <div
            v-for="row in drafts"
            :key="row.key"
            class="draft-card"
            :class="{
              existing: !!existing[row.date],
              skip: !!existing[row.date] && row.conflictMode === 'skip',
              invalid: !!rowError(row)
            }"
          >
            <div class="draft-head">
              <span class="draft-date">
                {{ row.date }} <span class="week">{{ weekdayOf(row.date) }}</span>
              </span>
              <span class="daytype-tag" :class="`daytype-${row.dayType}`">
                <span class="dot" />{{ DAY_TYPE_LABEL[row.dayType] }}
              </span>
              <template v-if="existing[row.date]">
                <span class="exists-tag">系统中已有</span>
                <el-radio-group v-model="row.conflictMode" size="small" class="conflict-toggle" :disabled="importing">
                  <el-radio-button value="skip">保留原篇</el-radio-button>
                  <el-radio-button value="overwrite">覆盖更新</el-radio-button>
                </el-radio-group>
              </template>
              <span v-else class="new-tag">新增</span>
              <div class="draft-actions">
                <el-button link type="primary" size="small" :icon="row.expanded ? undefined : EditPen" @click="toggleExpand(row)">
                  {{ row.expanded ? '收起' : '编辑' }}
                </el-button>
                <el-button link type="danger" size="small" :icon="Delete" :disabled="importing" @click="removeDraft(row)">移除</el-button>
              </div>
            </div>

            <div v-if="existing[row.date]" class="existing-note">
              <template v-if="row.conflictMode === 'skip'">
                这一天已有《{{ existing[row.date].title }}》，本次保留原篇、不写入。
              </template>
              <template v-else>
                将用下面的内容覆盖已有日报《{{ existing[row.date].title }}》（保留原记录 id，并标记为 AI 辅助）。
              </template>
            </div>
            <div v-if="rowError(row)" class="row-error">{{ rowError(row) }}</div>

            <!-- 折叠态：核对摘要 -->
            <template v-if="!row.expanded">
              <div class="draft-title">{{ row.title }}</div>
              <div class="draft-content">{{ row.content }}</div>
              <div class="draft-foot">
                <span class="meta-chip">
                  工时 <b>{{ fmtHours(row.workHours) }}h</b>
                  <em v-if="row.workHoursInferred">未注明，按默认</em>
                </span>
                <span v-if="row.overtimeHours > 0" class="ot-badge">加班 +{{ fmtHours(row.overtimeHours) }}h</span>
                <span v-else class="meta-chip muted">无加班</span>
              </div>
            </template>

            <!-- 展开态：编辑明细 -->
            <div v-else class="draft-editor">
              <div class="editor-grid">
                <div class="edit-field">
                  <span class="edit-label">日期</span>
                  <el-date-picker
                    v-model="row.date"
                    type="date"
                    value-format="YYYY-MM-DD"
                    format="YYYY-MM-DD"
                    size="small"
                    :clearable="false"
                    :disabled="importing"
                    style="width: 100%"
                    aria-label="日报日期"
                    @change="onDateChange(row)"
                  />
                </div>
                <div class="edit-field">
                  <span class="edit-label">当日工作时长（小时）</span>
                  <el-input-number
                    v-model="row.workHours"
                    :min="0"
                    :max="24"
                    :step="0.5"
                    :precision="1"
                    size="small"
                    controls-position="right"
                    :disabled="importing"
                    style="width: 100%"
                    aria-label="当日工作时长"
                    @change="onHoursChange(row)"
                  />
                </div>
                <div class="edit-field">
                  <span class="edit-label">日期类型 / 加班（自动）</span>
                  <div class="schedule-box">
                    <span class="daytype-tag" :class="`daytype-${row.dayType}`">
                      <span class="dot" />{{ DAY_TYPE_LABEL[row.dayType] }}
                    </span>
                    <span v-if="row.overtimeHours > 0" class="ot-badge">加班 +{{ fmtHours(row.overtimeHours) }}h</span>
                    <span v-else class="meta-chip muted">无加班</span>
                    <span v-if="row.workHoursInferred" class="inferred-hint">未注明，已按默认</span>
                  </div>
                </div>
              </div>
              <div class="edit-field edit-block">
                <span class="edit-label">标题</span>
                <el-input
                  v-model="row.title"
                  maxlength="100"
                  show-word-limit
                  size="small"
                  :disabled="importing"
                  placeholder="一句话概括当天工作"
                  aria-label="日报标题"
                />
              </div>
              <div class="edit-field edit-block">
                <span class="edit-label">正文（Markdown）</span>
                <el-input
                  v-model="row.content"
                  type="textarea"
                  :rows="5"
                  resize="vertical"
                  :disabled="importing"
                  placeholder="## 今日完成&#10;- 工作事项"
                  aria-label="日报正文"
                />
              </div>
            </div>
          </div>
          <el-empty v-if="!drafts.length" description="已移除全部草稿，可返回原文重新识别" :image-size="60" />
        </div>
      </template>
    </div>

    <template #footer>
      <div class="batch-footer">
        <template v-if="phase === 'review'">
          <span class="footer-hint">
            <template v-if="!drafts.length">草稿已全部移除，可返回原文重新识别</template>
            <template v-else-if="hasRowErrors">请先修正标红的草稿</template>
            <template v-else-if="checkingExisting">正在核对已有日报…</template>
            <template v-else-if="counts.total === 0">已有日报均选择「保留原篇」，当前没有可写入的日报</template>
            <template v-else>确认后整批一次写入本机数据库，任一篇失败会整批回滚</template>
          </span>
          <div class="footer-actions">
            <el-button :disabled="importing" @click="backToInput">返回原文</el-button>
            <el-button
              type="primary"
              :loading="importing"
              :disabled="hasRowErrors || checkingExisting || counts.total === 0"
              @click="confirmImport"
            >
              {{ importing ? '正在录入…' : `确认录入 ${counts.total} 篇` }}
            </el-button>
          </div>
        </template>
        <template v-else>
          <span class="footer-hint">
            {{ phase === 'parsing' ? '识别中可随时停止；关闭弹窗也会取消本次识别' : '识别只生成待核对草稿，不会自动写入日报' }}
          </span>
          <div class="footer-actions">
            <el-button :disabled="importing" @click="visible = false">{{ phase === 'parsing' ? '关闭' : '取消' }}</el-button>
            <el-button v-if="phase === 'parsing'" type="warning" plain @click="stopParsing">停止识别</el-button>
            <el-button v-else type="primary" :icon="MagicStick" :disabled="!inputText.trim()" @click="startParse">AI 识别日报</el-button>
          </div>
        </template>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.batch-flow { min-height: 280px; }
.batch-steps { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.batch-step {
  display: inline-flex; align-items: center; gap: 7px;
  font-size: 12px; font-weight: 600; color: var(--text-muted); white-space: nowrap;
}
.batch-step span {
  width: 20px; height: 20px; border-radius: 50%;
  display: inline-flex; align-items: center; justify-content: center;
  font-size: 11px; background: var(--thead-bg); border: 1px solid var(--border); color: var(--text-muted);
}
.batch-step.active { color: var(--primary); }
.batch-step.active span { background: var(--primary); color: #fff; border-color: var(--primary); }
.batch-step.done { color: var(--text-secondary); }
.batch-step.done span { background: var(--primary-tint); color: var(--primary); border-color: var(--primary-tint-2); }
.step-line { flex: 1; height: 1px; background: var(--border-light); }
.batch-lead { margin: 0 0 12px; color: var(--text-secondary); font-size: 13px; line-height: 1.7; }
.batch-lead b { color: var(--text); }
.input-label-row { display: flex; align-items: center; justify-content: space-between; margin-bottom: 7px; }
.field-label { font-size: 12px; font-weight: 700; color: var(--text-secondary); }
.input-actions { display: flex; align-items: center; gap: 12px; }
.char-count { font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
.batch-textarea :deep(.el-textarea__inner) {
  font-size: 13px; line-height: 1.75; border-radius: 10px; padding: 12px 14px; font-family: inherit;
}
.parsing-box {
  display: flex; align-items: center; gap: 12px; margin-top: 10px; padding: 10px 14px;
  border: 1px solid var(--primary-tint-2); background: var(--primary-tint); border-radius: 10px;
}
.parsing-spinner {
  width: 18px; height: 18px; flex-shrink: 0; border-radius: 50%;
  border: 2px solid var(--primary-tint-2); border-top-color: var(--primary);
  animation: batch-spin .8s linear infinite;
}
@keyframes batch-spin { to { transform: rotate(360deg); } }
.parsing-title { font-size: 12.5px; font-weight: 600; color: var(--text); }
.parsing-sub { font-size: 11.5px; color: var(--text-muted); line-height: 1.6; margin-top: 2px; }
.privacy-note { margin-top: 12px; font-size: 11.5px; color: var(--text-muted); line-height: 1.65; }
.format-hint { margin-top: 6px; font-size: 11.5px; color: var(--text-muted); line-height: 1.65; }
.format-hint code {
  font-family: ui-monospace, Consolas, monospace; background: var(--thead-bg);
  border: 1px solid var(--border-light); border-radius: 4px; padding: 0 5px; font-size: 11px; color: var(--text-secondary);
}

.warn-box {
  margin-bottom: 12px; padding: 10px 12px; border: 1px solid var(--warn-border);
  background: var(--warn-bg); border-radius: 10px; color: var(--warn-fg);
}
.warn-title { display: flex; align-items: center; gap: 6px; font-size: 12.5px; font-weight: 700; margin-bottom: 4px; }
.warn-box ul { margin: 0; padding-left: 18px; font-size: 12px; line-height: 1.7; }
.review-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 8px; }
.review-title { font-size: 13.5px; font-weight: 600; color: var(--text); }
.review-title b { color: var(--primary); font-size: 16px; }
.review-sub { font-size: 11.5px; font-weight: 400; color: var(--text-muted); }
.review-summary { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.sum-pill { font-size: 11.5px; padding: 2px 9px; border-radius: 12px; border: 1px solid transparent; font-weight: 600; }
.sum-pill.created { color: var(--primary); background: var(--primary-tint); border-color: var(--primary-tint-2); }
.sum-pill.updated { color: var(--warn-fg); background: var(--warn-bg); border-color: var(--warn-border); }
.sum-pill.skipped { color: var(--text-muted); background: var(--thead-bg); border-color: var(--border-light); font-weight: 500; }
.sum-note { margin-left: auto; font-size: 11px; color: var(--text-muted); }

.draft-list { display: flex; flex-direction: column; gap: 9px; max-height: 46vh; overflow-y: auto; padding-right: 4px; }
.draft-card {
  border: 1px solid var(--border-light); border-radius: 12px; background: var(--card);
  padding: 11px 13px; transition: border-color .16s, background .16s;
}
.draft-card.existing { border-color: var(--warn-border); }
.draft-card.skip { background: var(--thead-bg); }
.draft-card.skip .draft-title, .draft-card.skip .draft-content { opacity: .62; }
.draft-card.invalid { border-color: var(--danger-border); }
.draft-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.draft-date { display: inline-flex; align-items: baseline; gap: 5px; font-weight: 700; color: var(--text); font-size: 13.5px; margin-right: 2px; }
.draft-date .week { font-size: 11px; font-weight: 500; color: var(--text-muted); }
.new-tag {
  font-size: 10.5px; padding: 2px 7px; border-radius: 7px; font-weight: 600;
  color: var(--primary); background: var(--primary-tint); border: 1px solid var(--primary-tint-2);
}
.exists-tag {
  font-size: 10.5px; padding: 2px 7px; border-radius: 7px; font-weight: 600;
  color: var(--warn-fg); background: var(--warn-bg); border: 1px solid var(--warn-border);
}
.conflict-toggle { margin-left: 2px; }
.conflict-toggle :deep(.el-radio-button__inner) { padding: 4px 9px; font-size: 11.5px; }
.draft-actions { margin-left: auto; display: flex; align-items: center; gap: 2px; }
.existing-note { margin-top: 6px; font-size: 11.5px; color: var(--warn-fg); line-height: 1.6; word-break: break-word; }
.row-error { margin-top: 6px; font-size: 11.5px; color: var(--danger); font-weight: 600; }
.draft-title { margin-top: 8px; font-size: 13.5px; font-weight: 700; color: var(--text); line-height: 1.5; word-break: break-word; }
.draft-content {
  margin-top: 4px; font-size: 12.5px; color: var(--text-secondary); line-height: 1.65;
  white-space: pre-line; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical;
  overflow: hidden; word-break: break-word;
}
.draft-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.meta-chip {
  display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--text-secondary);
  background: var(--thead-bg); border: 1px solid var(--border-light); border-radius: 8px; padding: 2px 8px;
}
.draft-card.skip .meta-chip { background: var(--card); }
.meta-chip b { font-weight: 700; color: var(--text); }
.meta-chip em { font-style: normal; font-size: 10.5px; color: var(--text-muted); }
.meta-chip.muted { color: var(--text-muted); }
.inferred-hint { font-size: 11px; color: var(--warn-fg); }
.draft-editor { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--border-light); }
.editor-grid { display: grid; grid-template-columns: 1fr 1fr 1.25fr; gap: 10px; }
.edit-field { display: block; min-width: 0; }
.edit-block { margin-top: 10px; }
.edit-label { display: block; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); margin-bottom: 4px; }
.schedule-box { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-height: 24px; padding-top: 1px; }
.draft-editor :deep(.el-textarea__inner) { font-family: inherit; font-size: 12.5px; line-height: 1.65; }

.batch-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.footer-hint { font-size: 11.5px; color: var(--text-muted); text-align: left; line-height: 1.5; }
.footer-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.footer-actions .el-button + .el-button { margin-left: 0; }

@media (max-width: 720px) {
  .editor-grid { grid-template-columns: 1fr; }
  .draft-list { max-height: 38vh; }
  .footer-hint { display: none; }
  .sum-note { margin-left: 0; width: 100%; }
}
</style>
