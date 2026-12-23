<script setup lang="ts">
/**
 * 系统设置：外观与体验 / AI 助手 / 统计口径 / 日常习惯 / 数据与备份 / 关于 MooLog。
 * 设置读写统一走 settings.get / settings.save（按 key，主进程自动补默认值）。
 * 数据与备份包含：备份中心（列出备份文件、点还原、删除、打开目录）、导入导出、自动备份、重复日报修复。
 * 支持路由 query.tab 直达分类（托盘「打开设置」等）。
 */
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Download, FolderOpened, Upload, Refresh, Delete, MagicStick, Bell, DataAnalysis, Brush, InfoFilled } from '@element-plus/icons-vue'
import CowMark from '../components/CowMark.vue'
import { useActivateRefresh } from '../composables/useActivateRefresh'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { monthlyToHourly } from '@shared/overtime'
import { BUILTIN_YEARS, builtinCalendarText } from '@shared/holidays-builtin'
import { toPlain } from '../utils/plain'
import { version } from '../../../../package.json'
import type {
  AiProtocol,
  AiSettings,
  AppearanceSettings,
  BackupFileInfo,
  BackupSettings,
  BackupStatus,
  CompatSettings,
  DailyTemplateSettings,
  HolidayCalendarSettings,
  PromptSettings,
  ReminderSettings,
  StatsSettings,
  SystemSettings
} from '@shared/types'

const route = useRoute()

/* ---- 分类导航 ---- */
type TabKey = 'appearance' | 'ai' | 'stats' | 'daily' | 'data' | 'about'
const TABS: Array<{ key: TabKey; label: string; icon: unknown }> = [
  { key: 'appearance', label: '外观与体验', icon: Brush },
  { key: 'ai', label: 'AI 助手', icon: MagicStick },
  { key: 'stats', label: '统计口径', icon: DataAnalysis },
  { key: 'daily', label: '日常习惯', icon: Bell },
  { key: 'data', label: '数据与备份', icon: Download },
  { key: 'about', label: '关于 MooLog', icon: InfoFilled }
]
const activeTab = ref<TabKey>('appearance')
const tabs = TABS
if (typeof route.query.tab === 'string' && TABS.some((t) => t.key === route.query.tab)) {
  activeTab.value = route.query.tab as TabKey
}

