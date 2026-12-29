<script setup lang="ts">
/**
 * 报表编辑视图：新建 / 编辑复用（route.params.id = new 表示新建）。
 * 日报：日期选择后智能默认日期类型（内置节假日 / 自定义日历解析，调休补班 > 法定节假日 > 周末规则），
 * 用户手动选择始终优先；加班时长按日期类型与工时自动推导，允许手改覆盖。
 * 草稿防丢：编辑中的内容防抖写入 localStorage（崩溃 / 误离开兜底），
 * 再次进入同页且与已保存内容确有差异时恢复（可一键放弃），保存成功后清除。
 * 编辑器增强：Ctrl+S 保存、Markdown 快捷工具栏、Tab 缩进、复制 Markdown、预览切换。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft, CopyDocument } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, REPORT_TYPES, applyDailyTemplate, fmtDate } from '../config/reports'
import { renderMarkdown } from '../utils/markdown'
import { effectiveCalendar, resolveDayType } from '@shared/holiday'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { defaultOvertime } from '@shared/overtime'
import { appendScratchMarkdown } from '@shared/scratch'
import type { DayType, HolidayCalendarSettings, Report, ReportType } from '@shared/types'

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
/** 正文（Markdown） */
const content = ref('')
/** 用户是否手动改过日期类型 / 工时（未改过则跟随智能默认） */
const daytypeTouched = ref(false)
const workHoursTouched = ref(false)
/** 加班时长是否仍为自动推导（用户手动输入后锁定，不再随工时/日期类型重算） */
const overtimeAuto = ref(true)
const previewMode = ref<'edit' | 'preview'>('edit')
/** AI 辅助标记：AI「采用并编辑」带入的初稿为 true；编辑已有记录沿用原值 */
const aiAssisted = ref(false)
/** 节假日与调休设置（日期类型智能默认的数据源，按日期年份取生效日历） */
const holidayCfg = ref<HolidayCalendarSettings>({ ...DEFAULT_SETTINGS.holidayCalendar })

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
/**
 * 草稿键：编辑已有记录按 id；新建按类型 + 触发入口（today/date/blank）区分，
 * 避免「补昨天」的新建页恢复今天新写页的草稿。
 */
const draftEntry = computed(() => {
  if (route.params.id !== 'new') return String(route.params.id)
  if (type.value !== 'daily') return 'new'
  if (route.query.date) return `new:${String(route.query.date)}`
  return route.query.today ? 'new:today' : 'new:blank'
})
const draftKey = computed(() => `moolog:draft:${type.value}:${draftEntry.value}`)
/** 装载 / 恢复期间挂起自动保存（避免回填触发写入） */
let restoring = true
let draftTimer: number | undefined
/** 待落盘的草稿快照：键在编辑当场固定，切页时也能写回上一篇而非新页面的键 */
let pendingDraft: { key: string; payload: string } | null = null
/** 装载完成时的表单快照（不含草稿）：判断草稿是否真的改过 */
let savedSnapshot = ''
/** 当前页面恢复了本地草稿（显示横幅，可放弃） */
const draftRestored = ref(false)
/** 最近一次自动保存时间（HH:mm，显示在工具栏） */
const draftSavedAt = ref('')
/** 新建日报的模板源（改日期时同步替换模板占位符） */
const dailyTpl = ref('')
let lastAppliedDate = ''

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

/** 立即落盘待写草稿：返回 / 切页 / 关闭窗口时同步兜底，避免 600ms 防抖窗口内丢内容 */
function flushPendingDraft(): void {
  window.clearTimeout(draftTimer)
  draftTimer = undefined
  if (restoring || !pendingDraft) return
  const { key, payload } = pendingDraft
  pendingDraft = null
  if (payload === savedSnapshot) {
    localStorage.removeItem(key) // 内容已退回已保存版本：旧草稿也必须同步清掉
    return
  }
  localStorage.setItem(key, payload)
  draftSavedAt.value = fmtClock(new Date())
}

