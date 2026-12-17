<script setup lang="ts">
/**
 * 报表编辑视图：新建 / 编辑复用（route.params.id = new 表示新建）。
 * 日报：日期选择后智能默认日期类型（周一~五工作日 / 周六日周末），
 * 法定节假日与调休补班由用户手动调整；加班时长 0.5 步进。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft } from '@element-plus/icons-vue'
import { marked } from 'marked'
import { REPORT_TYPES, fmtDate, smartDayType } from '../config/reports'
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

/** 日期类型选项 */
const DAY_TYPE_OPTIONS: Array<{ value: DayType; label: string }> = [
  { value: 'workday', label: '工作日' },
  { value: 'weekend', label: '周末' },
  { value: 'holiday', label: '法定节假日' }
]

/** 日期类型提示文案 */
const dateHint = computed(() => {
  if (daytypeTouched.value) return '已手动调整日期类型（法定节假日 / 调休补班以此为准）'
  return '周六 / 周日自动识别为「周末」，法定节假日与调休补班请手动调整'
})

/** 日期变化 → 智能默认日期类型与工时（用户未手动改过时） */
watch(
  () => periodStart.value,
  (ds) => {
    if (!isDaily.value || !ds) return
    if (!daytypeTouched.value) dayType.value = smartDayType(ds)
    if (!workHoursTouched.value) workHours.value = defaultWorkHours(dayType.value)
  }
)

/** 日期类型手动切换 → 工时跟随默认（工作日 8，周末/节假日 0），除非用户改过工时 */
watch(
  () => dayType.value,
  (t) => {
    if (!workHoursTouched.value) workHours.value = defaultWorkHours(t)
  }
)

/** 智能默认工时：工作日按标准 8 小时，周末/节假日默认未出勤 */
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

/** Markdown 预览 HTML（内联渲染） */
const previewHtml = computed(() => marked.parse(content.value || '_（空）_', { async: false }) as string)

/** 加载已有数据 */
async function load(): Promise<void> {
  if (isNew.value) {
    reportId.value = null
    title.value = ''
    content.value = ''
    daytypeTouched.value = false
    workHoursTouched.value = false
    if (isDaily.value) {
      periodStart.value = route.query.today === '1' ? fmtDate(new Date()) : ''
      workHours.value = 8
      overtimeHours.value = 0
    } else {
      periodStart.value = ''
    }
    periodEnd.value = ''
    return
  }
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
  daytypeTouched.value = true // 编辑已有记录不覆盖用户上次的选择
  workHoursTouched.value = true
}

/** 保存：校验 → 提交 → 返回列表 */
async function save(): Promise<void> {
  if (!title.value.trim()) return void ElMessage.warning('请填写标题')
  if (!periodStart.value || (!isDaily.value && !periodEnd.value)) return void ElMessage.warning('请选择日期')
  if (!content.value.trim()) return void ElMessage.warning('请填写正文内容')
  await window.moolog.report.save({
    id: reportId.value ?? undefined,
    type: type.value,
    title: title.value.trim(),
    content: content.value,
    periodStart: periodStart.value,
    periodEnd: isDaily.value ? periodStart.value : periodEnd.value,
    dayType: dayType.value,
    workHours: workHours.value,
    overtimeHours: overtimeHours.value
  })
  ElMessage.success('保存成功')
  await router.push({ name: 'list', params: { type: type.value } })
}

function back(): void {
  void router.push({ name: 'list', params: { type: type.value } })
}

/** 接收 AI 生成对话框「采用并编辑」推送的草稿 */
function onDraft(e: Event): void {
  const d = (e as CustomEvent).detail as { title: string; periodStart: string; periodEnd: string; content: string }
  title.value = d.title
  periodStart.value = d.periodStart
  periodEnd.value = d.periodEnd
  content.value = d.content
  previewMode.value = 'preview'
  ElMessage.success('已带入草稿，编辑确认后保存')
}

