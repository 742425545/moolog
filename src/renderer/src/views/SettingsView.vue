<script setup lang="ts">
/**
 * 系统设置中心：外观与体验 / AI 助手 / 统计口径 / 日报习惯 / 数据与备份 / 关于 MooLog。
 * 设置读写统一走 settings.get / settings.save（按 key，主进程自动补默认值）。
 */
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Download, FolderOpened } from '@element-plus/icons-vue'
import CowMark from '../components/CowMark.vue'
import { useActivateRefresh } from '../composables/useActivateRefresh'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { monthlyToHourly } from '@shared/overtime'
import { toPlain } from '../utils/plain'
import { version } from '../../../../package.json'
import type { AiProtocol, AiSettings, AppearanceSettings, BackupSettings, BackupStatus, CompatSettings, DailyTemplateSettings, HolidayCalendarSettings, PromptSettings, ReminderSettings, StatsSettings } from '@shared/types'

/* ---- 分类导航 ---- */
const activeTab = ref<'appearance' | 'ai' | 'stats' | 'daily' | 'data' | 'about'>('appearance')
const tabs = [
  { key: 'appearance', label: '外观与体验' },
  { key: 'ai', label: 'AI 助手' },
  { key: 'stats', label: '统计口径' },
  { key: 'daily', label: '日报习惯' },
  { key: 'data', label: '数据与备份' },
  { key: 'about', label: '关于 MooLog' }
] as const

/* ---- 外观 ----（各设置项的初始值取共享默认值，挂载后被库内值覆盖） */
const appearance = ref<AppearanceSettings>({ ...DEFAULT_SETTINGS.appearance })
const THEMES = [
  { value: 'light', label: '清爽蓝' },
  { value: 'dark', label: '深夜码农' },
  { value: 'cream', label: '牛皮纸本' },
  { value: 'green', label: '草原放牛' }
] as const
const LAYOUTS = [
  { value: 'sidebar', label: '侧边菜单' },
  { value: 'topnav', label: '顶部导航' }
] as const
const LIST_STYLES = [
  { value: 'table', label: '经典表格' },
  { value: 'timeline', label: '时间线' },
  { value: 'split', label: '双栏主从' }
] as const

async function saveAppearance(patch: Partial<AppearanceSettings>): Promise<void> {
  appearance.value = { ...appearance.value, ...patch }
  document.documentElement.dataset.theme = appearance.value.theme
  document.body.dataset.layout = appearance.value.layout
  await window.moolog.settings.save('appearance', toPlain(appearance.value))
  ElMessage.success('外观已保存')
}

/* ---- 兼容模式（界面白屏/花屏时改用软件渲染，需重启生效） ---- */
const compat = ref<CompatSettings>({ disableGpu: false })

async function saveCompat(v: boolean): Promise<void> {
  compat.value = { disableGpu: v }
  await window.moolog.app.setCompat(toPlain(compat.value))
  ElMessage.success(v ? '已开启兼容模式，重启应用后生效' : '已关闭兼容模式，重启应用后生效')
}

/* ---- AI ---- */
const ai = ref<AiSettings>({ ...DEFAULT_SETTINGS.ai })
const prompt = ref<PromptSettings>({ ...DEFAULT_SETTINGS.prompt })
const testing = ref(false)

/** 各协议的推荐配置：切换协议时预填（仅覆盖仍为空或属于其他协议预填值的字段） */
const PROTOCOL_PRESETS: Record<AiProtocol, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash' }
}

/** 切协议：若当前值是空或其他协议的预填值，则替换为新协议推荐值（用户手填的内容不动） */
function onProtocolChange(next: AiProtocol): void {
  const presets = Object.values(PROTOCOL_PRESETS)
  const isPresetOrEmpty = (v: string) => !v || presets.some((p) => p.baseUrl === v || p.model === v)
  if (isPresetOrEmpty(ai.value.baseUrl)) ai.value.baseUrl = PROTOCOL_PRESETS[next].baseUrl
  if (isPresetOrEmpty(ai.value.model)) ai.value.model = PROTOCOL_PRESETS[next].model
}