/* ---- 外观 ----（各设置项的初始值取共享默认值，挂载后被库内值覆盖） */
const appearance = ref<AppearanceSettings>({ ...DEFAULT_SETTINGS.appearance })
const THEMES = [
  { value: 'light', label: '清爽蓝', dots: ['#2563EB', '#0E1B33', '#F5F7FA'] },
  { value: 'dark', label: '深夜码农', dots: ['#3D7EFF', '#0A1322', '#0F172A'] },
  { value: 'cream', label: '牛皮纸本', dots: ['#B45309', '#3F3120', '#F7F1E4'] },
  { value: 'green', label: '草原放牛', dots: ['#1E7F4F', '#122A1D', '#F0F6EF'] }
] as const
const LAYOUTS = [
  { value: 'sidebar', label: '侧边菜单' },
  { value: 'topnav', label: '顶部导航' }
] as const
const LIST_STYLES = [
  { value: 'table', label: '经典表格' },
  { value: 'timeline', label: '时间线' },
  { value: 'split', label: '双栏主从' },
  { value: 'calendar', label: '日历（日报）' }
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

/* ---- 日常习惯：系统开关 / 提醒 / 模板 / 节假日 ---- */
const systemCfg = ref<SystemSettings>({ ...DEFAULT_SETTINGS.system })
const reminder = ref<ReminderSettings>({ ...DEFAULT_SETTINGS.reminder })
const tpl = ref<DailyTemplateSettings>({ ...DEFAULT_SETTINGS.dailyTemplate })
const holidayCfg = ref<HolidayCalendarSettings>({ ...DEFAULT_SETTINGS.holidayCalendar })
const holidayBusy = ref(false)
const builtinText = builtinCalendarText()

async function saveSystem(): Promise<void> {
  await window.moolog.settings.save('system', toPlain(systemCfg.value))
  ElMessage.success('系统设置已保存')
}
async function saveReminder(): Promise<void> {
  await window.moolog.settings.save('reminder', toPlain(reminder.value))
  ElMessage.success('提醒设置已保存')
}
async function saveTemplate(): Promise<void> {
  await window.moolog.settings.save('dailyTemplate', toPlain(tpl.value))
  ElMessage.success('日报模板已保存')
}
async function saveHolidayCfg(): Promise<void> {
  await window.moolog.settings.save('holidayCalendar', toPlain(holidayCfg.value))
  ElMessage.success('节假日设置已保存')
}
/** 切换节假日模式：切自定义且文本框为空时填入内置日历，避免切过去变成空日历；保存仍由按钮触发 */
function onHolidayModeChange(): void {
  if (holidayCfg.value.mode === 'custom' && !holidayCfg.value.holidays.trim() && !holidayCfg.value.workdays.trim()) {
    holidayCfg.value.holidays = builtinText.holidays
    holidayCfg.value.workdays = builtinText.workdays
  }
}
/** 把内置 2026 日历一键填入自定义框（便于在此基础上增改） */
function fillBuiltinToCustom(): void {
  holidayCfg.value = { mode: 'custom', ...builtinText }
  ElMessage.info('已填入内置日历文本，可在此基础上增改后保存')
}

async function applyHolidayToExisting(): Promise<void> {
  holidayBusy.value = true
  try {
    await window.moolog.settings.save('holidayCalendar', toPlain(holidayCfg.value))
    const src = holidayCfg.value.mode === 'custom' ? { holidays: holidayCfg.value.holidays, workdays: holidayCfg.value.workdays } : builtinText
    const count = await window.moolog.report.recomputeDayTypes(src.holidays, src.workdays, { dryRun: true })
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
      if (action !== 'cancel') return
      recompute = false
    }
    await window.moolog.report.recomputeDayTypes(src.holidays, src.workdays, { recomputeOvertime: recompute })
    ElMessage.success(`已修正 ${count} 篇日报的日期类型${recompute ? '并重算加班时长' : ''}`)
  } finally {
    holidayBusy.value = false
  }
}

/* ---- AI ---- */
const ai = ref<AiSettings>({ ...DEFAULT_SETTINGS.ai })
const prompt = ref<PromptSettings>({ ...DEFAULT_SETTINGS.prompt })
const testing = ref(false)

