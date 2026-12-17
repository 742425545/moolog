<script setup lang="ts">
/**
 * 品牌牛头标识：侧栏、顶部导航与关于页共用（尺寸由父级样式控制）。
 */
defineProps<{ detailed?: boolean }>()
</script>

<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4.5 7.5C3 6 3.2 3.8 4.8 3.4 6.4 3 8 4.8 8.2 7" />
    <path d="M19.5 7.5c1.5-1.5 1.3-3.7-.3-4.1-1.6-.4-3.2 1.4-3.4 3.6" />
    <circle cx="12" cy="13" r="7" />
    <ellipse cx="12" cy="16.2" rx="3.8" ry="2.8" />
    <template v-if="detailed">
      <circle cx="10.6" cy="16" r=".4" fill="currentColor" />
      <circle cx="13.4" cy="16" r=".4" fill="currentColor" />
      <circle cx="9.3" cy="11.5" r=".5" fill="currentColor" />
      <circle cx="14.7" cy="11.5" r=".5" fill="currentColor" />
    </template>
  </svg>
</template>