onMounted(() => {
  void load()
  window.addEventListener('moolog:draft', onDraft)
})
onBeforeUnmount(() => window.removeEventListener('moolog:draft', onDraft))
watch(() => route.fullPath, () => void load())
</script>

<template>
  <div>
    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 20px">
      <el-button :icon="ArrowLeft" text style="padding: 6px 8px" @click="back">返回</el-button>
      <h2 style="font-size: 26px; font-weight: 800; letter-spacing: -.04em; margin: 0">{{ pageTitle }}</h2>
    </div>

    <div class="form-card">
      <el-form label-position="top">
        <el-form-item label="标题" required>
          <el-input v-model="title" placeholder="例如：订单中心联调 + 慢 SQL 优化" maxlength="100" show-word-limit />
        </el-form-item>

        <!-- 日报专属：日期 + 日期类型 / 工时 + 是否加班 + 加班时长 -->
        <div v-if="isDaily">
          <div style="display: grid; grid-template-columns: 220px 1fr; gap: 18px; margin-bottom: 4px">
            <el-form-item label="日期" required>
              <el-date-picker
                v-model="periodStart"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="选择日期"
                style="width: 100%"
                :clearable="false"
              />
              <div style="font-size: 12px; color: var(--text-muted); line-height: 1.55; margin-top: 4px">{{ dateHint }}</div>
            </el-form-item>
            <el-form-item label="日期类型">
              <el-radio-group v-model="dayType" @change="daytypeTouched = true">
                <el-radio-button v-for="opt in DAY_TYPE_OPTIONS" :key="opt.value" :value="opt.value">
                  {{ opt.label }}{{ opt.value === 'workday' ? ' · 加班 1.5x' : opt.value === 'weekend' ? ' · 加班 2x' : ' · 加班 3x' }}
                </el-radio-button>
              </el-radio-group>
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px">倍率只作用于加班部分：工作日 8 小时内为正常工时，超出才算加班。</div>
            </el-form-item>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 150px 1fr; gap: 18px; margin-bottom: 18px">
            <el-form-item label="当日工作时长（小时）">
              <el-input-number v-model="workHours" :min="0" :max="24" :step="0.5" :precision="1" style="width: 100%" @change="workHoursTouched = true" />
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px">当天实际干了几个小时，工作日默认 8</div>
            </el-form-item>
            <el-form-item label="是否加班">
              <el-switch v-model="hasOvertime" size="large" style="margin-top: 4px" />
            </el-form-item>
            <el-form-item label="加班时长（小时）">
              <el-input-number v-model="overtimeHours" :min="hasOvertime ? 0.5 : 0" :max="12" :step="0.5" :precision="1" :disabled="!hasOvertime" style="width: 100%" />
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px">按 0.5 小时递进；关闭开关即无加班</div>
            </el-form-item>
          </div>
        </div>

        <!-- 非日报：期间范围 -->
        <div v-else style="display: grid; grid-template-columns: 1fr 1fr; gap: 18px; margin-bottom: 18px">
          <el-form-item label="开始日期" required>
            <el-date-picker v-model="periodStart" type="date" value-format="YYYY-MM-DD" placeholder="开始日期" style="width: 100%" :clearable="false" />
          </el-form-item>
          <el-form-item label="结束日期" required>
            <el-date-picker v-model="periodEnd" type="date" value-format="YYYY-MM-DD" placeholder="结束日期" style="width: 100%" :clearable="false" />
          </el-form-item>
        </div>

        <el-form-item required>
          <template #label>
            <div style="display: flex; justify-content: space-between; align-items: center; width: 100%">
              <span>正文（Markdown）</span>
              <el-segmented
                :model-value="previewMode"
                :options="[
                  { label: '编辑', value: 'edit' },
                  { label: '预览', value: 'preview' }
                ]"
                style="margin-right: 180px"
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
        <el-button type="primary" @click="save">保存</el-button>
      </div>
    </div>
  </div>
</template>
