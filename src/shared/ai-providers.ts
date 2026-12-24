/**
 * AI 服务商预设与协议占位示例（设置页与单测共用）。
 * 常用服务商只是配置快捷方式，不限制可接入的服务：列表外的模型选「自定义」，
 * 再按服务文档选择接口协议（OpenAI 兼容 / Anthropic Claude / Gemini）并填写地址与模型。
 */
import type { AiProtocol } from './types'

export interface AiProviderPreset {
  value: string
  label: string
  protocol: AiProtocol
  baseUrl: string
  model: string
}

export const CUSTOM_PROVIDER = 'custom'

/** 常用服务商预设（一键预填协议 / 地址 / 模型） */
export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  { value: 'zhipu', label: '智谱 GLM（OpenAI 兼容）', protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  { value: 'zhipu-coding', label: '智谱 GLM Coding Plan（Claude 协议）', protocol: 'anthropic', baseUrl: 'https://open.bigmodel.cn/api/anthropic', model: 'glm-4.6' },
  { value: 'deepseek', label: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { value: 'qwen', label: '通义千问', protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { value: 'kimi', label: '月之暗面 Kimi', protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  { value: 'claude', label: 'Claude 官方', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  { value: 'gemini', label: 'Gemini 官方', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash' }
]

/** 各协议输入框的占位示例 */
export const AI_PROTOCOL_PRESETS: Record<AiProtocol, { baseUrl: string; model: string }> = {
  openai: { baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-5' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com', model: 'gemini-2.0-flash' }
}

const PRESET_BASE_URLS = new Set(AI_PROVIDER_PRESETS.map((p) => p.baseUrl))
const PRESET_MODELS = new Set(AI_PROVIDER_PRESETS.map((p) => p.model))

/** 协议与服务地址完全匹配某个常用预设时返回该预设（模型可自由改，不要求完全一致） */
export function matchProviderPreset(protocol: AiProtocol, baseUrl: string): AiProviderPreset | undefined {
  const normalized = baseUrl.trim()
  return AI_PROVIDER_PRESETS.find((p) => p.protocol === protocol && p.baseUrl === normalized)
}

/** 设置页下拉显示值：命中预设显示预设，否则显示「自定义」 */
export function providerSelectionId(protocol: AiProtocol, baseUrl: string): string {
  return matchProviderPreset(protocol, baseUrl)?.value ?? CUSTOM_PROVIDER
}

export function isPresetBaseUrl(value: string): boolean {
  return PRESET_BASE_URLS.has(value.trim())
}

export function isPresetModel(value: string): boolean {
  return PRESET_MODELS.has(value.trim())
}

/** 清掉由常用服务商预设带入的地址 / 模型（用户手填的自定义内容保留） */
export function clearPresetEndpoint(settings: { baseUrl: string; model: string }): void {
  if (isPresetBaseUrl(settings.baseUrl)) settings.baseUrl = ''
  if (isPresetModel(settings.model)) settings.model = ''
}
