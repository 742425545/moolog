/**
 * AI 生成服务：多协议流式生成（openai 兼容 / anthropic / gemini），
 * 素材预算（ai-material.ts）与 SSE 解析（sse.ts）各自独立为纯模块，本文件只做请求构造与流式消费。
 * 出网请求走 Electron net.fetch（Chromium 网络栈：跟随系统代理与系统证书），
 * 建连与流式阶段各有看门狗超时，连接挂起 / 流停摆不会永远「生成中」。
 */
import { net } from 'electron'
import { listDailyMaterial } from '../db/report'
import type { DatabaseType } from '../db/types'
import { REPORT_TYPE_LABEL } from '@shared/labels'
import type { HolidayCalendar } from '@shared/holiday'
import { capMaterial } from './ai-material'
import { DailyBatchParseError, buildDailyBatchPrompt, completeDailyBatchDrafts, parseDailyBatchOutput } from './daily-batch'
import { consumeSse } from './sse'
import type {
  AiGenerateRequest,
  AiMaterialPreview,
  AiProtocol,
  AiSettings,
  DailyBatchParseResult,
  IpcResult,
  PromptSettings
} from '@shared/types'

/** 流式回调：kind=chunk 携带增量文本；done/error 结束（done 可携带 notice 提示） */
export type StreamCallback = (event: {
  kind: 'chunk' | 'done' | 'error'
  text?: string
  message?: string
  notice?: string
}) => void

/** 日报手动粘贴素材的截断上限（字符）：防止单次粘贴的 Git 全量日志撑爆上下文 */
const EXTRA_MATERIAL_CAP = 20_000
/** 生成请求的建连超时：从发请求到拿到响应头（毫秒） */
const CONNECT_TIMEOUT_MS = 30_000
/** 流式阶段的空闲超时：连续没有任何数据（含心跳）达到该时长即自动中止（毫秒） */
const STREAM_IDLE_TIMEOUT_MS = 120_000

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

/** 一次流式对话的结果：truncated 供上层提示截断；error/canceled 表示未成功 */
interface StreamOutcome {
  truncated: boolean
  error?: string
  canceled?: boolean
}

/**
 * 通用流式对话（三协议共用）：校验配置 → 建连/空闲看门狗 → 消费 SSE → 增量回调。
 * modeLabel 只影响提示文案（生成 / 识别）。
 */
