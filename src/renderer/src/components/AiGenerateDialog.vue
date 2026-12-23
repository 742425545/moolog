<script setup lang="ts">
/**
 * AI 生成对话框：时间段选择（含快捷周期）+ 补充要求 + 流式输出 + 采用草稿。
 * 流式事件经 window.moolog.ai.onStream 订阅，requestId 关联本次生成；
 * 关闭弹窗 / 离开页面时取消进行中的请求（不白白烧 token，旧流也不会写进新弹窗）。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { MagicStick, Refresh } from '@element-plus/icons-vue'
import { REPORT_TYPES, quickPeriods } from '../config/reports'
import { stripOuterCodeFence } from '@shared/text'
import type { ReportType } from '@shared/types'

const props = defineProps<{ modelValue: boolean; type: ReportType }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'adopted'): void }>()
const router = useRouter()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v)
})

/* ---- 表单状态 ---- */
/** 可生成的总结类型：由 REPORT_TYPES 中 ai=true 的条目派生，避免两处维护 */
const GENERATABLE_TYPES = (Object.keys(REPORT_TYPES) as ReportType[])
  .filter((t) => REPORT_TYPES[t].ai)
  .map((t) => ({ value: t, label: REPORT_TYPES[t].label }))
const genType = ref<ReportType>(props.type)
const customTitle = ref('')
const fromDate = ref('')
const toDate = ref('')
const requirement = ref('')
/** 素材篇数（时间段变化时实时统计；仅总结类，日报走手动素材框） */
const materialCount = ref(0)
/** 日报 AI 帮写：手动粘贴的今日素材（Git 提交 / 会议 / 任务等） */
const materialBox = ref('')

/** 快捷时间段（随所选类型变化） */
const quicks = computed(() => quickPeriods(genType.value))
watch(
  () => props.modelValue,
  (open) => {
    if (open) {
      genType.value = props.type
      customTitle.value = ''
      materialBox.value = ''
      resetPeriod()
      streamText.value = ''
      generating.value = false
      requestId = '' // 重置关联：旧请求的残留事件不再写入本弹窗
    } else {
      stopGenerate()
    }
  }
)

/** 切类型后重置为该类型的第一个快捷周期 */
watch(genType, () => resetPeriod())

function resetPeriod(): void {
  const first = quicks.value[0]
  fromDate.value = first.from
  toDate.value = first.to
}

/** 应用快捷时间段 */
function applyQuick(q: { from: string; to: string }): void {
  fromDate.value = q.from
  toDate.value = q.to
}

/** 素材计数请求序号：快速切换日期时只认最后一次请求的结果（防乱序覆盖） */
let materialSeq = 0
async function updateMaterial(): Promise<void> {
  if (genType.value === 'daily') {
    materialCount.value = 0 // 日报素材来自手动粘贴框，不查库
    return
  }
  const seq = ++materialSeq
  const page = await window.moolog.report.list({ type: 'daily', fromDate: fromDate.value, toDate: toDate.value, page: 1, pageSize: 1 })
  if (seq === materialSeq) materialCount.value = page.total
}
watch([fromDate, toDate], () => void updateMaterial())

/* ---- 流式生成 ---- */
const streamText = ref('')
const generating = ref(false)
let requestId = ''
let unsubscribe: (() => void) | null = null
const streamBox = ref<HTMLElement | null>(null)
/** 生成请求序号：点击「停止」时若发起请求的调用尚未返回，返回后据此发现已被放弃并立即取消 */
let generateSeq = 0

/** 停止进行中的生成（取消上游请求并复位状态） */
function stopGenerate(): void {
  generateSeq++
  if (requestId) void window.moolog.ai.cancel(requestId)
  requestId = ''
  generating.value = false
}