async function testAi(): Promise<void> {
  testing.value = true
  try {
    const result = await window.moolog.settings.testAi(toPlain(ai.value))
    result.ok ? ElMessage.success(result.message) : ElMessage.error(result.message)
  } catch (err) {
    // invoke 层异常也要给反馈，不能静默
    ElMessage.error(`测试连接异常：${(err as Error).message}`)
  } finally {
    testing.value = false
  }
}
async function saveAi(): Promise<void> {
  // API Key 经主进程 safeStorage 加密后落库（备份文件不再携带明文密钥）
  await window.moolog.settings.save('ai', toPlain(ai.value))
  await window.moolog.settings.save('prompt', toPlain(prompt.value))
  ElMessage.success('设置已保存')
}

/* ---- 统计口径 ---- */
const statsCfg = ref<StatsSettings>({ ...DEFAULT_SETTINGS.stats, multiplier: { ...DEFAULT_SETTINGS.stats.multiplier } })

async function saveStatsCfg(): Promise<void> {
  await window.moolog.settings.save('stats', toPlain(statsCfg.value))
  ElMessage.success('统计口径已保存')
}

/* ---- 日报习惯：下班提醒 + 日报模板 ---- */
const reminder = ref<ReminderSettings>({ ...DEFAULT_SETTINGS.reminder })
const tpl = ref<DailyTemplateSettings>({ ...DEFAULT_SETTINGS.dailyTemplate })

async function saveReminder(): Promise<void> {
  await window.moolog.settings.save('reminder', toPlain(reminder.value))
  ElMessage.success('提醒设置已保存')
}
async function saveTemplate(): Promise<void> {
  await window.moolog.settings.save('dailyTemplate', toPlain(tpl.value))
  ElMessage.success('日报模板已保存')
}

/* ---- 节假日与调休 ---- */
const holidayCfg = ref<HolidayCalendarSettings>({ ...DEFAULT_SETTINGS.holidayCalendar })
const holidayBusy = ref(false)

async function saveHolidayCfg(): Promise<void> {
  await window.moolog.settings.save('holidayCalendar', toPlain(holidayCfg.value))
  ElMessage.success('节假日设置已保存')
}

/**
 * 按当前日历批量修正已有日报：先保存编辑中的日历 → 主进程统计需修正篇数（dryRun）→
 * 让用户选修正方式 → 主进程单事务批量更新（旧实现逐条 IPC 循环要 N 次往返，中途失败还会留下半修正状态）。
 * 只翻日期类型不重算加班会算错（补班日的 8 小时仍按加班计、真正的节假日反而漏算），
 * 所以提供「改类型并重算加班」：工作日加班 = 工时 − 8，休息日 / 节假日加班 = 全部工时。
 */
async function applyHolidayToExisting(): Promise<void> {
  holidayBusy.value = true
  try {
    await window.moolog.settings.save('holidayCalendar', toPlain(holidayCfg.value))
    const count = await window.moolog.report.recomputeDayTypes(holidayCfg.value.holidays, holidayCfg.value.workdays, { dryRun: true })
    if (!count) return void ElMessage.info('没有需要修正的日报')
    let recompute: boolean
    try {
      await ElMessageBox.confirm(
        `将按日历修正 ${count} 篇日报的日期类型。\n「重算加班」会把它们的加班时长改为默认规则：工作日 = 工时 − 8，休息日 / 节假日 = 全部工时。`,
        '修正确认',
        { type: 'warning', confirmButtonText: '改类型并重算加班', cancelButtonText: '仅改日期类型', distinguishCancelAndClose: true }
      )
      recompute = true
    } catch (action) {
      if (action !== 'cancel') return // 右上角关闭 / Esc：放弃本次修正
      recompute = false
    }
    await window.moolog.report.recomputeDayTypes(holidayCfg.value.holidays, holidayCfg.value.workdays, { recomputeOvertime: recompute })
    ElMessage.success(`已修正 ${count} 篇日报的日期类型${recompute ? '并重算加班时长' : ''}`)
  } finally {
    holidayBusy.value = false
  }
}

