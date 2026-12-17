<script setup lang="ts">
/**
 * 系统设置中心：外观与体验 / AI 助手 / 数据与备份 / 关于 MooLog。
 */
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import type { AiSettings, AppearanceSettings, PromptSettings } from '@shared/types'

/* ---- 分类导航 ---- */
const activeTab = ref<'appearance' | 'ai' | 'data' | 'about'>('appearance')
const tabs = [
  { key: 'appearance', label: '外观与体验' },
  { key: 'ai', label: 'AI 助手' },
  { key: 'data', label: '数据与备份' },
  { key: 'about', label: '关于 MooLog' }
] as const

/* ---- 外观 ---- */
const appearance = ref<AppearanceSettings>({ theme: 'green', layout: 'sidebar', listStyle: 'table' })
const THEMES = [
  { value: 'light', label: '清爽蓝' },
  { value: 'dark', label: '深夜码农' },
  { value: 'cream', label: '牛皮纸本' },
  { value: 'green', label: '草原放牛' }
] as const

async function saveAppearance(patch: Partial<AppearanceSettings>): Promise<void> {
  appearance.value = { ...appearance.value, ...patch }
  document.body.dataset.theme = appearance.value.theme
  await window.moolog.settings.saveAppearance(appearance.value)
  ElMessage.success('外观已保存')
}

/* ---- AI ---- */
const ai = ref<AiSettings>({ baseUrl: '', apiKey: '', model: '' })
const prompt = ref<PromptSettings>({ extra: '' })
const testing = ref(false)

async function testAi(): Promise<void> {
  testing.value = true
  try {
    const result = await window.moolog.settings.testAi(ai.value)
    result.ok ? ElMessage.success(result.message) : ElMessage.error(result.message)
  } finally {
    testing.value = false
  }
}
async function saveAi(): Promise<void> {
  await window.moolog.settings.saveAi(ai.value)
  await window.moolog.settings.savePrompt(prompt.value)
  ElMessage.success('设置已保存')
}

/* ---- 数据 ---- */
const dataPath = ref('')

onMounted(async () => {
  appearance.value = await window.moolog.settings.getAppearance()
  document.body.dataset.theme = appearance.value.theme
  ai.value = await window.moolog.settings.getAi()
  prompt.value = await window.moolog.settings.getPrompt()
  dataPath.value = await window.moolog.settings.dataPath()
})
</script>

<template>
  <div>
    <header class="page-head">
      <div>
        <div class="page-kicker">SYSTEM · 你的专属工作台</div>
        <h2>系统设置</h2>
        <p class="page-desc">从外观到 AI，从数据到产品，把 MooLog 调成你的样子。</p>
      </div>
    </header>

    <div class="settings-shell">
      <nav class="settings-nav">
        <button
          v-for="t in tabs"
          :key="t.key"
          class="settings-tab"
          :class="{ active: activeTab === t.key }"
          @click="activeTab = t.key"
        >
          {{ t.label }}
        </button>
      </nav>

      <div>
        <!-- 外观与体验 -->
        <section v-if="activeTab === 'appearance'" class="settings-section">
          <h3>让记录，也有自己的气质。</h3>
          <p class="sec-desc">主题即刻生效并持久化保存。</p>
          <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 18px 0 8px">主题色调</div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <el-button
              v-for="t in THEMES"
              :key="t.value"
              :type="appearance.theme === t.value ? 'primary' : 'default'"
              @click="saveAppearance({ theme: t.value })"
            >
              {{ t.label }}
            </el-button>
          </div>
          <el-alert type="info" :closable="false" style="margin-top: 18px" title="布局切换（侧边 / 顶部导航）与列表风格（时间线 / 双栏）将在二期开放，当前为品牌默认布局。" />
        </section>

        <!-- AI 助手 -->
        <section v-if="activeTab === 'ai'" class="settings-section">
          <h3>AI 助手</h3>
          <p class="sec-desc">OpenAI 兼容协议，自由接入 GLM / DeepSeek / Qwen / Kimi。密钥仅存本机。</p>
          <el-form label-position="top" style="max-width: 640px">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 18px">
              <el-form-item label="Base URL">
                <el-input v-model="ai.baseUrl" placeholder="https://open.bigmodel.cn/api/paas/v4" />
              </el-form-item>
              <el-form-item label="API Key">
                <el-input v-model="ai.apiKey" type="password" show-password placeholder="sk-..." />
              </el-form-item>
              <el-form-item label="模型名称">
                <el-input v-model="ai.model" placeholder="glm-4-flash / deepseek-chat / qwen-plus" />
              </el-form-item>
              <el-form-item label="连接测试">
                <el-button :loading="testing" style="width: 100%" @click="testAi">测试连接</el-button>
              </el-form-item>
            </div>
            <el-form-item label="默认附加 Prompt（每次生成时自动拼接）">
              <el-input v-model="prompt.extra" type="textarea" :rows="3" />
            </el-form-item>
          </el-form>
          <div style="display: flex; justify-content: flex-end">
            <el-button type="primary" @click="saveAi">保存设置</el-button>
          </div>
        </section>

        <!-- 数据与备份 -->
        <section v-if="activeTab === 'data'" class="settings-section">
          <h3>数据与备份</h3>
          <p class="sec-desc">不依赖云端，不需要数据库服务。你写下的每一个字都归你所有。</p>
          <div class="path-box">🗄 {{ dataPath }}\\moolog.db</div>
          <el-alert type="success" :closable="false" style="margin-top: 14px" title="SQLite 单文件 · 自动保存 · 无需联网 · 复制 moolog.db 即完成完整备份" />
        </section>

        <!-- 关于 -->
        <section v-if="activeTab === 'about'">
          <div class="about-hero">
            <div class="about-brand">
              <div class="brand-logo">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M4.5 7.5C3 6 3.2 3.8 4.8 3.4 6.4 3 8 4.8 8.2 7" />
                  <path d="M19.5 7.5c1.5-1.5 1.3-3.7-.3-4.1-1.6-.4-3.2 1.4-3.4 3.6" />
                  <circle cx="12" cy="13" r="7" />
                  <ellipse cx="12" cy="16.2" rx="3.8" ry="2.8" />
                </svg>
              </div>
              <div>
                <h3>MooLog</h3>
                <div class="about-version">v0.1.0 · OPEN SOURCE · 牛马日志</div>
              </div>
            </div>
            <p>Moo = 牛的叫声，Log = 日志。<br />给认真工作的普通人，一本真正属于自己的工作日志。<br />认真记录，按时下班；牛马，也有草原。</p>
            <div class="about-tags">
              <span class="about-tag">本地优先</span><span class="about-tag">AI 辅助</span><span class="about-tag">Word 导出</span>
              <span class="about-tag">开源免费</span><span class="about-tag">你的数据你做主</span>
            </div>
          </div>
          <div class="about-features">
            <div class="about-feature"><b>工作留痕，不止打卡</b><p>日报、周报、月度与季度总结统一管理，让每一份付出都有迹可循。</p></div>
            <div class="about-feature"><b>加班记录，清清楚楚</b><p>区分工作日、周末与法定节假日，为加班统计和劳动权益保留依据。</p></div>
            <div class="about-feature"><b>AI 是助手，不是代笔</b><p>只基于真实日报生成初稿；你可以约束风格、字数与重点，最终由你确认。</p></div>
            <div class="about-feature"><b>开源，意味着信任</b><p>代码公开、数据本地、模型可换。没有账号体系，也不上传你的工作。</p></div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>
