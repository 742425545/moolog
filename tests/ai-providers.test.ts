/** AI 服务商预设：自定义选项、按协议匹配与切换协议时清理旧预设的依据 */
import { describe, expect, it } from 'vitest'
import {
  AI_PROVIDER_PRESETS,
  CUSTOM_PROVIDER,
  clearPresetEndpoint,
  isPresetBaseUrl,
  isPresetModel,
  matchProviderPreset,
  providerSelectionId
} from '../src/shared/ai-providers'

describe('AI 服务商预设', () => {
  it('未填地址或使用任意自定义地址/协议组合时返回自定义', () => {
    expect(providerSelectionId('openai', '')).toBe(CUSTOM_PROVIDER)
    expect(providerSelectionId('openai', 'http://127.0.0.1:8000/v1')).toBe(CUSTOM_PROVIDER)
    expect(providerSelectionId('openai', 'https://api.anthropic.com')).toBe(CUSTOM_PROVIDER)
  })

  it('协议与地址命中常用预设时返回该预设，模型可自行修改', () => {
    expect(providerSelectionId('openai', '  https://api.deepseek.com  ')).toBe('deepseek')
    expect(providerSelectionId('anthropic', 'https://api.anthropic.com')).toBe('claude')
    expect(matchProviderPreset('gemini', 'https://generativelanguage.googleapis.com')?.value).toBe('gemini')
  })

  it('所有预设的地址与模型都能被识别，便于切协议/切自定义时清理旧预设', () => {
    for (const p of AI_PROVIDER_PRESETS) {
      expect(isPresetBaseUrl(p.baseUrl)).toBe(true)
      expect(isPresetModel(p.model)).toBe(true)
    }
    expect(isPresetBaseUrl('http://127.0.0.1:8000/v1')).toBe(false)
    expect(isPresetModel('my-private-model')).toBe(false)
  })

  it('切换自定义或协议时只清掉预设带入的地址与模型，手填内容保留', () => {
    const preset = { baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' }
    clearPresetEndpoint(preset)
    expect(preset).toEqual({ baseUrl: '', model: '' })

    const custom = { baseUrl: 'http://127.0.0.1:8000/v1', model: 'my-private-model' }
    clearPresetEndpoint(custom)
    expect(custom).toEqual({ baseUrl: 'http://127.0.0.1:8000/v1', model: 'my-private-model' })
  })
})
