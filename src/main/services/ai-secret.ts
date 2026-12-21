/**
 * AI 设置的密钥加解密：apiKey 经 Electron safeStorage（Windows = DPAPI）加密后落库，
 * 备份 / 导出数据库文件时密钥不再以明文随文件带出。
 * 解密失败（如换机还原备份）按「未配置」处理，用户重填即可；旧版明文自动兼容。
 */
import { safeStorage } from 'electron'
import { getSettings, setSettings } from '../db/settings'
import type { DatabaseType } from '../db/types'
import type { AiSettings } from '@shared/types'

/** 库内存储结构：apiKeyEnc = safeStorage 加密后的 key（base64）；apiKey 明文字段仅旧版本遗留 */
interface StoredAi extends Partial<AiSettings> {
  apiKeyEnc?: string
}

/** 读取 AI 设置：解密 key，缺字段补默认值（兼容无 protocol 的旧结构） */
export function readAiSettings(db: DatabaseType): AiSettings {
  const raw = getSettings<StoredAi>(db, 'ai', {})
  let apiKey = ''
  if (raw.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
    try {
      apiKey = safeStorage.decryptString(Buffer.from(raw.apiKeyEnc, 'base64'))
    } catch {
      apiKey = '' // 解密失败视为未配置（如换机还原的备份）
    }
  }
  if (!apiKey) apiKey = raw.apiKey ?? '' // 旧版本存的明文
  return {
    protocol: raw.protocol ?? 'openai',
    baseUrl: raw.baseUrl ?? '',
    apiKey,
    model: raw.model ?? ''
  }
}

/** 保存 AI 设置：key 加密落库；加密不可用时退回明文以保证可用 */
export function writeAiSettings(db: DatabaseType, v: AiSettings): void {
  const value: StoredAi = {
    protocol: v.protocol,
    baseUrl: v.baseUrl,
    model: v.model,
    apiKeyEnc:
      v.apiKey && safeStorage.isEncryptionAvailable()
        ? safeStorage.encryptString(v.apiKey).toString('base64')
        : ''
  }
  if (!value.apiKeyEnc) value.apiKey = v.apiKey
  setSettings(db, 'ai', value)
}