async function generate(): Promise<void> {
  if (!fromDate.value || !toDate.value) return void ElMessage.warning('请选择时间段')
  // 日报校验手动素材，总结类校验库内日报素材
  if (genType.value === 'daily' && !materialBox.value.trim()) return void ElMessage.warning('请先粘贴今天的素材（Git 提交、会议记录、任务进展等）')
  if (genType.value !== 'daily' && materialCount.value === 0) return void ElMessage.warning('该时间段没有日报素材，请先补写日报')
  if (genType.value === 'custom' && !customTitle.value.trim()) return void ElMessage.warning('请填写总结名称')
  streamText.value = ''
  generating.value = true
  const seq = ++generateSeq
  try {
    const id = await window.moolog.ai.generate({
      type: genType.value,
      // 专题总结把名称/用途传给模型（决定结构、语气与侧重）
      title: genType.value === 'custom' ? customTitle.value.trim() : undefined,
      fromDate: fromDate.value,
      toDate: toDate.value,
      requirement: requirement.value,
      extraMaterial: genType.value === 'daily' ? materialBox.value : undefined
    })
    if (seq !== generateSeq) return void window.moolog.ai.cancel(id)
    requestId = id
  } catch (err) {
    if (seq === generateSeq) generating.value = false
    ElMessage.error(`生成失败：${(err as Error).message}`)
  }
}

/** 订阅流式事件（组件挂载期间常驻，按 requestId 过滤） */
unsubscribe = window.moolog.ai.onStream((event) => {
  if (!requestId || event.requestId !== requestId) return
  if (event.kind === 'chunk' && event.text) {
    streamText.value += event.text
    // 输出区自动滚到底部
    if (streamBox.value) streamBox.value.scrollTop = streamBox.value.scrollHeight
  } else if (event.kind === 'done') {
    generating.value = false
    // 空输出按失败处理（部分网关静默返回空流），截断给出可见提示
    if (!streamText.value.trim()) {
      streamText.value = ''
      ElMessage.error('模型未返回内容，请重试或更换模型')
    } else if (event.notice) {
      ElMessage.warning(event.notice)
    }
  } else if (event.kind === 'error') {
    generating.value = false
    ElMessage.error(event.message ?? '生成失败')
  }
})
onBeforeUnmount(() => {
  stopGenerate()
  unsubscribe?.()
})

/** 采用草稿 → 跳转编辑页（草稿经路由 state 传递）；日报当天已有记录则直接在其上编辑，避免撞同日唯一约束 */
async function adopt(): Promise<void> {
  const label = REPORT_TYPES[genType.value].label
  const from = fromDate.value.slice(5).replace('-', '.')
  const to = toDate.value.slice(5).replace('-', '.')
  // 标题命名：专题总结用用户起的名字；单日（日报）只显示一个日期；区间类型「起 - 止」
  let title: string
  if (genType.value === 'custom') title = customTitle.value.trim()
  else if (fromDate.value === toDate.value) title = `${label}（${from}）`
  else title = `${label}（${from} - ${to}）`
  // 日报：目标日期已有记录时编辑该记录（AI 覆盖其内容、保留原标题），否则新建
  let targetId = 'new'
  if (genType.value === 'daily') {
    const page = await window.moolog.report.list({ type: 'daily', fromDate: fromDate.value, toDate: fromDate.value, page: 1, pageSize: 1 })
    if (page.items[0]) targetId = String(page.items[0].id)
  }
  const content = stripOuterCodeFence(streamText.value)
  emit('update:modelValue', false)
  // 草稿放路由 state：编辑页同步读取，无跨组件事件的时序问题；读取后即清除避免刷新重复带入。
  // 模型爱用 ```markdown 围栏包全文，采用前剥掉（否则正文变成一个大代码块）
  await router.push({
    name: 'edit',
    params: { type: genType.value, id: targetId },
    state: {
      moologDraft:
        targetId === 'new'
          ? { title, periodStart: fromDate.value, periodEnd: toDate.value, content, aiAssisted: true }
          : { content, aiAssisted: true }
    }
  })
  emit('adopted')
}
</script>