/** 常用服务商预设（降低首次配置门槛） */
const PROVIDERS: Array<{ label: string; protocol: AiProtocol; baseUrl: string; model: string }> = [
  { label: '智谱 GLM（OpenAI 兼容）', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { label: '智谱 GLM Coding Plan（Claude 协议）', protocol: 'anthropic', baseUrl: 'https://open.bigmodel.cn/api/anthropic', model: 'glm-4.6' },
  { label: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { label: '通义千问', protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { label: '月之暗面 Kimi', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { label: 'Claude 官方', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  { label: 'Gemini 官方', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash' }
]
const providerPick = ref('')
function applyProvider(label: string): void {
  const p = PROVIDERS.find((x) => x.label === label)
  if (!p) return
  ai.value.protocol = p.protocol
  ai.value.baseUrl = p.baseUrl
  ai.value.model = p.model
  ElMessage.success(`已填入 ${p.label} 推荐配置，请补充 API Key 后保存`)
}

/** 各协议的推荐配置：切换协议时预填 */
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
    ElMessage.error(`测试连接异常：${(err as Error).message}`)
  } finally {
    testing.value = false
  }
}
async function saveAi(): Promise<void> {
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

/* ---- 数据与备份 ---- */
const backupCfg = ref<BackupSettings>({ ...DEFAULT_SETTINGS.backup })
const backupDirDisplay = computed(() => backupCfg.value.dir.trim() || `${dataPath.value}/backups`)
const backupStatus = ref<BackupStatus>({ lastAt: '', lastError: '' })
const backupFiles = ref<BackupFileInfo[]>([])
const duplicateDailies = ref<Array<{ date: string; count: number }>>([])

async function loadBackups(): Promise<void> {
  backupFiles.value = await window.moolog.data.listBackups()
  duplicateDailies.value = await window.moolog.report.duplicateDailies()
}

async function saveBackupCfg(): Promise<void> {
  await window.moolog.settings.save('backup', toPlain(backupCfg.value))
  ElMessage.success('备份设置已保存')
  await loadBackups()
}
async function onPickBackupDir(): Promise<void> {
  const dir = await window.moolog.data.pickBackupDir()
  if (!dir) return
  backupCfg.value.dir = dir
  await saveBackupCfg()
}
async function onResetBackupDir(): Promise<void> {
  backupCfg.value.dir = ''
  await saveBackupCfg()
}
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
/** 备份中心：从列表中的备份文件直接还原 */
async function onRestoreFile(f: BackupFileInfo): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.data.restoreBackupFile(f.path)
    if (!r.ok && !r.canceled) ElMessage.error(r.error)
  } catch (err) {
    ElMessage.error(`还原异常：${(err as Error).message}`)
  } finally {
    dataBusy.value = false
  }
}
async function onDeleteFile(f: BackupFileInfo): Promise<void> {
  const r = await window.moolog.data.deleteBackupFile(f.path)
  if (r.ok) {
    ElMessage.success('已删除')
    await loadBackups()
  } else if (!r.canceled) ElMessage.error(r.error)
}
/** 清理老库遗留的同日重复日报（保留最新更新的一篇） */
async function onDedupe(date: string): Promise<void> {
  try {
    await ElMessageBox.confirm(
      `${date} 有不止一篇日报（一天一篇规则建立前留下的重复数据）。\n清理将只保留最后更新的一篇，其余删除，不可恢复。`,
      '清理重复日报',
      { type: 'warning', confirmButtonText: '保留最新并清理', cancelButtonText: '取消' }
    )
  } catch {
    return
  }
  const removed = await window.moolog.report.dedupeDaily(date)
  ElMessage.success(`已清理 ${removed} 篇重复日报`)
  await loadBackups()
  if (!duplicateDailies.value.length) ElMessage.success('重复数据已清理，一天一篇约束已恢复')
}
/** 备份类型标签 */
const kindLabel: Record<BackupFileInfo['kind'], string> = { auto: '每日自动', snapshot: '还原前快照', manual: '手动 / 其他' }
/** 文件大小格式化 */
function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(2)} MB`
}

/* ---- 数据 ---- */
const dataPath = ref('')
const dataBusy = ref(false)
const updateChecking = ref(false)

async function onBackup(): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.data.backup()
    if (r.ok) {
      ElMessage.success(`备份完成：${r.value}`)
      await loadBackups()
    } else if (!r.canceled) ElMessage.error(r.error)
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
async function onImportMd(): Promise<void> {
  dataBusy.value = true
  try {
    const r = await window.moolog.report.importMarkdown()
    if (r.ok) ElMessage.success(`已导入 ${r.value.imported} 篇日报${r.value.skipped ? `，跳过 ${r.value.skipped} 篇（日期已有记录或无法识别）` : ''}`)
    else if (!r.canceled) ElMessage.error(r.error)
  } finally {
    dataBusy.value = false
  }
}
async function openDir(target: 'data' | 'backups'): Promise<void> {
  await window.moolog.app.openDir(target)
}
async function checkUpdate(): Promise<void> {
  updateChecking.value = true
  try {
    const r = await window.moolog.app.checkUpdate()
    if (r.ok) ElMessage.success(r.message)
    else ElMessage.warning(r.message)
  } finally {
    updateChecking.value = false
  }
}
async function relaunch(): Promise<void> {
  await window.moolog.app.relaunch()
}

/** 拉取设置页全部数据（挂载与 keep-alive 回到本页共用） */
async function loadAll(): Promise<void> {
  const [appearanceV, aiV, promptV, statsV, reminderV, tplV, backupV, holidayV, statusV, compatV, pathV, systemV] = await Promise.all([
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
    window.moolog.app.dataPath(),
    window.moolog.settings.get('system')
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
  systemCfg.value = systemV
  await loadBackups()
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
          <el-icon><component :is="t.icon" /></el-icon>{{ t.label }}
        </button>
      </nav>

      <div>
        <!-- 外观与体验 -->
        <section v-if="activeTab === 'appearance'" class="settings-section">
          <h3>让记录，也有自己的气质。</h3>
          <p class="sec-desc">所有选择即刻生效并持久化保存。</p>
          <div style="font-size: 12px; font-weight: 600; color: var(--text-secondary); margin: 18px 0 8px">主题色调</div>
          <div style="display: flex; gap: 8px; flex-wrap: wrap">
            <button
              v-for="t in THEMES"
              :key="t.value"
              class="theme-chip"
              :class="{ active: appearance.theme === t.value }"
              @click="saveAppearance({ theme: t.value })"
            >
              <span class="theme-dots"><i v-for="c in t.dots" :key="c" :style="{ background: c }" /></span>{{ t.label }}
            </button>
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
          <p class="sec-desc" style="margin-top: 10px">「日历」视图仅对日报生效，可一眼看到哪天写了、哪天漏了，点空白日期直接补写。</p>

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
          <div class="privacy-note">
            🔒 数据边界：不使用 AI 时，你的日报只存在本机；点击「生成」时，仅把所选时间段的日报素材（或你粘贴的素材）发送给你在上面配置的模型服务商。
          </div>
          <el-form label-position="top" style="max-width: 640px">
            <el-form-item label="常用服务商（一键预填协议 / 地址 / 模型）">
              <el-select v-model="providerPick" placeholder="选择后自动填入，API Key 仍需自己填" style="width: 100%" @change="applyProvider">
                <el-option v-for="p in PROVIDERS" :key="p.label" :label="p.label" :value="p.label" />
              </el-select>
            </el-form-item>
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
                （也可在加班统计页直接填月薪）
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

        <!-- 日常习惯：系统行为 / 下班提醒 / 日报模板 / 节假日日历 -->
        <section v-if="activeTab === 'daily'" class="settings-section">
          <h3>系统行为</h3>
          <p class="sec-desc">让 MooLog 像一个常驻的桌面伙伴：关窗不退出、到点提醒、并支持开机自启和全局速记快捷键，下班写日报提醒才能持续起作用。</p>
          <div style="display: flex; flex-direction: column; gap: 12px; max-width: 640px; margin-bottom: 8px">
            <div class="switch-row">
              <el-switch v-model="systemCfg.closeToTray" @change="saveSystem" />
              <div>
                <div class="switch-title">关闭窗口时最小化到系统托盘</div>
                <div class="switch-desc">窗口隐藏但调度器继续运行（下班提醒、自动备份）；完全退出请在托盘图标右键「退出 MooLog」</div>
              </div>
            </div>
            <div class="switch-row">
              <el-switch v-model="systemCfg.autoStart" @change="saveSystem" />
              <div>
                <div class="switch-title">开机自动启动 <span class="switch-tag">仅安装版生效</span></div>
                <div class="switch-desc">登录系统后自动在后台打开 MooLog（开发模式不生效）</div>
              </div>
            </div>
            <div class="switch-row">
              <el-switch v-model="systemCfg.globalShortcut" @change="saveSystem" />
              <div>
                <div class="switch-title">全局速记快捷键 Ctrl+Shift+M</div>
                <div class="switch-desc">在任意窗口按快捷键唤起「随手速记」，随时记下今天的痕迹</div>
              </div>
            </div>
          </div>

          <h3 style="margin-top: 28px">下班提醒</h3>
          <p class="sec-desc">到下班时间还没写今天的日报时，弹一条系统通知。各公司下班时间不同，自己定；一天最多提醒一次，写了日报就安静。默认跳过周末与法定节假日（含内置调休日历），调休补班日照常提醒。</p>
          <el-form label-position="top" style="max-width: 640px">
            <div style="display: flex; gap: 24px; align-items: flex-end; flex-wrap: wrap">
              <el-form-item label="启用提醒">
                <el-switch v-model="reminder.enabled" @change="saveReminder" />
              </el-form-item>
              <el-form-item label="下班时间">
                <el-time-select v-model="reminder.offWorkTime" start="08:00" end="23:30" step="00:30" style="width: 140px" @change="saveReminder" />
              </el-form-item>
              <el-form-item label="仅工作日提醒（跳过周末 / 法定节假日）">
                <el-switch v-model="reminder.onlyWorkdays" @change="saveReminder" />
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
            已内置 {{ BUILTIN_YEARS.join(' / ') }} 年国务院放假安排，默认直接生效，无需手工维护；日期类型智能识别、下班提醒与加班口径都据此判断。
            需要修正或补充未收录年份时切到「自定义」，每行一个日期（YYYY-MM-DD），# 后可写备注。
          </p>
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px">
            <el-radio-group v-model="holidayCfg.mode" @change="onHolidayModeChange">
              <el-radio-button value="builtin">内置日历（推荐）</el-radio-button>
              <el-radio-button value="custom">自定义</el-radio-button>
            </el-radio-group>
            <el-button v-if="holidayCfg.mode === 'custom'" size="small" @click="fillBuiltinToCustom">填入内置日历到文本框</el-button>
          </div>
          <template v-if="holidayCfg.mode === 'custom'">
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
          </template>
          <div v-else class="builtin-preview">
            <div><b>法定节假日</b>：{{ builtinText.holidays.split('\n').length }} 天 · <b>调休补班</b>：{{ builtinText.workdays.split('\n').length }} 天</div>
            <div class="builtin-years">收录年份：{{ BUILTIN_YEARS.join('、') }}；未收录年份自动按周末规则识别</div>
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
          <div class="path-box">
            🗄 {{ dataPath }}/moolog.db
            <el-button link type="primary" size="small" :icon="FolderOpened" @click="openDir('data')">打开目录</el-button>
          </div>
          <div class="data-actions" style="display: flex; gap: 10px; margin-top: 16px; flex-wrap: wrap">
            <el-button :icon="Download" :loading="dataBusy" @click="onBackup">备份数据库</el-button>
            <el-button :icon="FolderOpened" :loading="dataBusy" @click="onExportMd">导出全部 Markdown</el-button>
            <el-button :icon="Upload" :loading="dataBusy" @click="onImportMd">导入 Markdown 日报</el-button>
          </div>

          <h3 style="margin-top: 28px">每日自动备份</h3>
          <p class="sec-desc">每天备份一份：当天首次启动时立即补备（未到设定时间也备，避免只在上班时段开应用时永远漏备）；应用跨夜常驻时到设定时间再备。滚动保留最近几份，超出自动清理最旧的；还原前快照只保留最近 3 份。</p>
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
          <div class="path-box">
            🗂 {{ backupDirDisplay }}/moolog-YYYYMMDD.db
            <el-button link type="primary" size="small" :icon="FolderOpened" @click="openDir('backups')">打开备份目录</el-button>
          </div>
          <div style="font-size: 12px; margin-top: 8px; color: var(--text-muted)">
            上次自动备份：{{ backupStatus.lastAt || '尚未备份' }}
            <span v-if="backupStatus.lastError" style="color: var(--danger)"> · 失败：{{ backupStatus.lastError }}</span>
          </div>
          <div style="display: flex; gap: 10px; margin-top: 10px">
            <el-button size="small" @click="onPickBackupDir">更改备份目录…</el-button>
            <el-button v-if="backupCfg.dir.trim()" size="small" @click="onResetBackupDir">恢复默认目录</el-button>
          </div>

          <h3 style="margin-top: 28px">备份中心</h3>
          <p class="sec-desc">列出备份目录中的 .db 文件（每日自动 / 还原前快照 / 手动备份），可直接从某一份还原，无需在系统文件框里翻找。</p>
          <div v-if="backupFiles.length" class="backup-list">
            <div v-for="f in backupFiles" :key="f.name" class="backup-item">
              <div class="backup-item-main">
                <span class="backup-name">{{ f.name }}</span>
                <span class="backup-meta">{{ kindLabel[f.kind] }} · {{ fmtSize(f.size) }} · {{ f.modifiedAt }}</span>
              </div>
              <div class="backup-item-actions">
                <el-button size="small" :loading="dataBusy" @click="onRestoreFile(f)">还原</el-button>
                <el-button size="small" :icon="Delete" text type="danger" @click="onDeleteFile(f)" />
              </div>
            </div>
          </div>
          <el-empty v-else description="备份目录里还没有备份文件" :image-size="56" />

          <!-- 老库遗留的同日重复日报：数据修复入口 -->
          <template v-if="duplicateDailies.length">
            <h3 style="margin-top: 28px">数据修复：同日重复日报</h3>
            <p class="sec-desc">以下日期存在多篇日报（「一天一篇」约束建立前留下的数据），点清理会保留最后更新的一篇，其余删除。</p>
            <div class="dupe-list">
              <div v-for="d in duplicateDailies" :key="d.date" class="dupe-item">
                <span>{{ d.date }}（{{ d.count }} 篇）</span>
                <el-button size="small" type="warning" plain @click="onDedupe(d.date)">保留最新并清理</el-button>
              </div>
            </div>
          </template>

          <h3 style="margin-top: 28px">还原备份</h3>
          <p class="sec-desc">从系统文件框选择任意备份恢复全部数据：选择备份 → 确认 → 自动重启。还原前会先把当前数据留一份快照（moolog-before-restore-….db），还原错了也能退回来。</p>
          <el-button type="warning" plain :loading="dataBusy" @click="onRestore">从文件还原…</el-button>
          <el-alert type="success" :closable="false" style="margin-top: 14px" title="SQLite 单文件 · 自动保存 · 无需联网 · VACUUM INTO 一致性快照保证备份完整" />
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
          <div class="about-actions">
            <el-button :icon="Refresh" :loading="updateChecking" @click="checkUpdate">检查新版本</el-button>
            <el-button @click="relaunch">重启应用</el-button>
            <span class="about-note">检查版本只查询 GitHub Release 信息，不发送任何本机数据；数据仅在使用 AI 时经你配置的模型服务。</span>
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
/* 主题色卡按钮：直接显示三色预览，比纯文字直观 */
.theme-chip {
  display: inline-flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 10px;
  border: 1px solid var(--border); background: var(--card); color: var(--text-secondary);
  font-size: 13px; font-family: inherit; cursor: pointer; transition: all .16s;
}
.theme-chip:hover { border-color: var(--primary-tint-2); color: var(--primary) }
.theme-chip.active { border-color: var(--primary); background: var(--primary-tint); color: var(--primary); font-weight: 600; box-shadow: 0 0 0 1px var(--primary) }
.theme-dots { display: inline-flex; gap: 2px }
.theme-dots i { width: 9px; height: 9px; border-radius: 50%; border: 1px solid rgba(0,0,0,.08) }

.privacy-note {
  background: var(--primary-tint); border: 1px solid var(--primary-tint-2); border-radius: 10px;
  padding: 10px 14px; font-size: 12px; color: var(--text-secondary); line-height: 1.7; margin-bottom: 16px; max-width: 640px;
}

/* 系统行为开关行 */
.switch-row { display: flex; align-items: flex-start; gap: 12px; padding: 6px 0 }
.switch-title { font-size: 13px; font-weight: 600; color: var(--text) }
.switch-desc { font-size: 11.5px; color: var(--text-muted); margin-top: 2px; line-height: 1.6 }
.switch-tag { font-size: 10px; padding: 1px 6px; border-radius: 6px; background: var(--warn-bg); color: var(--warn-fg); margin-left: 4px; font-weight: 500 }

.builtin-preview {
  background: var(--thead-bg); border: 1px solid var(--border-light); border-radius: 10px;
  padding: 12px 14px; font-size: 12.5px; color: var(--text-secondary); max-width: 640px;
}
.builtin-years { font-size: 11.5px; color: var(--text-muted); margin-top: 4px }

/* 备份中心与重复数据 */
.backup-list { display: flex; flex-direction: column; gap: 6px; max-width: 640px; margin-top: 12px }
.backup-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 12px; border: 1px solid var(--border-light); border-radius: 9px; background: var(--card);
}
.backup-item-main { min-width: 0; display: flex; flex-direction: column; gap: 2px }
.backup-name { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
.backup-meta { font-size: 11px; color: var(--text-muted) }
.backup-item-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0 }
.dupe-list { display: flex; flex-direction: column; gap: 6px; max-width: 640px }
.dupe-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 8px 12px; border: 1px solid var(--warn-border); border-radius: 9px; background: var(--warn-bg);
  font-size: 12.5px; color: var(--warn-fg);
}

.about-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 18px }
.about-note { font-size: 11.5px; color: var(--text-muted); flex: 1; min-width: 220px }
</style>
