/** AI 批量补录主进程服务单测：用 mock Electron net.fetch 覆盖流式收集、协议请求、取消与失败提示 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { net } from 'electron'
import { migrate, saveReport } from '../src/main/db/report'
import { cancelGenerate, generateReport, parseDailyBatchReports } from '../src/main/services/ai'
import { EMPTY_CALENDAR } from '../src/shared/holiday'
import type { AiSettings } from '../src/shared/types'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

const fetchMock = vi.mocked(net.fetch)
const AI: AiSettings = { protocol: 'openai', baseUrl: 'http://localhost:11434/v1', apiKey: 'secret-key', model: 'mock-model' }
const TODAY = '2026-12-24'

/** 把若干增量文本编码为 OpenAI 兼容 SSE 响应流（故意切成小段，覆盖跨网络分块拼接） */
function sseResponse(text: string, opts: { finish?: string; chunkSize?: number } = {}): Response {
  const frames: string[] = []
  const size = opts.chunkSize ?? 7
  for (let i = 0; i < text.length; i += size) {
    frames.push(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + size) } }] })}\n\n`)
  }
  if (opts.finish) {
    frames.push(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: opts.finish }] })}\n\n`)
  }
  frames.push('data: [DONE]\n\n')
  const raw = frames.join('')
  const bytes = new TextEncoder().encode(raw)
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // 任意字节边界切分，验证 UTF-8 中文与 SSE 行缓冲都能正确恢复
      for (let i = 0; i < bytes.length; i += 13) controller.enqueue(bytes.slice(i, i + 13))
      controller.close()
    }
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

beforeEach(() => {
  fetchMock.mockReset()
})

describe('parseDailyBatchReports AI 批量识别服务', () => {
  it('发送带结构与原文隔离的系统提示，流式收集 JSON 后返回本地日历补全的草稿', async () => {
    const modelText = JSON.stringify({
      reports: [
        { date: '2026-12-22', workHours: 8, title: '需求评审与订单接口联调', content: '## 今日完成\n- 参加需求评审，整理会议纪要\n- 完成订单列表接口联调' },
        { date: '2026-12-23', workHours: 8, title: '修复登录页超时问题', content: '## 今日完成\n- 修复登录页偶发超时问题' }
      ],
      warnings: ['未注明工时的日期已按默认值处理']
    })
    fetchMock.mockResolvedValueOnce(sseResponse(modelText))
    const res = await parseDailyBatchReports('2026-12-22\n1. 参加需求评审，整理会议纪要', AI, EMPTY_CALENDAR, 'req-parse-0001', TODAY)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.value.warnings).toEqual(['未注明工时的日期已按默认值处理'])
    expect(res.value.drafts).toHaveLength(2)
    expect(res.value.drafts[0]).toMatchObject({ date: '2026-12-22', workHours: 8, dayType: 'workday', overtimeHours: 0, workHoursInferred: false })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('http://localhost:11434/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer secret-key')
    const body = JSON.parse(String(init.body)) as { stream: boolean; model: string; messages: Array<{ role: string; content: string }> }
    expect(body.stream).toBe(true)
    expect(body.model).toBe('mock-model')
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[0].content).toContain('"reports"')
    expect(body.messages[0].content).toContain('不得虚构')
    expect(body.messages[0].content).toContain('不要猜测为工时')
    expect(body.messages[1].content).toContain('2026-12-24')
    expect(body.messages[1].content).toContain('参加需求评审，整理会议纪要')
  })

  it('模型未按 JSON 返回时给出可读错误，不抛出到 IPC 层', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse('抱歉，我无法处理这个请求。'))
    const res = await parseDailyBatchReports('随便一段文字', AI, EMPTY_CALENDAR, 'req-parse-0002', TODAY)
    expect(res).toEqual({
      ok: false,
      canceled: false,
      error: '模型返回的内容不是有效的 JSON，请重试；若反复失败，可减少一次粘贴的天数或更换模型'
    })
  })

  it('模型输出被长度上限截断时提示分批，而不是把半截 JSON 当失败解析', async () => {
    fetchMock.mockResolvedValueOnce(sseResponse('{"reports":[{"date":"2026-12-22"', { finish: 'length' }))
    const res = await parseDailyBatchReports('一段较长原文', AI, EMPTY_CALENDAR, 'req-parse-0003', TODAY)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toContain('长度上限被截断')
      expect(res.error).toContain('分成两批')
      expect(res.canceled).toBe(false)
    }
  })

  it('AI 未配置时不发起网络请求并返回配置引导', async () => {
    const res = await parseDailyBatchReports('文字', { ...AI, apiKey: '' }, EMPTY_CALENDAR, 'req-parse-0004', TODAY)
    expect(res.ok).toBe(false)
    if (!res.ok) expect(res.error).toContain('AI 未配置')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('可被 cancelGenerate 中止在途识别（渲染层停止识别 / 关闭弹窗）', async () => {
    let fetchStarted = false
    fetchMock.mockImplementationOnce((_url, init) => {
      fetchStarted = true
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
      })
    })
    const pending = parseDailyBatchReports('很长很慢的原文', AI, EMPTY_CALENDAR, 'req-parse-cancel', TODAY)
    await new Promise((r) => setTimeout(r, 0))
    expect(fetchStarted).toBe(true)
    cancelGenerate('req-parse-cancel')
    await expect(pending).resolves.toEqual({ ok: false, canceled: true, error: '已取消识别' })
  })
})

describe('generateReport 抽取公共流式逻辑后的回归', () => {
  it('原有流式生成仍按增量回传并在结束时 done', async () => {
    const db = new Database(':memory:')
    migrate(db)
    saveReport(db, {
      type: 'daily',
      title: '联调',
      content: '## 今日完成\n- 完成订单联调',
      periodStart: '2026-12-22',
      periodEnd: '2026-12-22',
      dayType: 'workday',
      workHours: 8,
      overtimeHours: 0
    })
    fetchMock.mockResolvedValueOnce(sseResponse('## 本周完成\n- 订单联调', { finish: 'stop' }))
    const events: Array<{ kind: string; text?: string; notice?: string }> = []
    await generateReport(
      db,
      { type: 'weekly', fromDate: '2026-12-22', toDate: '2026-12-22', requirement: '简洁' },
      AI,
      { extra: '' },
      'req-generate-0001',
      (e) => events.push(e)
    )
    expect(events.filter((e) => e.kind === 'chunk').map((e) => e.text).join('')).toBe('## 本周完成\n- 订单联调')
    expect(events.at(-1)).toEqual({ kind: 'done', notice: undefined })
    db.close()
  })
})
