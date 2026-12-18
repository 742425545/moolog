<script setup lang="ts">
/**
 * 报表编辑视图：新建 / 编辑复用（route.params.id = new 表示新建）。
 * 日报：日期选择后智能默认日期类型（周一~五工作日 / 周六日休息日），
 * 法定节假日与调休补班由用户手动调整；加班时长 0.5 步进。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowLeft } from '@element-plus/icons-vue'
import { marked } from 'marked'
import { DAY_TYPE_LABEL, REPORT_TYPES, applyDailyTemplate, fmtDate, smartDayType } from '../config/reports'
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

/** 日期类型选项：由共享标签派生，避免两处维护 */
const DAY_TYPE_OPTIONS = (Object.entries(DAY_TYPE_LABEL) as Array<[DayType, string]>).map(([value, label]) => ({ value, label }))

/** 日期类型提示文案 */
const dateHint = computed(() => {
  if (daytypeTouched.value) return '已手动调整（法定节假日 / 调休补班以此为准）'
  return '周六 / 周日自动识别为「休息日」，法定节假日请手动调整'
})

/** 出勤区块标题：休息日来加班时给出明确场景提示 */
const attendanceTitle = computed(() => {
  if (dayType.value === 'workday') return '当日出勤'
  return overtimeHours.value > 0 ? '当日出勤 · 休息日加班' : '当日出勤 · 未出勤'
})

/** 日期变化 → 智能默认日期类型（用户未手动改过时）；工时联动由下方 dayType watch 接管 */
watch(
  () => periodStart.value,
  (ds) => {
    if (!isDaily.value || !ds) return
    if (!daytypeTouched.value) dayType.value = smartDayType(ds)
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
      // 预填用户自定义日报模板（占位符按今天/所选日期替换；未配置则保持空白）。
      // 判空保护：AI「采用草稿」事件可能先于本 await 写入正文，不能被空模板覆盖
      const tpl = await window.moolog.settings.getDailyTemplate()
      if (!content.value) content.value = applyDailyTemplate(tpl.content, periodStart.value || fmtDate(new Date()))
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
            <span class="block-note">该总结覆盖的日期范围</span>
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
