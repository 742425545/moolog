/**
 * AI 生成服务：多协议流式生成（openai 兼容 / anthropic / gemini），
 * 请求构造与 SSE 解析分离（sse.ts 纯模块），增量文本经回调推送。
 */
import { listDailyMaterial } from '../db/report'
import type { DatabaseType } from '../db/types'
import { REPORT_TYPE_LABEL } from '@shared/labels'
import { consumeSse } from './sse'
import type { AiGenerateRequest, AiProtocol, AiSettings, PromptSettings } from '@shared/types'

/** 流式回调：kind=chunk 携带增量文本；done/error 结束（done 可携带 notice 提示） */
export type StreamCallback = (event: {
  kind: 'chunk' | 'done' | 'error'
  text?: string
  message?: string
  notice?: string
}) => void

/** 素材条目（listDailyMaterial 返回结构） */
interface DailyMaterial {
  date: string
  title: string
  content: string
  workHours: number
  overtimeHours: number
}

/** 单篇素材正文的截断上限（字符）：超长的日报只取开头，保证多篇素材都能进上下文 */
const PER_DAILY_CAP = 1200
/** 素材正文的总预算（字符）：半年报/年报素材可达几十万字，超预算时省略最早的若干天 */
const MATERIAL_BUDGET = 60_000
/** 日报手动粘贴素材的截断上限（字符）：防止单次粘贴的 Git 全量日志撑爆上下文 */
const EXTRA_MATERIAL_CAP = 20_000

/**
 * 素材预算控制：单篇超长截断（文末加省略标注）；总量超预算时从最早一天起整篇省略
 * （最新一篇无论如何保留，避免素材为空）。返回省略与截断信息供 prompt 说明。
 */
export function capMaterial(
  material: DailyMaterial[],
  budget = MATERIAL_BUDGET,
  perCap = PER_DAILY_CAP
): { kept: DailyMaterial[]; omittedCount: number; anyTruncated: boolean } {
  let anyTruncated = false
  const capped = material.map((m) => {
    if (m.content.length <= perCap) return m
    anyTruncated = true
    return { ...m, content: `${m.content.slice(0, perCap)}\n（……正文过长已截断）` }
  })
  // 从最新往回收，装不下的最早若干天整篇省略
  const keptDesc: DailyMaterial[] = []
  let used = 0
  for (let i = capped.length - 1; i >= 0; i--) {
    const m = capped[i]
    if (used + m.content.length > budget && keptDesc.length > 0) break
    used += m.content.length
    keptDesc.push(m)
  }
  const kept = keptDesc.reverse()
  return { kept, omittedCount: material.length - kept.length, anyTruncated }
}

/** 构建系统提示：汇报助手角色 + 输出结构 + 用户默认 prompt + 领导要求约束 */
function buildSystemPrompt(req: AiGenerateRequest, promptSettings: PromptSettings): string {
  // 专题总结（述职/专项复盘等）把名称/用途告诉模型，据此决定结构、语气与侧重
  const customTitle = req.type === 'custom' ? req.title?.trim() : ''
  const subject = customTitle || REPORT_TYPE_LABEL[req.type]
  const lines = [
    `你是一名专业的职场汇报助手，任务是基于用户提供的真实日报素材，撰写一份${subject}。`
  ]
  if (customTitle) lines.push(`本份总结的定位与用途：「${customTitle}」，请据此决定结构、语气与侧重点。`)
  lines.push(
    '要求：',
    '- 只使用素材中的事实，不得虚构工作内容或数据；',
    '- 语言简洁务实，多用动词开头，量化成果优先；',
    '- 使用 Markdown 输出：一级分节用 ##，子项用列表；',
    '- 素材中的加班信息可作为附注，但不要夸大。'
  )
  if (promptSettings.extra?.trim()) lines.push(`用户默认要求：${promptSettings.extra.trim()}`)
  if (req.requirement?.trim()) lines.push(`本次特别要求（优先级更高）：${req.requirement.trim()}`)
  return lines.join('\n')
}

