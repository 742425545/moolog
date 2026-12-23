/**
 * 设置键与默认值的单一来源：主进程读取时按字段补默认值（老库缺字段自动补齐），
 * 渲染层无需各自维护一份默认值。新增设置键时在此登记即可。
 */
import type {
  AiSettings,
  AppearanceSettings,
  BackupSettings,
  DailyTemplateSettings,
  HolidayCalendarSettings,
  PromptSettings,
  ReminderSettings,
  StatsSettings,
  SystemSettings
} from './types'
import { DEFAULT_STATS } from './overtime'

/** 设置键 → 存储实体的映射（settings 表 key 列的取值范围） */
export interface SettingsMap {
  ai: AiSettings
  appearance: AppearanceSettings
  prompt: PromptSettings
  stats: StatsSettings
  reminder: ReminderSettings
  dailyTemplate: DailyTemplateSettings
  backup: BackupSettings
  holidayCalendar: HolidayCalendarSettings
  system: SystemSettings
}

/** 设置键联合类型 */
export type SettingsKey = keyof SettingsMap

/** 各设置键的默认值（首次使用 / 老库缺字段时补齐） */
export const DEFAULT_SETTINGS: SettingsMap = {
  ai: { protocol: 'openai', baseUrl: '', apiKey: '', model: '' },
  appearance: { theme: 'green', layout: 'sidebar', listStyle: 'table' },
  prompt: { extra: '语言简洁务实，多用动词开头；量化成果优先；不夸大、不虚构未做的事。' },
  stats: { ...DEFAULT_STATS, multiplier: { ...DEFAULT_STATS.multiplier } },
  reminder: { enabled: false, offWorkTime: '18:00', onlyWorkdays: true },
  dailyTemplate: { content: '' },
  backup: { enabled: true, keepCount: 7, dir: '', time: '' },
  holidayCalendar: { mode: 'builtin', holidays: '', workdays: '' },
  system: { autoStart: false, closeToTray: true, globalShortcut: true }
}
