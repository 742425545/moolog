/**
 * AI 生成服务：多协议流式生成（openai 兼容 / anthropic / gemini），
 * 手写 SSE 解析，增量文本经回调推送（由 IPC 层转发到渲染进程）。
 */
import { listDailyMaterial } from '../db/report'
import type { DatabaseType } from '../db/types'
import { REPORT_TYPE_LABEL } from '@shared/labels'
import type { AiGenerateRequest, AiProtocol, AiSettings, PromptSettings } from '@shared/types'

/** 流式回调：kind=chunk 携带增量文本；done/error 结束 */
export type StreamCallback = (event: { kind: 'chunk' | 'done' | 'error'; text?: string; message?: string }) => void

/** 构建系统提示：汇报助手角色 + 输出结构 + 用户默认 prompt + 领导要求约束 */
function buildSystemPrompt(req: AiGenerateRequest, promptSettings: PromptSettings): string {
  const lines = [
    `你是一名专业的职场汇报助手，任务是基于用户提供的真实日报素材，撰写一份${REPORT_TYPE_LABEL[req.type]}。`,
    '要求：',
    '- 只使用素材中的事实，不得虚构工作内容或数据；',
    '- 语言简洁务实，多用动词开头，量化成果优先；',
    '- 使用 Markdown 输出：一级分节用 ##，子项用列表；',
    '- 素材中的加班信息可作为附注，但不要夸大。'
  ]
  if (promptSettings.extra?.trim()) lines.push(`用户默认要求：${promptSettings.extra.trim()}`)
  if (req.requirement?.trim()) lines.push(`本次特别要求（优先级更高）：${req.requirement.trim()}`)
  return lines.join('\n')
}

/** 构建用户消息：时间段 + 每篇日报素材（含工时与加班信息）；日报走手动粘贴素材（extraMaterial） */
function buildUserPrompt(db: DatabaseType, req: AiGenerateRequest): { text: string; materialCount: number } {
  // 日报 AI 帮写：用户手动粘贴的今日素材直接作为上下文，不查库内日报
  if (req.extraMaterial?.trim()) {
    return { text: `日期：${req.fromDate}\n用户提供的今日素材：\n\n${req.extraMaterial.trim()}`, materialCount: 1 }
  }
  const material = listDailyMaterial(db, req.fromDate, req.toDate)
  const body = material
    .map((m) => {
      const meta: string[] = []
      if (m.workHours > 0) meta.push(`当日工作 ${m.workHours} 小时`)
      if (m.overtimeHours > 0) meta.push(`加班 ${m.overtimeHours} 小时`)
      const metaLine = meta.length ? `（${meta.join('，')}）` : ''
      return `【${m.date}】${m.title}${metaLine}\n${m.content}`
    })
    .join('\n\n')
  const text = `时间段：${req.fromDate} 至 ${req.toDate}\n共 ${material.length} 篇日报素材：\n\n${body}`
  return { text, materialCount: material.length }
}

/** 协议适配后的请求描述（url + 请求头 + 请求体，三个协议统一收敛为该结构） */
interface ChatRequest {
  url: string
  headers: Record<string, string>
  body: string
}

/** 清除粘贴内容中的不可见脏字符：控制符、零宽字符（U+200B 等，trim 清不掉）、方向标记、BOM */
function cleanText(s: string): string {
  return s.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '').trim()
}