<template>
  <el-dialog v-model="visible" :title="genType === 'daily' ? 'AI 帮写日报' : `AI 生成${REPORT_TYPES[genType].label}`" width="680px" top="6vh">
    <div style="display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 18px">
      <div>
        <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">报表类型</div>
        <el-select v-model="genType" style="width: 100%">
          <el-option v-for="t in GENERATABLE_TYPES" :key="t.value" :label="t.label" :value="t.value" />
        </el-select>
      </div>
      <div>
        <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">时间段 *</div>
        <el-date-picker
          v-model="fromDate"
          type="date"
          value-format="YYYY-MM-DD"
          placeholder="开始"
          style="width: 148px"
          :clearable="false"
        />
        <span style="margin: 0 6px; color: var(--text-muted)">→</span>
        <el-date-picker v-model="toDate" type="date" value-format="YYYY-MM-DD" placeholder="结束" style="width: 148px" :clearable="false" />
        <div style="display: flex; gap: 8px; margin-top: 8px; flex-wrap: wrap">
          <el-tag v-for="q in quicks" :key="q.label" style="cursor: pointer" @click="applyQuick(q)">{{ q.label }}</el-tag>
        </div>
      </div>
    </div>

    <!-- 专题总结：名称由用户决定（述职 / 专项复盘 / 转正总结…） -->
    <div v-if="genType === 'custom'" style="margin-top: 14px">
      <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">总结名称</div>
      <el-input v-model="customTitle" maxlength="50" show-word-limit placeholder="例如：Q3 述职材料 / 支付稳定性专项复盘 / 转正总结" />
    </div>

    <div style="margin-top: 14px">
      <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">补充要求（可选）</div>
      <el-input
        v-model="requirement"
        type="textarea"
        :rows="3"
        placeholder="字数、侧重点、格式等特殊要求"
      />
    </div>

    <!-- 素材来源：日报 = 手动粘贴框（Git 提交 / 会议 / 任务等）；总结类 = 库内日报素材统计 -->
    <div v-if="genType === 'daily'" style="margin-top: 14px">
      <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">今日素材 *</div>
      <el-input
        v-model="materialBox"
        type="textarea"
        :rows="7"
        placeholder="把今天的痕迹随手粘进来——Git 提交记录、会议要点、任务进展、和 AI 协作干了什么……一段一段随意贴，AI 负责组织成日报"
      />
    </div>
    <el-alert v-else :closable="false" style="margin-top: 14px" :type="materialCount > 0 ? 'info' : 'warning'">
      <template #title>
        {{ materialCount > 0 ? `已找到 ${materialCount} 篇日报素材（${fromDate} ~ ${toDate}），生成时全部作为上下文` : '该时间段内没有日报素材，请先补写日报或调整时间段' }}
      </template>
    </el-alert>

    <template v-if="streamText || generating">
      <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 16px 0 8px">生成结果（流式输出，可编辑后再采用）</div>
      <!-- 尚无正文输出时给出「思考中」占位：推理型模型（deepseek-reasoner 等）会先长时间静默思考 -->
      <div ref="streamBox" class="stream-box">{{ streamText }}<span v-if="generating && !streamText" style="color: var(--text-muted)">模型正在阅读素材（长素材与推理型模型需要多想一会儿）…</span><span v-if="generating" style="color: #60a5fa">▍</span></div>
    </template>

    <template #footer>
      <el-button @click="visible = false">关闭</el-button>
      <!-- 生成中可随时停止：已输出的部分内容保留，仍可「采用并编辑」 -->
      <el-button v-if="generating" type="warning" plain @click="stopGenerate">停止生成</el-button>
      <el-button v-if="streamText && !generating" :icon="Refresh" @click="generate">重新生成</el-button>
      <el-button v-if="streamText && !generating" type="primary" plain @click="adopt">采用并编辑</el-button>
      <el-button type="primary" :icon="MagicStick" :loading="generating" @click="generate">
        {{ generating ? '生成中…' : '开始生成' }}
      </el-button>
    </template>
  </el-dialog>
</template>