/** 构建用户消息：时间段 + 每篇日报素材（含工时与加班信息）；日报走手动粘贴素材（extraMaterial） */
function buildUserPrompt(db: DatabaseType, req: AiGenerateRequest): { text: string; materialCount: number } {
  // 日报 AI 帮写：用户手动粘贴的今日素材直接作为上下文，不查库内日报（超长截断防撑爆上下文）
  if (req.extraMaterial?.trim()) {
    const extra = req.extraMaterial.trim()
    const clipped =
      extra.length > EXTRA_MATERIAL_CAP ? `${extra.slice(0, EXTRA_MATERIAL_CAP)}\n（……素材过长已截断）` : extra
    return { text: `日期：${req.fromDate}\n用户提供的今日素材：\n\n${clipped}`, materialCount: 1 }
  }
  const material = listDailyMaterial(db, req.fromDate, req.toDate)
  // 半年报/年报素材量大，先做预算控制再拼 prompt
  const { kept, omittedCount, anyTruncated } = capMaterial(material)
  const notes: string[] = []
  if (omittedCount > 0) notes.push(`注意：因篇幅限制，最早的 ${omittedCount} 天素材未纳入；如需完整覆盖请分时间段生成。`)
  if (anyTruncated) notes.push('注意：个别较长的日报正文做了截断。')
  const body = kept
    .map((m) => {
      const meta: string[] = []
      if (m.workHours > 0) meta.push(`当日工作 ${m.workHours} 小时`)
      if (m.overtimeHours > 0) meta.push(`加班 ${m.overtimeHours} 小时`)
      const metaLine = meta.length ? `（${meta.join('，')}）` : ''
      return `【${m.date}】${m.title}${metaLine}\n${m.content}`
    })
    .join('\n\n')
  const text = `时间段：${req.fromDate} 至 ${req.toDate}\n共 ${material.length} 篇日报素材：\n\n${body}${notes.length ? `\n\n${notes.join('\n')}` : ''}`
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

/** 错误详情脱敏：个别网关会在错误体里原样回显密钥，展示给用户前先抹掉 */
function redact(text: string, secret: string): string {
  return secret ? text.replaceAll(secret, '***') : text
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
  const secret = cleanText(ai.apiKey)

  const controller = new AbortController()
  activeControllers.set(requestId, controller)
  try {
    const { url, headers, body } = buildChatRequest(ai, buildSystemPrompt(req, promptSettings), text, true)
    const resp = await fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    if (!resp.ok || !resp.body) {
      const detail = redact(await resp.text().catch(() => ''), secret)
      onEvent({ kind: 'error', message: `模型服务返回 ${resp.status}：${detail.slice(0, 200) || '无详细信息'}` })
      return
    }
    // 部分网关对错误也回 HTTP 200 + JSON 错误体（而非 SSE 流），此时提前报错，避免静默生成空内容
    const contentType = resp.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      const detail = redact(await resp.text().catch(() => ''), secret)
      const serverError = extractServerError(detail)
      onEvent({ kind: 'error', message: serverError ? `生成失败：${serverError.slice(0, 200)}` : `服务未返回流式响应（${contentType || '未知类型'}）：${detail.slice(0, 200)}` })
      return
    }

    const { truncated } = await consumeSse(resp.body, ai.protocol, (delta) => onEvent({ kind: 'chunk', text: delta }))
    onEvent({
      kind: 'done',
      notice: truncated ? '输出已达模型长度上限被截断；如需完整内容，可分时间段生成或在补充要求里压缩篇幅' : undefined
    })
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
    const secret = cleanText(ai.apiKey)
    const { url, headers, body } = buildChatRequest(ai, 'ping', 'ping', false)
    const resp = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000) })
    const text = redact(await resp.text().catch(() => ''), secret)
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