/** 表单变化 → 记录当前页面的草稿键与快照，防抖 600ms 落盘 */
watch(
  [title, periodStart, periodEnd, dayType, workHours, overtimeHours, content],
  () => {
    if (restoring) return
    window.clearTimeout(draftTimer)
    pendingDraft = { key: draftKey.value, payload: JSON.stringify(fieldsObj()) }
    draftTimer = window.setTimeout(flushPendingDraft, 600)
  },
  { flush: 'sync' }
)
function fmtClock(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 日期类型选项：由共享标签派生，避免两处维护 */
const DAY_TYPE_OPTIONS = (Object.entries(DAY_TYPE_LABEL) as Array<[DayType, string]>).map(([value, label]) => ({ value, label }))

/** 按日期取生效日历（默认内置国务院安排；自定义模式以用户文本为准） */
function calendarOn(dateStr: string): { holidays: Set<string>; workdays: Set<string> } {
  if (!dateStr) return { holidays: new Set(), workdays: new Set() }
  return effectiveCalendar(holidayCfg.value, Number(dateStr.slice(0, 4)))
}

/** 日期类型提示文案 */
const dateHint = computed(() => {
  if (daytypeTouched.value) return '已手动调整（法定节假日 / 调休补班以此为准）'
  const mode = holidayCfg.value.mode === 'custom' ? '自定义日历' : '内置节假日安排'
  return `按${mode}自动识别（周末休息日、法定节假日、调休补班），可手动改`
})

/** 出勤区块标题：休息日来加班时给出明确场景提示 */
const attendanceTitle = computed(() => {
  if (dayType.value === 'workday') return '当日出勤'
  return overtimeHours.value > 0 ? '当日出勤 · 休息日加班' : '当日出勤 · 未出勤'
})

/** 日期变化 → 智能默认日期类型（用户未手动改过时；按生效节假日日历解析） */
watch(
  () => periodStart.value,
  (ds) => {
    if (!isDaily.value || !ds) return
    if (!daytypeTouched.value) dayType.value = resolveDayType(ds, calendarOn(ds))
    // 新建日报：内容仍是模板占位符渲染结果时，随日期更新 {{date}} / {{week}}
    if (isNew.value && dailyTpl.value && content.value === applyDailyTemplate(dailyTpl.value, lastAppliedDate || fmtDate(new Date()))) {
      content.value = applyDailyTemplate(dailyTpl.value, ds)
      lastAppliedDate = ds
    }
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
    if (v) {
      overtimeAuto.value = true
      overtimeHours.value = Math.max(defaultOvertime(dayType.value, workHours.value), 0.5)
    } else {
      overtimeHours.value = 0
      overtimeAuto.value = true
    }
  }
})

/** 日期类型切换（含智能默认触发）→ 工时跟随默认（工作日 8，休息日/节假日 0），除非用户改过工时；
 *  若加班时长为自动推导，随之重算 */
watch(
  () => dayType.value,
  (t) => {
    if (!workHoursTouched.value) {
      workHours.value = defaultWorkHours(t)
    }
    if (hasOvertime.value && overtimeAuto.value) {
      overtimeHours.value = Math.max(defaultOvertime(t, workHours.value), 0.5)
    }
  }
)

/** 工时变化 → 若加班时长仍是自动推导且有加班，重算为「超出 8 小时部分 / 休息日全部工时」 */
watch(
  () => workHours.value,
  (h) => {
    if (hasOvertime.value && overtimeAuto.value) {
      // 自动模式下必须同步归零：否则工时调回 8h 后仍残留此前的 2h 虚假加班
      overtimeHours.value = Math.max(defaultOvertime(dayType.value, h), 0)
    }
  }
)

/** 加班时长手动修改 → 锁定为手动值（不再自动跟随） */
function onOvertimeManualChange(): void {
  overtimeAuto.value = false
}

/** 校验提示：加班时长大于当日工时（工时 0 为未出勤，允许只记加班） */
const overtimeExceeds = computed(() => isDaily.value && workHours.value > 0 && overtimeHours.value > workHours.value)

/** Markdown 预览 HTML（DOMPurify 净化后渲染，正文与 AI 输出一律视为不可信输入） */
const previewHtml = computed(() => renderMarkdown(content.value))

