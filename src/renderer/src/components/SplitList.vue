<script setup lang="ts">
/**
 * 双栏主从列表：左侧紧凑列表（点选切换），右侧详情预览 + 操作。
 * 从 HTML 原型翻译，接正式数据源；选中态由父组件持有（selectedId 双向绑定）。
 */
import { computed, watch, ref } from 'vue'
import { DAY_TYPE_LABEL, WEEK_CN, parseDate } from '../config/reports'
import { renderMarkdown } from '../utils/markdown'
import type { Report } from '@shared/types'

const props = defineProps<{ items: Report[]; type: string }>()
const selectedId = defineModel<number | null>('selectedId', { default: null })
const emit = defineEmits<{ (e: 'open', r: Report): void; (e: 'export', r: Report): void; (e: 'exportMd', r: Report): void; (e: 'delete', r: Report): void }>()

const isDaily = computed(() => props.type === 'daily')

// 选中项失效（翻页/删除）时回到第一条
watch(
  () => props.items,
  (list) => { if (!list.find((r) => r.id === selectedId.value)) selectedId.value = list[0]?.id ?? null },
  { immediate: true }
)

const current = computed(() => props.items.find((r) => r.id === selectedId.value) ?? null)
const previewHtml = computed(() => renderMarkdown(current.value?.content || '_（空）_'))
const scrollRef = ref<HTMLElement | null>(null)
watch(current, () => { if (scrollRef.value) scrollRef.value.scrollTop = 0 })
</script>

<template>
  <div class="split">
    <div class="split-list">
      <div
        v-for="r in items"
        :key="r.id"
        class="split-item"
        :class="{ active: r.id === selectedId }"
        tabindex="0"
        role="button"
        @click="selectedId = r.id"
        @keydown.enter="selectedId = r.id"
      >
        <div class="si-title">{{ r.title }}</div>
        <div class="si-meta">
          <span>{{ isDaily ? r.periodStart.slice(5).replace('-', '/') + ' 周' + WEEK_CN[parseDate(r.periodStart).getDay()] : r.periodStart.slice(5) + ' ~ ' + r.periodEnd.slice(5) }}</span>
          <span v-if="r.overtimeHours > 0" class="si-ot">+{{ r.overtimeHours }}h</span>
          <span v-else-if="isDaily && r.workHours > 0" style="color: var(--text-muted)">{{ r.workHours }}h</span>
          <span v-if="isDaily" class="si-dot" :class="r.dayType" :title="DAY_TYPE_LABEL[r.dayType]" />
        </div>
      </div>
      <el-empty v-if="!items.length" description="暂无记录" :image-size="56" />
    </div>
    <div v-if="current" class="split-detail">
      <h3 class="sd-title">{{ current.title }}</h3>
      <div class="sd-meta">
        <span v-if="current.aiAssisted" class="ai-tag" title="初稿由 AI 辅助生成">✨ AI 初稿</span>
        <span v-if="isDaily" class="daytype-tag" :class="`daytype-${current.dayType}`"><span class="dot" />{{ DAY_TYPE_LABEL[current.dayType] }}</span>
        <span>{{ current.periodStart }}{{ current.periodStart !== current.periodEnd ? ' ~ ' + current.periodEnd : '' }}</span>
        <span v-if="current.overtimeHours > 0" class="ot-badge">工作 {{ current.workHours }}h · 加班 {{ current.overtimeHours }}h</span>
        <span v-else-if="isDaily && current.workHours > 0">工作 {{ current.workHours }}h · 无加班</span>
        <span>更新于 {{ current.updatedAt }}</span>
      </div>
      <div ref="scrollRef" class="sd-content md-preview" v-html="previewHtml" />
      <div class="sd-actions">
        <!-- 日报内容短不提供导出，仅总结类报表导出 Word -->
        <el-button @click="emit('exportMd', current)">导出 Markdown</el-button>
        <el-button v-if="!isDaily" @click="emit('export', current)">导出 Word</el-button>
        <el-button type="danger" plain @click="emit('delete', current)">删除</el-button>
        <el-button type="primary" @click="emit('open', current)">编辑</el-button>
      </div>
    </div>
  </div>
</template>
