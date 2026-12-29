<script setup lang="ts">
/**
 * AI 生成对话框：时间段选择（含快捷周期）+ 补充要求 + 流式输出 + 采用草稿。
 * 流式事件经 window.moolog.ai.onStream 订阅，requestId 关联本次生成；
 * 关闭弹窗 / 离开页面时取消进行中的请求（不白白烧 token，旧流也不会写进新弹窗）。
 * 可靠性：重新生成前保留上一次结果，新生成失败 / 空输出时自动恢复；
 * 生成完成后结果区可编辑，采用时带的是编辑后的文本；总结类若同周期已有报告，先确认覆盖更新还是另存。
 * 透明：显示素材实际纳入篇数（超预算省略 / 截断有提示），并说明 AI 生成会把所选日报发送给模型服务。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { MagicStick, Refresh } from '@element-plus/icons-vue'
import { REPORT_TYPES, fmtDate, quickPeriods } from '../config/reports'
import { stripOuterCodeFence } from '@shared/text'
import { mergeScratchIntoText, scratchTextOnDate, type ScratchItem } from '@shared/scratch'
import type { AiMaterialPreview, ReportType } from '@shared/types'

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
/** 素材预算预览：真实会发给模型的篇数 / 省略 / 截断情况 */
const materialPreview = ref<AiMaterialPreview>({ total: 0, kept: 0, omitted: 0, truncated: false })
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
      prevResult.value = ''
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
function isQuickActive(q: { from: string; to: string }): boolean {
  return fromDate.value === q.from && toDate.value === q.to
}

/** 素材预览请求序号：快速切换日期时只认最后一次请求的结果（防乱序覆盖） */
let materialSeq = 0
async function updateMaterial(): Promise<void> {
  if (genType.value === 'daily') {
    materialPreview.value = { total: 0, kept: 0, omitted: 0, truncated: false }
    return
  }
  const seq = ++materialSeq
  if (!fromDate.value || !toDate.value || toDate.value < fromDate.value) return
  const p = await window.moolog.ai.previewMaterial(fromDate.value, toDate.value)
  if (seq === materialSeq) materialPreview.value = p
}
watch([fromDate, toDate, genType], () => void updateMaterial())

/** 把速记里的条目带入今日素材框（写日报时不用重打一遍） */
function loadScratchIntoMaterial(): void {
  try {
    const items = JSON.parse(localStorage.getItem('moolog:scratch') || '[]') as ScratchItem[]
    const text = scratchTextOnDate(items, fmtDate(new Date()))
    if (!text) return void ElMessage.info('今天还没有速记，可用速记快捷键或托盘菜单添加')
    const merged = mergeScratchIntoText(materialBox.value, text)
    if (merged === materialBox.value.trim()) return void ElMessage.info('今天的速记已经全部带入')
    materialBox.value = merged
  } catch {
    /* 损坏的速记忽略 */
  }
}

/* ---- 流式生成 ---- */
const streamText = ref('')
/** 上次完整结果：重新生成失败 / 空输出时自动恢复，不弄丢已有初稿 */
const prevResult = ref('')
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

/** 生成条件变化后旧结果不再对应当前范围：停止旧请求并清空，避免把内容采用到错误日期/类型 */
watch([genType, fromDate, toDate, customTitle], () => {
  if (!generating.value && !streamText.value.trim()) return
  stopGenerate()
  streamText.value = ''
  prevResult.value = ''
  ElMessage.info('生成条件已变化，请重新生成')
})

/** 失败 / 空输出时恢复上一次结果（若有） */
function restorePrev(): void {
  if (prevResult.value) {
    streamText.value = prevResult.value
    prevResult.value = ''
  }
}