/** 新建非日报：按类型预填当前统计期间（用户可改） */
function currentPeriodFor(t: ReportType): { start: string; end: string } {
  const now = new Date()
  const y = now.getFullYear()
  const m = now.getMonth()
  const today = fmtDate(now)
  const d = (yy: number, mm: number, dd: number) => fmtDate(new Date(yy, mm, dd))
  if (t === 'weekly') {
    const monday = new Date(now)
    monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
    const sunday = new Date(monday)
    sunday.setDate(monday.getDate() + 6)
    return { start: fmtDate(monday), end: fmtDate(sunday) }
  }
  if (t === 'monthly') return { start: d(y, m, 1), end: d(y, m + 1, 0) }
  if (t === 'quarterly') {
    const q = Math.floor(m / 3) * 3
    return { start: d(y, q, 1), end: d(y, q + 3, 0) }
  }
  if (t === 'halfYearly') {
    const h = m < 6 ? 0 : 6
    return { start: d(y, h, 1), end: d(y, h + 6, 0) }
  }
  if (t === 'yearly') return { start: d(y, 0, 1), end: d(y, 11, 31) }
  return { start: today, end: today }
}

/**
 * 装载页面：基础数据（新建空表单 / 已有记录）→ 本地草稿或 AI 草稿（路由 state）。
 * 装载完成后记下快照，供草稿判断「是否真的改过」。
 */
async function load(): Promise<void> {
  flushPendingDraft()
  restoring = true
  draftRestored.value = false
  draftSavedAt.value = ''
  previewMode.value = 'edit'
  const cfg = await window.moolog.settings.get('holidayCalendar')
  holidayCfg.value = cfg
  if (isNew.value) {
    reportId.value = null
    title.value = ''
    content.value = ''
    daytypeTouched.value = false
    workHoursTouched.value = false
    overtimeAuto.value = true
    aiAssisted.value = false
    periodStart.value = ''
    periodEnd.value = ''
    if (isDaily.value) {
      // 触发入口带日期（写今日 / 补昨天 / 日历点选），否则留空由用户选
      periodStart.value = route.query.date ? String(route.query.date) : route.query.today === '1' ? fmtDate(new Date()) : ''
      workHours.value = 8
      overtimeHours.value = 0
      const tpl = await window.moolog.settings.get('dailyTemplate')
      dailyTpl.value = tpl.content
      lastAppliedDate = periodStart.value || fmtDate(new Date())
      content.value = applyDailyTemplate(tpl.content, lastAppliedDate)
      if (periodStart.value) {
        dayType.value = resolveDayType(periodStart.value, calendarOn(periodStart.value))
        if (!workHoursTouched.value) workHours.value = defaultWorkHours(dayType.value)
      }
    } else {
      // 非日报新建：按类型预填当前周期区间
      const p = currentPeriodFor(type.value)
      periodStart.value = p.start
      periodEnd.value = p.end
      workHours.value = 0
      overtimeHours.value = 0
      dayType.value = 'workday'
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
    overtimeAuto.value = r.overtimeHours > 0 && Math.abs(r.overtimeHours - defaultOvertime(r.dayType, r.workHours)) < 0.001
  }
  savedSnapshot = JSON.stringify(fieldsObj())

  // AI 弹窗「采用并编辑」经路由 state 传入草稿：覆盖在基础数据之上（新建与已有日报都适用）；
  // 读完即清（防刷新重复带入）
  const stateDraft = (history.state as { moologDraft?: Partial<DraftPayload>; moologScratch?: string } | null)?.moologDraft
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

  // 速记一键带入：把速记条目追加到正文（新建 / 已有日报都适用；AI 帮写也可带入）
  const stateScratch = (history.state as { moologScratch?: string } | null)?.moologScratch
  if (stateScratch) {
    history.replaceState({ ...history.state, moologScratch: undefined }, '')
    appendScratch(stateScratch)
  }

  // 等回填触发的 watcher 跑完再放开自动保存
  void nextTick(() => {
    restoring = false
  })
}

/** 把速记文本追加到日报正文（已有「## 今日速记」分节则追加到节内末尾） */
function appendScratch(text: string): void {
  const next = appendScratchMarkdown(content.value, text)
  if (next !== content.value) content.value = next
}

/** 放弃恢复的草稿：清掉后按已保存内容重新装载 */
function discardDraft(): void {
  pendingDraft = null // 尚未触发的防抖落盘会自行跳过
  clearDraft()
  void load()
}

/** 保存：校验 → 提交 → 清草稿 → 返回列表 */
async function save(): Promise<void> {
  if (saving.value) return
  if (!title.value.trim()) return void ElMessage.warning('请填写标题')
  if (!periodStart.value || (!isDaily.value && !periodEnd.value)) return void ElMessage.warning('请选择日期')
  if (!isDaily.value && periodEnd.value < periodStart.value) return void ElMessage.warning('结束日期不能早于开始日期')
  if (overtimeExceeds.value) return void ElMessage.warning('加班时长不能超过当日工作时长')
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
    pendingDraft = null // 保存成功后禁止卸载/防抖再把旧草稿写回去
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

/* ---- 编辑器增强：Ctrl+S、Markdown 工具栏、Tab 缩进、复制 ---- */
const contentRef = ref<{ textarea?: HTMLTextAreaElement } | null>(null)

/** 取正文 textarea 当前选区（无焦点则追加到末尾） */
function selection(): { start: number; end: number; value: string } {
  const ta = contentRef.value?.textarea
  const value = content.value
  if (!ta) return { start: value.length, end: value.length, value }
  return { start: ta.selectionStart ?? value.length, end: ta.selectionEnd ?? value.length, value }
}

/** 在光标处插入 Markdown 片段（选中文本包裹） */
function insertMarkdown(before: string, after = '', placeholder = ''): void {
  previewMode.value = 'edit'
  const { start, end, value } = selection()
  const selected = value.slice(start, end) || placeholder
  content.value = `${value.slice(0, start)}${before}${selected}${after}${value.slice(end)}`
  const cursor = start + before.length + selected.length + after.length
  void nextTick(() => {
    const ta = contentRef.value?.textarea
    if (ta) {
      ta.focus()
      ta.setSelectionRange(cursor, cursor)
    }
  })
}

/** 行首插入前缀（标题 / 列表 / 引用） */
function insertLinePrefix(prefix: string, placeholder: string): void {
  previewMode.value = 'edit'
  const { start, end, value } = selection()
  const lineStart = value.lastIndexOf('\n', Math.max(0, start - 1)) + 1
  const selected = value.slice(lineStart, Math.max(end, start)) || placeholder
  const lines = selected.split('\n').map((l) => `${prefix}${l}`).join('\n')
  content.value = `${value.slice(0, lineStart)}${lines}${value.slice(Math.max(end, start))}`
  const cursor = lineStart + lines.length
  void nextTick(() => {
    const ta = contentRef.value?.textarea
    if (ta) {
      ta.focus()
      ta.setSelectionRange(cursor, cursor)
    }
  })
}

/** 正文键盘：Tab 缩进；Shift+Tab / Esc 可正常离开编辑器，避免键盘陷阱 */
function onEditorKeydown(e: Event | KeyboardEvent): void {
  if (!(e instanceof KeyboardEvent)) return
  if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
    e.preventDefault()
    insertMarkdown('  ', '', '')
  } else if (e.key === 'Escape') {
    (e.target as HTMLElement | null)?.blur()
  }
}

async function copyMarkdown(): Promise<void> {
  if (!content.value.trim()) return void ElMessage.warning('正文为空')
  try {
    await window.moolog.app.copyText(content.value)
    ElMessage.success('已复制 Markdown')
  } catch {
    ElMessage.error('复制失败，请稍后重试')
  }
}

/** Ctrl+S / Cmd+S 保存（页面内生效） */
function onKeydown(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void save()
  }
}