/** 按协议构造对话请求：openai → /chat/completions；anthropic → /v1/messages；gemini → :streamGenerateContent?alt=sse */
function buildChatRequest(aiRaw: AiSettings, system: string, user: string, stream: boolean): ChatRequest {
  const base = cleanText(aiRaw.baseUrl).replace(/\/+$/, '')
  const apiKey = cleanText(aiRaw.apiKey)
  const model = cleanText(aiRaw.model)
  if (aiRaw.protocol === 'anthropic') {
    return {
      url: `${base}/v1/messages`,
      // 同时发 x-api-key（Anthropic 官方）与 Bearer（智谱 /api/anthropic 等兼容中转按 Claude Code 的 AUTH_TOKEN 方式鉴权）
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        Authorization: `Bearer ${apiKey}`,
        'anthropic-version': '2023-06-01'
      },
      // anthropic 的 system 是顶层字段；max_tokens 必填
      body: JSON.stringify({ model, stream, max_tokens: 8192, system, messages: [{ role: 'user', content: user }] })
    }
  }
  if (aiRaw.protocol === 'gemini') {
    return {
      // 流式走 streamGenerateContent?alt=sse（标准 SSE data: 行，与另两个协议共用解析循环）；测试连接走非流式端点
      url: `${base}/v1beta/models/${encodeURIComponent(model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }] })
    }
  }
  return {
    url: `${base}/chat/completions`,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, stream, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
  }
}

/** 从一条 SSE JSON 中提取增量文本（三个协议的事件结构不同） */
function extractDelta(protocol: AiProtocol, json: Record<string, unknown>): string {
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

/** 从服务端错误响应体中提取可读信息（各协议/网关字段不一：error.message 或 msg） */
function extractServerError(text: string): string {
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>
    return (parsed.error as { message?: string } | undefined)?.message ?? (typeof parsed.msg === 'string' ? parsed.msg : '') ?? ''
  } catch {
    return ''
  }
}

/** 校验测试连接的响应体是否为该协议的正常回复（部分网关对错误也返回 HTTP 200，只看状态码会误报成功） */
function isProtocolSuccess(protocol: AiProtocol, body: Record<string, unknown>): boolean {
  if (protocol === 'anthropic') return body.type === 'message' || Array.isArray(body.content)
  if (protocol === 'gemini') return Array.isArray(body.candidates)
  return Array.isArray(body.choices)
}

/** 进行中的生成请求登记，用于取消 */
const activeControllers = new Map<string, AbortController>()

/**
 * 流式生成：素材为空直接回调 error；成功结束后回调 done。
 * 返回 requestId 供渲染进程关联流式事件与取消。
 */
export async function generateReport(
  db: DatabaseType,
  req: AiGenerateRequest,
  ai: AiSettings,
  promptSettings: PromptSettings,
  requestId: string,
  onEvent: StreamCallback
): Promise<void> {
  const { text, materialCount } = buildUserPrompt(db, req)
  if (materialCount === 0) {
    onEvent({ kind: 'error', message: '该时间段内没有日报素材，请先补写日报或调整时间段' })
    return
  }
  if (!cleanText(ai.baseUrl) || !cleanText(ai.apiKey) || !cleanText(ai.model)) {
    onEvent({ kind: 'error', message: 'AI 未配置：请在「设置 → AI 助手」填写 Base URL / API Key / 模型名' })
    return
  }

  const controller = new AbortController()
  activeControllers.set(requestId, controller)
  try {
    const { url, headers, body } = buildChatRequest(ai, buildSystemPrompt(req, promptSettings), text, true)
    const resp = await fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    if (!resp.ok || !resp.body) {
      const detail = await resp.text().catch(() => '')
      onEvent({ kind: 'error', message: `模型服务返回 ${resp.status}：${detail.slice(0, 200) || '无详细信息'}` })
      return
    }
    // 部分网关对错误也回 HTTP 200 + JSON 错误体（而非 SSE 流），此时提前报错，避免静默生成空内容
    const contentType = resp.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      const detail = await resp.text().catch(() => '')
      const serverError = extractServerError(detail)
      onEvent({ kind: 'error', message: serverError ? `生成失败：${serverError.slice(0, 200)}` : `服务未返回流式响应（${contentType || '未知类型'}）：${detail.slice(0, 200)}` })
      return
    }

    // 手写 SSE 解析：按行读取，仅处理 data: 前缀；结束条件 = [DONE] / 协议结束事件 / 流关闭
    const reader = resp.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let done = false
    while (!done) {
      const { value, done: finished } = await reader.read()
      if (finished) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('data:')) continue
        const payload = trimmed.slice(5).trim()
        if (payload === '[DONE]') { done = true; break }
        try {
          const json = JSON.parse(payload) as Record<string, unknown>
          // anthropic 有显式结束事件 message_stop；openai/gemini 靠 [DONE] 或流关闭
          if (ai.protocol === 'anthropic' && json.type === 'message_stop') { done = true; break }
          const delta = extractDelta(ai.protocol, json)
          if (delta) onEvent({ kind: 'chunk', text: delta })
        } catch {
          // 忽略无法解析的心跳/注释行
        }
      }
    }
    onEvent({ kind: 'done' })
  } catch (err) {
    if ((err as Error).name === 'AbortError') onEvent({ kind: 'error', message: '已取消生成' })
    else onEvent({ kind: 'error', message: `请求失败：${(err as Error).message}` })
  } finally {
    activeControllers.delete(requestId)
  }
}

/** 取消一次进行中的生成 */
export function cancelGenerate(requestId: string): void {
  activeControllers.get(requestId)?.abort()
}

/** 测试连接：发送一条最小消息验证配置可用（15 秒超时，避免网络不通时无限等待） */
export async function testConnection(ai: AiSettings): Promise<{ ok: boolean; message: string }> {
  if (!cleanText(ai.baseUrl) || !cleanText(ai.apiKey) || !cleanText(ai.model)) {
    return { ok: false, message: '请先完整填写 Base URL / API Key / 模型名' }
  }
  try {
    const { url, headers, body } = buildChatRequest(ai, 'ping', 'ping', false)
    const resp = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000) })
    const text = await resp.text().catch(() => '')
    // HTTP 层通过 + 响应体符合协议特征 才算成功（部分网关对错误也返回 200）
    let parsed: Record<string, unknown> = {}
    try { parsed = JSON.parse(text) as Record<string, unknown> } catch { /* 非 JSON 响应按失败处理 */ }
    if (resp.ok && isProtocolSuccess(ai.protocol, parsed)) {
      return { ok: true, message: `连接成功，模型 ${ai.model.trim()} 可用` }
    }
    const serverError = extractServerError(text)
    return { ok: false, message: serverError ? `连接失败：${serverError.slice(0, 150)}` : `服务返回 ${resp.status}：${text.slice(0, 150)}` }
  } catch (err) {
    if ((err as Error).name === 'TimeoutError') return { ok: false, message: '连接超时（15 秒）：服务地址不通或需要代理' }
    return { ok: false, message: `连接失败：${(err as Error).message}` }
  }
}
