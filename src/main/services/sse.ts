/**
 * SSE 流解析（openai / anthropic / gemini 三协议通用）：
 * 按行读取 data: 负载，[DONE] 与协议结束事件（anthropic message_stop）终止，
 * 增量文本经 onDelta 回调。独立成纯模块（不依赖 Electron），便于单测。
 */
import type { AiProtocol } from '@shared/types'

/** 从一条 SSE JSON 中提取增量文本（三个协议的事件结构不同） */
export function extractDelta(protocol: AiProtocol, json: Record<string, unknown>): string {
  if (protocol === 'anthropic') {
    // {type:'content_block_delta', delta:{type:'text_delta', text:'...'}}
    if (json.type !== 'content_block_delta') return ''
    const delta = json.delta as { text?: string } | undefined
    return delta?.text ?? ''
  }
  if (protocol === 'gemini') {
    // {candidates:[{content:{parts:[{text:'...'}]}}]}，parts 多段时拼接
    const candidates = json.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined
    return (candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('')
  }
  // openai：{choices:[{delta:{content:'...'}}]}
  const choices = json.choices as Array<{ delta?: { content?: string } }> | undefined
  return choices?.[0]?.delta?.content ?? ''
}

/** consumeSse 的结果 */
export interface SseResult {
  /** 输出是否被模型长度上限截断（需提示用户，避免拿到半篇还以为写完了） */
  truncated: boolean
  /** 流内返回的协议错误（部分网关在 HTTP 200 中发送 error 事件） */
  error?: string
}

/** 从一条事件 JSON 中提取协议错误：Anthropic error 事件、OpenAI/Gemini 顶层 error 字段 */
function extractStreamError(json: Record<string, unknown>): string {
  const raw = json.error
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (raw && typeof raw === 'object') {
    const detail = raw as Record<string, unknown>
    const text = [detail.type, detail.message].filter((v): v is string => typeof v === 'string' && !!v).join(': ')
    return text || '模型服务返回错误'
  }
  if (json.type === 'error') {
    return typeof json.message === 'string' && json.message ? json.message : '模型服务返回错误'
  }
  return ''
}

/**
 * 消费 SSE 响应流：流读尽 / 收到 [DONE] / anthropic message_stop 时返回。
 * 事件可能跨网络分块被拆断，靠 buffer 按行拼接。
 * onData：每收到一行（含空行与注释心跳）回调一次，供上层做「流空闲」看门狗喂狗。
 * 同时检测各协议的「长度上限截断」信号：openai finish_reason=length、
 * anthropic message_delta.stop_reason=max_tokens、gemini finishReason=MAX_TOKENS。
 */
export async function consumeSse(
  body: ReadableStream<Uint8Array>,
  protocol: AiProtocol,
  onDelta: (text: string) => void,
  onData?: () => void
): Promise<SseResult> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let done = false
  let truncated = false
  let streamError = ''
  while (!done) {
    const { value, done: finished } = await reader.read()
    if (finished) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      onData?.() // 任何一行（含空行与 : 注释心跳）都算链路活跃
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      const payload = trimmed.slice(5).trim()
      if (payload === '[DONE]') {
        done = true
        break
      }
      let json: Record<string, unknown>
      try {
        json = JSON.parse(payload) as Record<string, unknown>
      } catch {
        continue // 忽略无法解析的心跳/注释行
      }
      if (protocol === 'anthropic' && json.type === 'message_stop') {
        done = true
        break
      }
      const error = extractStreamError(json)
      if (error) {
        streamError = error
        done = true
        break
      }
      if (isTruncated(protocol, json)) truncated = true
      const delta = extractDelta(protocol, json)
      if (delta) onDelta(delta)
    }
  }
  if (done) await reader.cancel().catch(() => undefined)
  return streamError ? { truncated, error: streamError } : { truncated }
}

/** 检测一条事件是否携带「输出被长度上限截断」信号（三协议字段各不相同） */
function isTruncated(protocol: AiProtocol, json: Record<string, unknown>): boolean {
  if (protocol === 'anthropic') {
    // {type:'message_delta', delta:{stop_reason:'max_tokens'}}
    if (json.type !== 'message_delta') return false
    return (json.delta as { stop_reason?: string } | undefined)?.stop_reason === 'max_tokens'
  }
  if (protocol === 'gemini') {
    // {candidates:[{finishReason:'MAX_TOKENS'}]}
    const candidates = json.candidates as Array<{ finishReason?: string }> | undefined
    return candidates?.[0]?.finishReason === 'MAX_TOKENS'
  }
  // openai：{choices:[{finish_reason:'length'}]}（末块 delta 为空）
  const choices = json.choices as Array<{ finish_reason?: string | null }> | undefined
  return choices?.[0]?.finish_reason === 'length'
}
