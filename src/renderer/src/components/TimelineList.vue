<script setup lang="ts">
/**
 * 时间线列表：按月分组，左侧日期轴（节点色 = 日期类型），右侧内容卡片。
 * 从 HTML 原型翻译，接正式数据源。
 */
import { computed } from 'vue'
import { Delete, Download, Document } from '@element-plus/icons-vue'
import { DAY_TYPE_LABEL, WEEK_CN, parseDate, REPORT_TYPES } from '../config/reports'
import { summarize } from '@shared/text'
import type { Report } from '@shared/types'

const props = defineProps<{ items: Report[]; type: string }>()

/** 按月分组（period_start 前 7 位），保持原有倒序 */
const groups = computed(() => {
  const map = new Map<string, Report[]>()
  for (const r of props.items) {
    const ym = r.periodStart.slice(0, 7)
    const list = map.get(ym)
    if (list) list.push(r)
    else map.set(ym, [r])
  }
  return [...map.entries()]
})

const isDaily = computed(() => props.type === 'daily')
const emit = defineEmits<{ (e: 'open', r: Report): void; (e: 'export', r: Report): void; (e: 'exportMd', r: Report): void; (e: 'delete', r: Report): void }>()
</script>

<template>
  <div class="mode-card">
    <template v-for="[ym, list] in groups" :key="ym">
      <div class="tl-month"><b>{{ +ym.slice(5, 7) }} 月</b><span>{{ ym.slice(0, 4) }}</span></div>
      <div v-for="r in list" :key="r.id" class="tl-item">
        <div class="tl-date">
          <div class="tl-day">{{ +r.periodStart.slice(8, 10) }}</div>
          <div class="tl-week">{{ isDaily ? '周' + WEEK_CN[parseDate(r.periodStart).getDay()] : '至 ' + r.periodEnd.slice(5).replace('-', '.') }}</div>
        </div>
        <span class="tl-dot" :class="isDaily ? r.dayType : ''" />
        <div
          class="tl-card"
          tabindex="0"
          role="button"
          @click="emit('open', r)"
          @keydown.enter.self="emit('open', r)"
          @keydown.space.prevent.self="emit('open', r)"
        >
          <div class="tl-card-head">
            <span class="tl-title">{{ r.title }}</span>
            <span v-if="r.aiAssisted" class="ai-tag" title="初稿由 AI 辅助生成">✨ AI</span>
            <span v-if="isDaily" class="daytype-tag" :class="`daytype-${r.dayType}`"><span class="dot" />{{ DAY_TYPE_LABEL[r.dayType] }}</span>
            <span v-if="isDaily && r.workHours > 0" style="font-size: 11.5px; color: var(--text-muted)">{{ r.workHours }}h</span>
            <span v-if="r.overtimeHours > 0" class="ot-badge">+{{ r.overtimeHours }}h</span>
          </div>
          <p class="tl-summary">{{ summarize(r.content, 80) }}</p>
          <div class="tl-meta">
            <span>更新于 {{ r.updatedAt }}</span>
            <span class="tl-actions row-actions">
              <el-tooltip content="导出 Markdown" placement="top" :show-after="300">
                <button class="icon-act" aria-label="导出 Markdown" @click.stop="emit('exportMd', r)"><el-icon><Document /></el-icon></button>
              </el-tooltip>
              <!-- 日报内容短不提供导出 Word，仅总结类报表导出 Word -->
              <el-tooltip v-if="type !== 'daily'" content="导出 Word" placement="top" :show-after="300">
                <button class="icon-act" aria-label="导出 Word" @click.stop="emit('export', r)"><el-icon><Download /></el-icon></button>
              </el-tooltip>
              <el-tooltip content="删除" placement="top" :show-after="300">
                <button class="icon-act danger" aria-label="删除" @click.stop="emit('delete', r)"><el-icon><Delete /></el-icon></button>
              </el-tooltip>
            </span>
          </div>
        </div>
      </div>
    </template>
    <el-empty v-if="!items.length" :description="`暂无${REPORT_TYPES[type as keyof typeof REPORT_TYPES]?.label ?? ''}记录`" :image-size="72" />
  </div>
</template>