async function streamChat(
  ai: AiSettings,
  system: string,
  user: string,
  requestId: string,
  onDelta: (delta: string) => void,
  modeLabel: string
): Promise<StreamOutcome> {
  if (!cleanText(ai.baseUrl) || !cleanText(ai.apiKey) || !cleanText(ai.model)) {
    return { truncated: false, error: 'AI 未配置：请在「设置 → AI 助手」填写 Base URL / API Key / 模型名' }
  }
  const secret = cleanText(ai.apiKey)
  const controller = new AbortController()
  activeControllers.set(requestId, controller)
  // 看门狗：超时中止时记下原因——abort 之后异常一律以 AbortError 面目抛出，需借此区分「超时」与「用户取消」
  let timeoutMessage = ''
  let watchdog: ReturnType<typeof setTimeout> | undefined
  const armWatchdog = (ms: number, message: string): void => {
    if (watchdog) clearTimeout(watchdog)
    watchdog = setTimeout(() => {
      timeoutMessage = message
      controller.abort()
    }, ms)
  }
  /** 流式阶段的空闲看门狗：进入流时上膛，之后每收到一行数据（含心跳注释）重新计时 */
  const armIdleWatchdog = (): void =>
    armWatchdog(STREAM_IDLE_TIMEOUT_MS, `${modeLabel}中断：连续 ${STREAM_IDLE_TIMEOUT_MS / 1000} 秒没有收到任何数据，已自动停止，可重试`)
  try {
    const { url, headers, body } = buildChatRequest(ai, system, user, true)
    armWatchdog(CONNECT_TIMEOUT_MS, '连接超时（30 秒）：服务地址不通或需要代理')
    const resp = await net.fetch(url, { method: 'POST', headers, body, signal: controller.signal })
    if (!resp.ok || !resp.body) {
      const detail = redact(await resp.text().catch(() => ''), secret)
      return { truncated: false, error: `模型服务返回 ${resp.status}：${detail.slice(0, 200) || '无详细信息'}` }
    }
    // 部分网关对错误也回 HTTP 200 + JSON 错误体（而非 SSE 流），此时提前报错，避免静默生成空内容
    const contentType = resp.headers.get('content-type') ?? ''
    if (!contentType.includes('text/event-stream')) {
      const detail = redact(await resp.text().catch(() => ''), secret)
      const serverError = extractServerError(detail)
      return {
        truncated: false,
        error: serverError
          ? `${modeLabel}失败：${serverError.slice(0, 200)}`
          : `服务未返回流式响应（${contentType || '未知类型'}）：${detail.slice(0, 200)}`
      }
    }
    armIdleWatchdog()
    const { truncated, error } = await consumeSse(resp.body, ai.protocol, onDelta, armIdleWatchdog)
    if (error) return { truncated, error: `${modeLabel}失败：${redact(error, secret)}` }
    return { truncated }
  } catch (err) {
    if (timeoutMessage) return { truncated: false, error: timeoutMessage }
    if (controller.signal.aborted) return { truncated: false, error: `已取消${modeLabel}`, canceled: true }
    return { truncated: false, error: `请求失败：${(err as Error).message}` }
  } finally {
    if (watchdog) clearTimeout(watchdog)
    activeControllers.delete(requestId)
  }
}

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
  const outcome = await streamChat(
    ai,
    buildSystemPrompt(req, promptSettings),
    text,
    requestId,
    (delta) => onEvent({ kind: 'chunk', text: delta }),
    '生成'
  )
  if (outcome.error) {
    onEvent({ kind: 'error', message: outcome.error })
    return
  }
  onEvent({
    kind: 'done',
    notice: outcome.truncated ? '输出已达模型长度上限被截断；如需完整内容，可分时间段生成或在补充要求里压缩篇幅' : undefined
  })
}

/**
 * AI 批量补录日报：把任意格式的多天原文流式识别为 JSON，严格校验清洗，
 * 再按用户当前日历本地推导日期类型/加班时长。识别失败/取消返回可读 IpcResult。
 */
export async function parseDailyBatchReports(
  text: string,
  ai: AiSettings,
  calendar: HolidayCalendar,
  requestId: string,
  today: string
): Promise<IpcResult<DailyBatchParseResult>> {
  const { system, user } = buildDailyBatchPrompt(text, today)
  const chunks: string[] = []
  const outcome = await streamChat(ai, system, user, requestId, (delta) => chunks.push(delta), '识别')
  if (outcome.error) return { ok: false, error: outcome.error, canceled: outcome.canceled === true }
  if (outcome.truncated) {
    return {
      ok: false,
      error: '模型输出达到长度上限被截断：请把原文分成两批（减少一次粘贴的天数）后再识别',
      canceled: false
    }
  }
  try {
    const parsed = parseDailyBatchOutput(chunks.join(''))
    return { ok: true, value: completeDailyBatchDrafts(parsed, calendar) }
  } catch (err) {
    const message = err instanceof DailyBatchParseError ? err.message : `识别结果解析失败：${(err as Error).message}`
    return { ok: false, error: message, canceled: false }
  }
}

/** 素材预算预览：真实会纳入 prompt 的日报篇数（避免弹窗显示「全部作为上下文」误导用户） */
export function previewMaterial(db: DatabaseType, fromDate: string, toDate: string): AiMaterialPreview {
  const material = listDailyMaterial(db, fromDate, toDate)
  const { kept, omittedCount, anyTruncated } = capMaterial(material)
  return { total: material.length, kept: kept.length, omitted: omittedCount, truncated: anyTruncated }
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
    const resp = await net.fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(15000) })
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
