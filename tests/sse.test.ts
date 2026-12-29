/** SSE 流解析单测：三协议增量提取、跨分块拼接、结束条件、脏行容错 */
import { describe, expect, it } from 'vitest'
import { consumeSse } from '../src/main/services/sse'
import type { AiProtocol } from '../src/shared/types'

/** 把若干文本块拼成一条 ReadableStream（模拟网络分块） */
function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c))
      controller.close()
    }
  })
}

/** 收集一次消费的全部增量文本 */
async function collect(chunks: string[], protocol: AiProtocol): Promise<string> {
  let got = ''
  await consumeSse(streamOf(...chunks), protocol, (t) => (got += t))
  return got
}

describe('consumeSse SSE 流解析', () => {
  it('openai：正常事件流提取 delta 文本', async () => {
    const out = await collect(
      ['data: {"choices":[{"delta":{"content":"你"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"好"}}]}\n\n'],
      'openai'
    )
    expect(out).toBe('你好')
  })

  it('事件被网络分块拦腰截断也能正确拼接', async () => {
    const out = await collect(
      ['data: {"choices":[{"delta":{"con', 'tent":"拼接"}}]}\n', '\ndata: {"choices":[{"delta":{"content":"OK"}}]}\n\n'],
      'openai'
    )
    expect(out).toBe('拼接OK')
  })

  it('[DONE] 结束：其后的数据不再投递', async () => {
    const out = await collect(
      [
        'data: {"choices":[{"delta":{"content":"A"}}]}\n\n',
        'data: [DONE]\n\n',
        'data: {"choices":[{"delta":{"content":"B"}}]}\n\n'
      ],
      'openai'
    )
    expect(out).toBe('A')
  })

  it('非 data: 行与无法解析的 JSON 行被忽略', async () => {
    const out = await collect(
      [': keep-alive\n\n', 'event: ping\ndata: not-json\n\n', 'data: {"choices":[{"delta":{"content":"X"}}]}\n\n'],
      'openai'
    )
    expect(out).toBe('X')
  })

  it('anthropic：content_block_delta 提取文本，message_stop 终止', async () => {
    const out = await collect(
      [
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"早"}}\n\n',
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"安"}}\n\n',
        'data: {"type":"message_stop"}\n\n'
      ],
      'anthropic'
    )
    expect(out).toBe('早安')
  })

  it('gemini：candidates parts 多段拼接', async () => {
    const out = await collect(
      ['data: {"candidates":[{"content":{"parts":[{"text":"段一"},{"text":"段二"}]}}]}\n\n'],
      'gemini'
    )
    expect(out).toBe('段一段二')
  })

  it('流中途关闭（无 [DONE]）按已收内容结束', async () => {
    const out = await collect(['data: {"choices":[{"delta":{"content":"半"}}]}\n'], 'openai')
    expect(out).toBe('半')
  })

  it('openai：finish_reason=length 检出截断', async () => {
    const r = await consumeSse(
      streamOf('data: {"choices":[{"delta":{"content":"A"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n'),
      'openai',
      () => undefined
    )
    expect(r.truncated).toBe(true)
  })

  it('openai：finish_reason=stop 不算截断', async () => {
    const r = await consumeSse(
      streamOf('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'),
      'openai',
      () => undefined
    )
    expect(r.truncated).toBe(false)
  })

  it('anthropic：message_delta stop_reason=max_tokens 检出截断', async () => {
    const r = await consumeSse(
      streamOf(
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
        'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"}}\n\n'
      ),
      'anthropic',
      () => undefined
    )
    expect(r.truncated).toBe(true)
  })

  it('gemini：finishReason=MAX_TOKENS 检出截断', async () => {
    const r = await consumeSse(
      streamOf('data: {"candidates":[{"content":{"parts":[{"text":"X"}]},"finishReason":"MAX_TOKENS"}]}\n\n'),
      'gemini',
      () => undefined
    )
    expect(r.truncated).toBe(true)
  })

  it('onData：每收到一行（含注释心跳与空行）都回调，供看门狗喂狗', async () => {
    let lines = 0
    await consumeSse(
      streamOf(': keep-alive\n\ndata: {"choices":[{"delta":{"content":"A"}}]}\n\n'),
      'openai',
      () => undefined,
      () => lines++
    )
    // ': keep-alive' + 空行 + 'data: {...}' + 空行 = 4 行（末尾半行不产出）
    expect(lines).toBe(4)
  })

  it('openai：HTTP 200 流内的 error 字段会返回失败而不是正常结束', async () => {
    let got = ''
    const r = await consumeSse(
      streamOf(
        'data: {"choices":[{"delta":{"content":"半"}}]}\n\n',
        'data: {"error":{"message":"Invalid API key"}}\n\n',
        'data: {"choices":[{"delta":{"content":"不应继续"}}]}\n\n'
      ),
      'openai',
      (t) => (got += t)
    )
    expect(got).toBe('半')
    expect(r.error).toBe('Invalid API key')
    expect(r.truncated).toBe(false)
  })

  it('anthropic：error 事件会转成可读错误', async () => {
    const r = await consumeSse(
      streamOf('event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n'),
      'anthropic',
      () => undefined
    )
    expect(r.error).toContain('Overloaded')
  })

  it('gemini：error 对象会转成可读错误', async () => {
    const r = await consumeSse(
      streamOf('data: {"error":{"code":429,"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}\n\n'),
      'gemini',
      () => undefined
    )
    expect(r.error).toContain('Quota exceeded')
  })
})