/* ---- 自动备份 ---- */
const backupCfg = ref<BackupSettings>({ ...DEFAULT_SETTINGS.backup })
/** 备份目录展示（空 = 默认目录） */
const backupDirDisplay = computed(() => backupCfg.value.dir.trim() || `${dataPath.value}/backups`)
/** 最近一次自动备份状态（成功时间 / 失败原因） */
const backupStatus = ref<BackupStatus>({ lastAt: '', lastError: '' })

async function saveBackupCfg(): Promise<void> {
  await window.moolog.settings.save('backup', toPlain(backupCfg.value))
  ElMessage.success('备份设置已保存')
}

/** 更改备份目录：主进程弹原生目录选择框，选完即存 */
async function onPickBackupDir(): Promise<void> {
  const dir = await window.moolog.data.pickBackupDir()
  if (!dir) return
  backupCfg.value.dir = dir
  await saveBackupCfg()
}

/** 恢复默认备份目录（数据目录\backups） */
async function onResetBackupDir(): Promise<void> {
  backupCfg.value.dir = ''
  await saveBackupCfg()
}

/** 从备份还原：主进程完成选文件→确认→快照→覆盖→重启全流程 */
async function onRestore(): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.data.restoreBackup()
    if (!r.ok && !r.canceled) ElMessage.error(r.error)
  } catch (err) {
    ElMessage.error(`还原异常：${(err as Error).message}`)
  } finally {
    dataBusy.value = false
  }
}

/* ---- 数据 ---- */
const dataPath = ref('')
const dataBusy = ref(false)

async function onBackup(): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.data.backup()
    if (r.ok) ElMessage.success(`备份完成：${r.value}`)
    else if (!r.canceled) ElMessage.error(r.error)
  } finally {
    dataBusy.value = false
  }
}
async function onExportMd(): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.data.exportMd()
    if (r.ok) ElMessage.success(r.value)
    else if (!r.canceled) ElMessage.error(r.error)
  } finally {
    dataBusy.value = false
  }
}