async function generate(): Promise<void> {
  if (!fromDate.value || !toDate.value) return void ElMessage.warning('请选择时间段')
  if (toDate.value < fromDate.value) return void ElMessage.warning('结束日期不能早于开始日期')
  // 日报校验手动素材，总结类校验库内日报素材（按真实预算后篇数；先刷新一次避免快速切日期时拿到旧预览）
  if (genType.value === 'daily' && !materialBox.value.trim()) return void ElMessage.warning('请先粘贴今天的素材（Git 提交、会议记录、任务进展等）')
  if (genType.value !== 'daily') {
    await updateMaterial()
    if (materialPreview.value.total === 0) return void ElMessage.warning('该时间段没有日报素材，请先补写日报')
  }
  if (genType.value === 'custom' && !customTitle.value.trim()) return void ElMessage.warning('请填写总结名称')
  // 保留上次结果：新生成失败或空输出时恢复
  if (streamText.value.trim()) prevResult.value = streamText.value
  streamText.value = ''
  generating.value = true
  const seq = ++generateSeq
  const id = crypto.randomUUID()
  // 先登记 requestId 再发请求：主进程的早期 error/done 事件也能被 onStream 正常接收
  requestId = id
  try {
    const returnedId = await window.moolog.ai.generate({
      type: genType.value,
      // 专题总结把名称/用途传给模型（决定结构、语气与侧重）
      title: genType.value === 'custom' ? customTitle.value.trim() : undefined,
      fromDate: fromDate.value,
      toDate: toDate.value,
      requirement: requirement.value,
      extraMaterial: genType.value === 'daily' ? materialBox.value : undefined
    }, id)
    if (seq !== generateSeq) return void window.moolog.ai.cancel(returnedId)
    if (returnedId !== id) requestId = returnedId
  } catch (err) {
    if (seq === generateSeq) {
      generating.value = false
      requestId = ''
      restorePrev()
    }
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
    requestId = ''
    // 空输出按失败处理（部分网关静默返回空流）；恢复上次结果；截断给出可见提示
    if (!streamText.value.trim()) {
      streamText.value = ''
      restorePrev()
      ElMessage.error('模型未返回内容，已恢复上次结果；请重试或更换模型')
    } else {
      prevResult.value = ''
      if (event.notice) ElMessage.warning(event.notice)
    }
  } else if (event.kind === 'error') {
    generating.value = false
    requestId = ''
    restorePrev()
    ElMessage.error(event.message ?? '生成失败')
  }
})
onBeforeUnmount(() => {
  stopGenerate()
  unsubscribe?.()
})

/**
 * 采用草稿 → 跳转编辑页（草稿经路由 state 传递）。
 * 日报：当天已有记录则直接在其上编辑，避免撞同日唯一约束。
 * 总结类：同周期已有报告时让用户选择「覆盖更新 / 另存为新篇 / 取消」。
 */