onMounted(() => {
  void load()
  window.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', flushPendingDraft)
})
watch(() => route.fullPath, () => void load())
onBeforeUnmount(() => {
  flushPendingDraft()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', flushPendingDraft)
})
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
.ot-box.exceed {
  border-color: var(--danger-border);
  background: var(--danger-bg);
}
.ot-text {
  font-size: 13px;
  color: var(--text-secondary);
  white-space: nowrap;
}
.ot-box.on .ot-text { color: var(--primary); font-weight: 600 }
.ot-input { flex: 1; min-width: 110px }
.ot-placeholder { font-size: 12px; color: var(--text-muted) }
.ot-warn { font-size: 11.5px; color: var(--danger); margin-top: 5px }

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
  gap: 10px;
  flex-wrap: wrap;
}
.content-label-left {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.req {
  color: var(--danger);
  font-style: normal;
  margin-right: 4px;
}
.draft-status {
  font-size: 11px;
  color: var(--text-muted);
}
.content-label-right {
  display: flex;
  align-items: center;
  gap: 8px;
}
/* 预览框撑满表单宽度（表单项内容区是 flex 容器，默认会收缩成内容宽） */
.md-preview {
  width: 100%;
  box-sizing: border-box;
}
/* Markdown 工具栏：轻量图标文字按钮，跟随主题 */
.md-toolbar {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  width: 100%;
  padding: 6px 8px;
  margin-bottom: 6px;
  border: 1px solid var(--border-light);
  border-radius: 9px;
  background: var(--thead-bg);
}
.md-tool {
  border: 0;
  background: none;
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 12px;
  padding: 4px 8px;
  border-radius: 6px;
  cursor: pointer;
  transition: background .15s, color .15s;
}
.md-tool:hover {
  background: var(--primary-tint);
  color: var(--primary);
}
.md-tool-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--text-muted);
  padding-right: 4px;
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
      <h2 style="font-size: 26px; font-weight: 800; letter-spacing: -.02em; margin: 0">{{ pageTitle }}</h2>
      <span v-if="aiAssisted && !isNew" class="ai-tag" title="初稿由 AI 辅助生成">✨ AI 初稿</span>
      <span style="margin-left: auto; font-size: 11.5px; color: var(--text-muted)">Ctrl+S 保存</span>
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
                <div class="ot-box" :class="{ on: hasOvertime, exceed: overtimeExceeds }">
                  <el-switch v-model="hasOvertime" />
                  <span class="ot-text">{{ hasOvertime ? '有加班' : '无加班' }}</span>
                  <el-input-number
                    v-if="hasOvertime"
                    v-model="overtimeHours"
                    :min="0.5"
                    :max="24"
                    :step="0.5"
                    :precision="1"
                    controls-position="right"
                    class="ot-input"
                    @change="onOvertimeManualChange"
                  />
                  <span v-else class="ot-placeholder">打开开关自动算加班时长</span>
                </div>
                <div v-if="overtimeExceeds" class="ot-warn">加班时长（{{ overtimeHours }}h）不能超过当日工时（{{ workHours }}h）</div>
              </div>
            </div>

            <div class="block-foot">{{ attendanceTitle }} · 打开加班开关后按日期类型自动预填（工作日 = 工时 − 8，休息日 / 节假日 = 全部工时），可手动修改；统计时按日期类型折算</div>
          </section>
        </template>

        <!-- 非日报：期间范围 -->
        <section v-else class="form-block">
          <div class="block-head">
            <span class="block-title">统计期间</span>
            <span class="block-note">该报告覆盖的日期范围（新建时已按类型预填当前周期，可修改）</span>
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
              <div class="content-label-left">
                <span><i class="req">*</i>正文（Markdown）</span>
                <span v-if="draftSavedAt" class="draft-status">草稿已自动保存 {{ draftSavedAt }}</span>
              </div>
              <div class="content-label-right">
                <el-button link type="primary" :icon="CopyDocument" @click="copyMarkdown">复制</el-button>
                <el-segmented
                  :model-value="previewMode"
                  :options="[
                    { label: '编辑', value: 'edit' },
                    { label: '预览', value: 'preview' }
                  ]"
                  @change="(v: unknown) => (previewMode = v as 'edit' | 'preview')"
                />
              </div>
            </div>
          </template>
          <div v-if="previewMode === 'edit'" class="md-toolbar">
            <button class="md-tool" title="二级标题" @click="insertLinePrefix('## ', '小标题')">H2</button>
            <button class="md-tool" title="无序列表" @click="insertLinePrefix('- ', '列表项')">列表</button>
            <button class="md-tool" title="加粗" @click="insertMarkdown('**', '**', '加粗文字')"><b>B</b></button>
            <button class="md-tool" title="行内代码" @click="insertMarkdown('`', '`', 'code')">{ }</button>
            <button class="md-tool" title="代码块" @click="insertMarkdown('\n```\n', '\n```\n', 'code')">代码块</button>
            <button class="md-tool" title="表格" @click="insertMarkdown('\n| 指标 | 优化前 | 优化后 |\n| --- | --- | --- |\n| ', ' |  |  |\n', '')">表格</button>
            <span class="md-tool-hint">Tab 缩进两步 · Shift+Tab 离开</span>
          </div>
          <el-input
            v-if="previewMode === 'edit'"
            ref="contentRef"
            v-model="content"
            type="textarea"
            :rows="14"
            spellcheck="false"
            placeholder="## 今日完成&#10;- 完成了……&#10;&#10;## 明日计划&#10;- 计划……&#10;&#10;## 问题与风险&#10;- 无"
            style="font-family: inherit"
            @keydown="onEditorKeydown"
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