/** 拉取设置页全部数据（挂载与 keep-alive 回到本页共用：口径在加班统计页也能改，回来不能显示旧值） */
async function loadAll(): Promise<void> {
  // 并行拉取全部设置与状态（11 个串行 await 会拖慢设置页首开）
  const [appearanceV, aiV, promptV, statsV, reminderV, tplV, backupV, holidayV, statusV, compatV, pathV] = await Promise.all([
    window.moolog.settings.get('appearance'),
    window.moolog.settings.get('ai'),
    window.moolog.settings.get('prompt'),
    window.moolog.settings.get('stats'),
    window.moolog.settings.get('reminder'),
    window.moolog.settings.get('dailyTemplate'),
    window.moolog.settings.get('backup'),
    window.moolog.settings.get('holidayCalendar'),
    window.moolog.data.backupStatus(),
    window.moolog.app.compat(),
    window.moolog.app.dataPath()
  ])
  appearance.value = appearanceV
  document.documentElement.dataset.theme = appearance.value.theme
  document.body.dataset.layout = appearance.value.layout
  ai.value = aiV
  prompt.value = promptV
  statsCfg.value = statsV
  reminder.value = reminderV
  tpl.value = tplV
  backupCfg.value = backupV
  holidayCfg.value = holidayV
  backupStatus.value = statusV
  compat.value = compatV
  dataPath.value = pathV
}
onMounted(() => void loadAll())
useActivateRefresh(() => void loadAll())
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
          <p class="sec-desc">所有选择即刻生效并持久化保存。</p>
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
          <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 18px 0 8px">界面布局</div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <el-button v-for="l in LAYOUTS" :key="l.value" :type="appearance.layout === l.value ? 'primary' : 'default'" @click="saveAppearance({ layout: l.value })">
              {{ l.label }}
            </el-button>
          </div>
          <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 18px 0 8px">列表风格</div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <el-button v-for="s in LIST_STYLES" :key="s.value" :type="appearance.listStyle === s.value ? 'primary' : 'default'" @click="saveAppearance({ listStyle: s.value })">
              {{ s.label }}
            </el-button>
          </div>

          <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 24px 0 8px">界面兼容模式</div>
          <div style="display: flex; align-items: center; gap: 10px">
            <el-switch :model-value="compat.disableGpu" @change="(v: unknown) => saveCompat(Boolean(v))" />
            <span style="font-size: 12px; color: var(--text-muted)">仅当窗口白屏 / 花屏时开启（改用软件渲染，重启应用后生效）</span>
          </div>
        </section>

        <!-- AI 助手 -->
        <section v-if="activeTab === 'ai'" class="settings-section">
          <h3>AI 助手</h3>
          <p class="sec-desc">
            三种协议可选：OpenAI 兼容（GLM / DeepSeek / Kimi / Qwen / Ollama…）、Claude、Gemini。
            密钥经系统加密后存本机，备份文件里不再带明文密钥。
            模型名填所填服务端点支持的模型——如智谱的 Anthropic 入口（/api/anthropic）填 glm-4.6，Anthropic 官方填 claude-sonnet-4-5。
          </p>
          <el-form label-position="top" style="max-width: 640px">
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 18px">
              <el-form-item label="接口协议">
                <el-select v-model="ai.protocol" @change="onProtocolChange">
                  <el-option label="OpenAI 兼容（多数服务）" value="openai" />
                  <el-option label="Claude（Anthropic 官方）" value="anthropic" />
                  <el-option label="Gemini（Google 官方）" value="gemini" />
                </el-select>
              </el-form-item>
              <el-form-item label="Base URL">
                <el-input v-model="ai.baseUrl" :placeholder="PROTOCOL_PRESETS[ai.protocol].baseUrl" />
              </el-form-item>
              <el-form-item label="API Key">
                <el-input v-model="ai.apiKey" type="password" show-password placeholder="sk-..." />
              </el-form-item>
              <el-form-item label="模型名称">
                <el-input v-model="ai.model" :placeholder="PROTOCOL_PRESETS[ai.protocol].model" />
              </el-form-item>
            </div>
            <el-form-item label="连接测试">
              <el-button :loading="testing" @click="testAi">测试连接</el-button>
            </el-form-item>
            <el-form-item label="默认附加 Prompt（每次生成时自动拼接）">
              <el-input v-model="prompt.extra" type="textarea" :rows="3" />
            </el-form-item>
          </el-form>
          <div style="display: flex; justify-content: flex-end">
            <el-button type="primary" @click="saveAi">保存设置</el-button>
          </div>
        </section>

        <!-- 统计口径 -->
        <section v-if="activeTab === 'stats'" class="settings-section">
          <h3>统计口径</h3>
          <p class="sec-desc">
            加班费 = 加班时长 × 倍率 × 时薪，时薪由月薪自动换算：月薪 ÷ 21.75 天 ÷ 8 小时（劳社部发〔2008〕3 号法定月计薪天数）。倍率默认对齐《劳动合同法》第四十四条，可按你的合同调整。
          </p>
          <el-form label-position="top" style="max-width: 520px">
            <el-form-item label="月薪（元）">
              <el-input-number v-model="statsCfg.monthlySalary" :min="0" :max="1000000" :step="500" :precision="0" style="width: 100%" />
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px">
                折算时薪：<b style="color: var(--primary)">¥ {{ monthlyToHourly(statsCfg.monthlySalary).toFixed(2) }} / 小时</b>
              </div>
            </el-form-item>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px">
              <el-form-item label="工作日倍率">
                <el-input-number v-model="statsCfg.multiplier.workday" :min="1" :max="5" :step="0.1" :precision="1" style="width: 100%" />
              </el-form-item>
              <el-form-item label="休息日倍率">
                <el-input-number v-model="statsCfg.multiplier.weekend" :min="1" :max="5" :step="0.1" :precision="1" style="width: 100%" />
              </el-form-item>
              <el-form-item label="法定节假日倍率">
                <el-input-number v-model="statsCfg.multiplier.holiday" :min="1" :max="5" :step="0.1" :precision="1" style="width: 100%" />
              </el-form-item>
            </div>
          </el-form>
          <div style="display: flex; justify-content: flex-end">
            <el-button type="primary" @click="saveStatsCfg">保存口径</el-button>
          </div>
        </section>

        <!-- 日报习惯：下班提醒 + 日报模板 -->
        <section v-if="activeTab === 'daily'" class="settings-section">
          <h3>下班提醒</h3>
          <p class="sec-desc">到下班时间还没写今天的日报时，弹一条系统通知。各公司下班时间不同，自己定；一天最多提醒一次，写了日报就安静。</p>
          <el-form label-position="top" style="max-width: 520px">
            <div style="display: flex; gap: 24px; align-items: flex-end; flex-wrap: wrap">
              <el-form-item label="启用提醒">
                <el-switch v-model="reminder.enabled" @change="saveReminder" />
              </el-form-item>
              <el-form-item label="下班时间">
                <el-time-select v-model="reminder.offWorkTime" start="08:00" end="23:30" step="00:30" style="width: 140px" @change="saveReminder" />
              </el-form-item>
            </div>
          </el-form>

          <h3 style="margin-top: 28px">日报模板</h3>
          <p class="sec-desc" v-pre>新建日报时自动预填这份 Markdown 模板，公司格式各不相同，改成你的样子。占位符：{{date}} = 日期（2026-12-18）、{{week}} = 周几（周五）。留空则不预填。</p>
          <el-input
            v-model="tpl.content"
            type="textarea"
            :rows="8"
            style="max-width: 640px"
            placeholder="## 今日完成&#10;- &#10;&#10;## 问题与思考&#10;- &#10;&#10;## 明日计划&#10;- "
          />
          <div style="display: flex; justify-content: flex-end; max-width: 640px; margin-top: 12px">
            <el-button type="primary" @click="saveTemplate">保存模板</el-button>
          </div>

          <h3 style="margin-top: 28px">节假日与调休</h3>
          <p class="sec-desc">
            每年按国务院放假安排维护两份日期表，日报的日期类型即可自动识别：法定节假日按 3 倍加班口径统计，调休补班的周末按工作日算。
            每行一个日期（YYYY-MM-DD），# 后可写备注。保存后对新建 / 编辑日报生效。
          </p>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 14px; max-width: 640px">
            <div>
              <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">法定节假日</div>
              <el-input v-model="holidayCfg.holidays" type="textarea" :rows="7" placeholder="2027-01-01" spellcheck="false" />
            </div>
            <div>
              <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin-bottom: 8px">调休补班日（周末上班）</div>
              <el-input v-model="holidayCfg.workdays" type="textarea" :rows="7" placeholder="2027-02-14" spellcheck="false" />
            </div>
          </div>
          <div style="display: flex; justify-content: flex-end; max-width: 640px; margin-top: 12px; gap: 10px">
            <el-button :loading="holidayBusy" @click="applyHolidayToExisting">按日历修正已有日报…</el-button>
            <el-button type="primary" @click="saveHolidayCfg">保存节假日设置</el-button>
          </div>
        </section>

        <!-- 数据与备份 -->
        <section v-if="activeTab === 'data'" class="settings-section">
          <h3>数据与备份</h3>
          <p class="sec-desc">不依赖云端，不需要数据库服务。你写下的每一个字都归你所有。</p>
          <!-- 路径分隔符统一用 /：跨平台显示一致（Windows 下两种分隔符资源管理器都认） -->
          <div class="path-box">🗄 {{ dataPath }}/moolog.db</div>
          <div class="data-actions" style="display: flex; gap: 10px; margin-top: 16px; flex-wrap: wrap">
            <el-button :icon="Download" :loading="dataBusy" @click="onBackup">备份数据库</el-button>
            <el-button :icon="FolderOpened" :loading="dataBusy" @click="onExportMd">导出全部 Markdown</el-button>
          </div>

          <h3 style="margin-top: 28px">每日自动备份</h3>
          <p class="sec-desc">每天到设定时间自动备份一份（错过时间点开机也会补上），滚动保留最近几份，超出自动清理最旧的——就算忘了手动备份，数据也有兜底。</p>
          <el-form label-position="top" style="max-width: 640px">
            <div style="display: flex; gap: 24px; align-items: flex-start; flex-wrap: wrap">
              <el-form-item label="启用自动备份">
                <el-switch v-model="backupCfg.enabled" @change="saveBackupCfg" />
              </el-form-item>
              <el-form-item label="备份时间" class="stack-item">
                <el-time-select
                  v-model="backupCfg.time"
                  start="00:00"
                  end="23:30"
                  step="00:30"
                  clearable
                  placeholder="启动时备份"
                  style="width: 140px"
                  @change="saveBackupCfg"
                />
                <div style="font-size: 12px; color: var(--text-muted)">留空 = 每天首次启动时立即备份</div>
              </el-form-item>
              <el-form-item label="保留份数">
                <el-input-number v-model="backupCfg.keepCount" :min="1" :max="30" :step="1" :precision="0" @change="saveBackupCfg" />
              </el-form-item>
            </div>
          </el-form>
          <div class="path-box">🗂 {{ backupDirDisplay }}/moolog-YYYYMMDD.db</div>
          <div style="font-size: 12px; margin-top: 8px; color: var(--text-muted)">
            上次自动备份：{{ backupStatus.lastAt || '尚未备份' }}
            <span v-if="backupStatus.lastError" style="color: var(--danger)"> · 失败：{{ backupStatus.lastError }}</span>
          </div>
          <div style="display: flex; gap: 10px; margin-top: 10px">
            <el-button size="small" @click="onPickBackupDir">更改备份目录…</el-button>
            <el-button v-if="backupCfg.dir.trim()" size="small" @click="onResetBackupDir">恢复默认目录</el-button>
          </div>

          <h3 style="margin-top: 28px">还原备份</h3>
          <p class="sec-desc">从一份备份文件恢复全部数据：选择备份 → 确认 → 自动重启。还原前会先把当前数据快照一份（moolog-before-restore-….db），还原错了也能退回来。</p>
          <el-button type="warning" plain :loading="dataBusy" @click="onRestore">从备份还原…</el-button>
          <el-alert type="success" :closable="false" style="margin-top: 14px" title="SQLite 单文件 · 自动保存 · 无需联网 · 备份前自动收紧 WAL 日志保证文件完整" />
        </section>

        <!-- 关于 -->
        <section v-if="activeTab === 'about'">
          <div class="about-hero">
            <div class="about-brand">
              <div class="brand-logo"><CowMark /></div>
              <div>
                <h3>MooLog</h3>
                <div class="about-version">v{{ version }} · OPEN SOURCE · 牛马日志</div>
              </div>
            </div>
            <p>Moo = 牛的叫声，Log = 日志。<br />给认真工作的普通人，一本真正属于自己的工作日志。<br />认真记录，按时下班；牛马，也有草原。</p>
            <div class="about-tags">
              <span class="about-tag">本地优先</span><span class="about-tag">AI 辅助</span><span class="about-tag">Word 导出</span>
              <span class="about-tag">开源免费</span><span class="about-tag">你的数据你做主</span>
            </div>
          </div>
          <div class="about-features">
            <div class="about-feature"><b>工作留痕，不止打卡</b><p>日报、周报、月报、季报到年报统一管理，让每一份付出都有迹可循。</p></div>
            <div class="about-feature"><b>加班记录，清清楚楚</b><p>区分工作日、休息日与法定节假日，为加班统计和劳动权益保留依据。</p></div>
            <div class="about-feature"><b>AI 是助手，不是代笔</b><p>只基于真实日报生成初稿；你可以约束风格、字数与重点，最终由你确认。</p></div>
            <div class="about-feature"><b>开源，意味着信任</b><p>代码公开、数据本地、模型可换。没有账号体系，也不上传你的工作。</p></div>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 「备份时间」下的说明文字另起一行（表单项内容区默认横排，会挤在同一行） */
.stack-item :deep(.el-form-item__content) {
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}
</style>
