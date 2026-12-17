/**
 * AI 生成服务：调用 OpenAI 兼容 /chat/completions（stream=true），
 * 手写 SSE 解析，增量文本经回调推送（由 IPC 层转发到渲染进程）。
 */
import { listDailyMaterial } from '../db/report'
import type { DatabaseType } from '../db/types'
import type { AiGenerateRequest, AiSettings, PromptSettings, Report } from '@shared/types'

/** 流式回调：kind=chunk 携带增量文本；done/error 结束 */
export type StreamCallback = (event: { kind: 'chunk' | 'done' | 'error'; text?: string; message?: string }) => void

/** 报表类型中文名（拼入系统提示用） */
const TYPE_LABEL: Record<Report['type'], string> = {
  daily: '日报',
  weekly: '周报',
  monthly: '月度总结',
  quarterly: '季度总结',
  halfYearly: '半年总结',
  yearly: '年度总结'
}

/** 构建系统提示：汇报助手角色 + 输出结构 + 用户默认 prompt + 领导要求约束 */
function buildSystemPrompt(req: AiGenerateRequest, promptSettings: PromptSettings): string {
  const lines = [
    `你是一名专业的职场汇报助手，任务是基于用户提供的真实日报素材，撰写一份${TYPE_LABEL[req.type]}。`,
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

/** 构建用户消息：时间段 + 每篇日报素材（含工时与加班信息） */
function buildUserPrompt(db: DatabaseType, req: AiGenerateRequest): { text: string; materialCount: number } {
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
  if (!ai.baseUrl || !ai.apiKey || !ai.model) {
    onEvent({ kind: 'error', message: 'AI 未配置：请在「设置 → AI 助手」填写 Base URL / API Key / 模型名' })
    return
  }

  const controller = new AbortController()
  activeControllers.set(requestId, controller)
  try {
    const resp = await fetch(`${ai.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.apiKey}` },
      body: JSON.stringify({
        model: ai.model,
        stream: true,
        messages: [
          { role: 'system', content: buildSystemPrompt(req, promptSettings) },
          { role: 'user', content: text }
        ]
      }),
      signal: controller.signal
    })
    if (!resp.ok || !resp.body) {
      const detail = await resp.text().catch(() => '')
      onEvent({ kind: 'error', message: `模型服务返回 ${resp.status}：${detail.slice(0, 200) || '无详细信息'}` })
      return
    }

    // 手写 SSE 解析：按行读取，仅处理 data: 前缀，[DONE] 结束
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
          const json = JSON.parse(payload)
          const delta: string | undefined = json.choices?.[0]?.delta?.content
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

/** 测试连接：发送一条最小消息验证配置 */
export async function testConnection(ai: AiSettings): Promise<{ ok: boolean; message: string }> {
  if (!ai.baseUrl || !ai.apiKey || !ai.model) return { ok: false, message: '请先完整填写 Base URL / API Key / 模型名' }
  try {
    const resp = await fetch(`${ai.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ai.apiKey}` },
      body: JSON.stringify({ model: ai.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1 })
    })
    if (resp.ok) return { ok: true, message: `连接成功，模型 ${ai.model} 可用` }
    const detail = await resp.text().catch(() => '')
    return { ok: false, message: `服务返回 ${resp.status}：${detail.slice(0, 200)}` }
  } catch (err) {
    return { ok: false, message: `连接失败：${(err as Error).message}` }
  }
}
