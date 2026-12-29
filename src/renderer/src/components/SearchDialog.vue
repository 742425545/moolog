<script setup lang="ts">
/**
 * 全局搜索 / 命令面板（Ctrl+K）：跨所有报表类型按标题 / 正文搜索，
 * 结果可 Enter 打开编辑，Shift+Enter 打开所属列表；↑↓ 选择、Esc 关闭。
 * 同时给「新建日报 / 补昨天 / 打开统计设置」等快捷命令。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Search } from '@element-plus/icons-vue'
import { REPORT_TYPES, fmtDate, yesterdayStr } from '../config/reports'
import { summarize } from '@shared/text'
import type { Report } from '@shared/types'

const props = defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>()
const router = useRouter()

const visible = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v)
})

const keyword = ref('')
const results = ref<Report[]>([])
const active = ref(0)
const loading = ref(false)
const inputRef = ref<{ focus?: () => void } | null>(null)

let seq = 0
async function search(): Promise<void> {
  const q = keyword.value.trim()
  active.value = 0
  if (!q) {
    results.value = []
    return
  }
  const s = ++seq
  loading.value = true
  try {
    const list = await window.moolog.report.search(q)
    if (s === seq) results.value = list
  } finally {
    if (s === seq) loading.value = false
  }
}

let timer: number | undefined
function onInput(): void {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void search(), 120)
}

/** 快捷命令（空关键词时展示） */
const commands = [
  { label: '写今日日报', run: () => openDaily(fmtDate(new Date())) },
  { label: '补昨天日报', run: () => openDaily(yesterdayStr()) },
  { label: '打开加班统计', run: () => void router.push('/stats') },
  { label: '打开系统设置', run: () => void router.push('/settings') }
]

async function openDaily(date: string): Promise<void> {
  const page = await window.moolog.report.list({ type: 'daily', fromDate: date, toDate: date, page: 1, pageSize: 1 })
  const id = page.items[0]?.id
  close()
  await router.push({ name: 'edit', params: { type: 'daily', id: id ? String(id) : 'new' }, query: id ? {} : { date } })
}

function open(r: Report): void {
  close()
  void router.push({ name: 'edit', params: { type: r.type, id: String(r.id) } })
}

function close(): void {
  visible.value = false
  keyword.value = ''
  results.value = []
  active.value = 0
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    close()
    return
  }
  const total = keyword.value.trim() ? results.value.length : commands.length
  if (!total) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    active.value = (active.value + 1) % total
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    active.value = (active.value - 1 + total) % total
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (keyword.value.trim()) {
      const r = results.value[active.value]
      if (r) open(r)
    } else {
      commands[active.value]?.run()
    }
  }
}

function reportTypeLabel(r: Report): string {
  return REPORT_TYPES[r.type]?.label ?? r.type
}

/** 在 Dialog 焦点陷阱接管容器后（下一宏任务）再聚焦输入框，避免被 container focus 覆盖 */
function focusSearchInput(): void {
  window.setTimeout(() => inputRef.value?.focus?.(), 0)
}
function onOpen(): void {
  void nextTick(focusSearchInput)
}

onMounted(() => {
  // Ctrl+K / Cmd+K 全局唤起（页面内快捷键；托盘不拦截）
  window.addEventListener('keydown', onSearchShortcut)
})
function onSearchShortcut(e: KeyboardEvent): void {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault()
    visible.value = !visible.value
  }
}
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onSearchShortcut)
  window.clearTimeout(timer)
})
</script>

<template>
  <el-dialog v-model="visible" width="560px" top="12vh" :show-close="false" class="search-dialog" @open="onOpen" @opened="focusSearchInput" @keydown="onKeydown">
    <template #header>
      <el-input
        ref="inputRef"
        v-model="keyword"
        size="large"
        :prefix-icon="Search"
        placeholder="搜索全部日报 / 周报 / 月报 / 专题总结…"
        clearable
        @input="onInput"
        @keyup.enter="search"
      />
    </template>
    <div v-if="!keyword.trim()" class="search-commands">
      <div
        v-for="(c, i) in commands"
        :key="c.label"
        class="search-item"
        :class="{ active: active === i }"
        @click="c.run()"
      >{{ c.label }}</div>
    </div>
    <div v-else-if="results.length" class="search-results">
      <div
        v-for="(r, i) in results"
        :key="r.id"
        class="search-item"
        :class="{ active: active === i }"
        @click="open(r)"
      >
        <div class="search-item-title">
          <span class="search-type">{{ reportTypeLabel(r) }}</span>{{ r.title }}
        </div>
        <div class="search-item-sub">{{ summarize(r.content, 70) }}</div>
      </div>
    </div>
    <div v-else-if="!loading" class="search-empty">没有匹配「{{ keyword }}」的报表</div>
    <div class="search-foot">↑↓ 选择 · Enter 打开 · Esc 关闭 · Ctrl+K 随时唤起</div>
  </el-dialog>
</template>

<style scoped>
.search-commands, .search-results { max-height: 340px; overflow-y: auto; display: flex; flex-direction: column; gap: 2px }
.search-item {
  padding: 9px 12px; border-radius: 9px; cursor: pointer; transition: background .12s;
}
.search-item:hover, .search-item.active { background: var(--primary-tint) }
.search-item-title { font-size: 13.5px; font-weight: 600; display: flex; align-items: center; gap: 8px; color: var(--text) }
.search-type {
  font-size: 10.5px; font-weight: 600; padding: 1px 6px; border-radius: 6px;
  background: var(--primary-tint-2); color: var(--primary); flex-shrink: 0;
}
.search-item-sub { font-size: 12px; color: var(--text-muted); margin-top: 3px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.search-empty { padding: 24px 0; text-align: center; color: var(--text-muted); font-size: 13px }
.search-foot { margin-top: 10px; text-align: center; font-size: 11px; color: var(--text-muted) }
</style>