async function adopt(): Promise<void> {
  if (!streamText.value.trim()) return void ElMessage.warning('还没有可采用的生成结果')
  const label = REPORT_TYPES[genType.value].label
  const from = fromDate.value.slice(5).replace('-', '.')
  const to = toDate.value.slice(5).replace('-', '.')
  // 标题命名：专题总结用用户起的名字；单日只显示一个日期；区间类型「起 - 止」
  let title: string
  if (genType.value === 'custom') title = customTitle.value.trim()
  else if (fromDate.value === toDate.value) title = `${label}（${from}）`
  else title = `${label}（${from} - ${to}）`
  const content = stripOuterCodeFence(streamText.value)

  if (genType.value === 'daily') {
    // 日报：目标日期已有记录时编辑该记录（AI 覆盖其内容、保留原标题），否则新建
    let targetId = 'new'
    const page = await window.moolog.report.list({ type: 'daily', fromDate: fromDate.value, toDate: fromDate.value, page: 1, pageSize: 1 })
    if (page.items[0]) targetId = String(page.items[0].id)
    emit('update:modelValue', false)
    await router.push({
      name: 'edit',
      params: { type: 'daily', id: targetId },
      state: {
        moologDraft:
          targetId === 'new'
            ? { title, periodStart: fromDate.value, periodEnd: fromDate.value, content, aiAssisted: true }
            : { content, aiAssisted: true }
      }
    })
    emit('adopted')
    return
  }

  // 总结类：先查同周期是否有已有报告（避免重复生成一堆同周期报告）
  const overlaps = await window.moolog.report.overlap({ type: genType.value, fromDate: fromDate.value, toDate: toDate.value })
  let mode: 'overwrite' | 'new' = 'new'
  let targetId = 'new'
  if (overlaps.length) {
    const names = overlaps.slice(0, 3).map((r) => `「${r.title}」`).join('、')
    try {
      await ElMessageBox.confirm(
        `该时间段已有 ${overlaps.length} 篇${label}（${names}${overlaps.length > 3 ? ' 等' : ''}）。\n覆盖更新会替换最新一篇的正文并标记为 AI 辅助；另存为新篇会保留原报告，再新建一篇。`,
        '同周期已有报告',
        {
          type: 'info',
          confirmButtonText: '覆盖更新',
          cancelButtonText: '另存为新篇',
          distinguishCancelAndClose: true
        }
      )
      mode = 'overwrite'
      targetId = String(overlaps[0].id)
    } catch (action) {
      if (action !== 'cancel') return // 右上角关闭 / Esc：取消采用
      mode = 'new'
    }
  }
  emit('update:modelValue', false)
  await router.push({
    name: 'edit',
    params: { type: genType.value, id: targetId },
    state: {
      moologDraft:
        mode === 'overwrite'
          ? { content, aiAssisted: true }
          : { title, periodStart: fromDate.value, periodEnd: toDate.value, content, aiAssisted: true }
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
          <button
            v-for="q in quicks"
            :key="q.label"
            type="button"
            class="quick-range-chip"
            :class="{ active: isQuickActive(q) }"
            :aria-pressed="isQuickActive(q)"
            @click="applyQuick(q)"
          >{{ q.label }}</button>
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
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px">
        <span style="font-size: 12px; font-weight: 600; color: var(--text-secondary)">今日素材 *</span>
        <el-button link type="primary" size="small" @click="loadScratchIntoMaterial">带入速记</el-button>
      </div>
      <el-input
        v-model="materialBox"
        type="textarea"
        :rows="7"
        placeholder="把今天的痕迹随手粘进来——Git 提交记录、会议要点、任务进展、和 AI 协作干了什么……一段一段随意贴，AI 负责组织成日报"
      />
    </div>
    <el-alert v-else :closable="false" style="margin-top: 14px" :type="materialPreview.total === 0 ? 'warning' : 'info'">
      <template #title>
        <template v-if="materialPreview.total === 0">该时间段内没有日报素材，请先补写日报或调整时间段</template>
        <template v-else-if="materialPreview.kept < materialPreview.total || materialPreview.truncated">
          共 {{ materialPreview.total }} 篇日报，受篇幅预算限制实际纳入 {{ materialPreview.kept }} 篇{{ materialPreview.omitted > 0 ? `（省略最早 ${materialPreview.omitted} 篇）` : '' }}{{ materialPreview.truncated ? '，部分正文已截断' : '' }}。需要完整覆盖建议分时间段生成。
        </template>
        <template v-else>已找到 {{ materialPreview.total }} 篇日报素材，全部纳入上下文</template>
      </template>
    </el-alert>

    <template v-if="streamText || generating">
      <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 16px 0 8px">
        生成结果（{{ generating ? '流式输出' : '可直接修改后再采用' }}）
      </div>
      <!-- 尚无可编辑文本（生成中）时显示流式输出区；生成结束后换成同风格 textarea 可直接改 -->
      <div v-if="generating" ref="streamBox" class="stream-box">{{ streamText }}<span v-if="!streamText" style="color: var(--text-muted)">模型正在阅读素材（长素材与推理型模型需要多想一会儿）…</span><span style="color: #60a5fa">▍</span></div>
      <el-input
        v-else
        v-model="streamText"
        type="textarea"
        :rows="9"
        class="stream-edit"
        placeholder="生成结果可在此直接修改"
      />
    </template>

    <div style="margin-top: 12px; font-size: 11px; color: var(--text-muted); line-height: 1.6">
      🔒 生成时只会把所选时间段的日报素材发送给你在「设置 → AI 助手」配置的模型服务；不点生成时，数据不离开本机。
    </div>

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
