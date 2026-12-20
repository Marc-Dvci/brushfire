import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openuiLibrary } from '@openuidev/react-ui/genui-lib'
import { describe, expect, it } from 'vitest'
import { findKey, ModelError, stream, stripFence } from '../src/model/gateway.js'
import { PAINT_RULES, systemPrompt } from '../src/model/prompt.js'
import { answerTo, listRecordings, loadRecording, play, type Recording } from '../src/model/recorded.js'

function sse(parts: string[], status = 200): typeof fetch {
  return (async () => {
    const encoder = new TextEncoder()
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const p of parts) controller.enqueue(encoder.encode(p))
        controller.close()
      },
    })
    return new Response(status === 200 ? body : 'nope', { status })
  }) as typeof fetch
}

const config = { baseUrl: 'https://gateway.test/v1/', model: 'm', key: 'k' }

async function all(source: AsyncIterable<string>): Promise<string> {
  let text = ''
  for await (const t of source) text += t
  return text
}

describe('the model, streamed', () => {
  it('yields the text of each event, across chunk boundaries, and stops at [DONE]', async () => {
    const event = (text: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n`
    const whole =
      event('root = ') + ': keep-alive\n' + event('Stack([])') + 'data: {broken\n' + event('\n') + 'data: [DONE]\n' + event('late')
    const parts = [whole.slice(0, 17), whole.slice(17, 60), whole.slice(60)]
    expect(await all(stream(config, [{ role: 'user', content: 'Q' }], undefined, sse(parts)))).toBe('root = Stack([])\n')
  })

  it('sends the key, the model and the messages', async () => {
    let seen: { url: string; init: RequestInit } | null = null
    const fetcher = (async (url: string, init: RequestInit) => {
      seen = { url, init }
      return sse([])('')
    }) as unknown as typeof fetch
    await all(stream(config, [{ role: 'user', content: 'Q' }], undefined, fetcher))
    expect(seen!.url).toBe('https://gateway.test/v1/chat/completions')
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe('Bearer k')
    expect(JSON.parse(String(seen!.init.body))).toMatchObject({ model: 'm', stream: true, messages: [{ role: 'user', content: 'Q' }] })
  })

  it('names a refused key, and quotes other errors', async () => {
    await expect(all(stream(config, [], undefined, sse([], 401)))).rejects.toThrow(/refused the key/)
    await expect(all(stream(config, [], undefined, sse([], 503)))).rejects.toThrow(ModelError)
  })

  it('takes a program out of a code fence', () => {
    expect(stripFence('```openui\nroot = A()\n```\n')).toBe('root = A()')
    expect(stripFence('```\nroot = A()')).toBe('root = A()')
    expect(stripFence('root = A()')).toBe('root = A()')
  })
})

describe('the key', () => {
  it('comes from THESYS_API_KEY, else from the file the OpenUI CLI saves, else nowhere', () => {
    const home = mkdtempSync(join(tmpdir(), 'brushfire-home-'))
    expect(findKey({ THESYS_API_KEY: ' sk-1 ' }, home)).toBe('sk-1')
    expect(findKey({}, home)).toBeNull()
    mkdirSync(join(home, '.thesys'))
    writeFileSync(join(home, '.thesys', 'config.json'), JSON.stringify({ api_key: 'sk-2' }))
    expect(findKey({ THESYS_API_KEY: '  ' }, home)).toBe('sk-2')
    writeFileSync(join(home, '.thesys', 'config.json'), '{"api_key": 3}')
    expect(findKey({}, home)).toBeNull()
  })
})

describe('recorded answers', () => {
  it('are listed and loaded from a folder', () => {
    expect(listRecordings()).toContain('turkey')
    const turkey = loadRecording('turkey')
    expect(turkey.model).toMatch(/gemini/)
    expect(turkey.chunks.length).toBeGreaterThan(10)
  })

  it('play back at their own pace from the first chunk, faster on request, or at once', async () => {
    const recording: Recording = {
      question: 'Q',
      model: 'm',
      recorded: '2026-12-19',
      chunks: [
        ['a', 100],
        ['b', 300],
        ['c', 300],
      ],
    }
    const waits: number[] = []
    const sleep = async (ms: number) => void waits.push(ms)
    expect(await all(play(recording, 1, sleep))).toBe('abc')
    expect(waits).toEqual([200])
    waits.length = 0
    await all(play(recording, 2, sleep))
    expect(waits).toEqual([100])
    waits.length = 0
    await all(play(recording, 0, sleep))
    expect(waits).toEqual([])
  })

  it('hold real answers that the runtime evaluates without errors', async () => {
    const { Answer } = await import('../src/runtime.js')
    for (const name of listRecordings()) {
      const answer = new Answer()
      const root = answer.update(
        loadRecording(name)
          .chunks.map((c) => c[0])
          .join(''),
        true,
      )
      expect(root, name).not.toBeNull()
      expect(answer.parse()?.meta.errors ?? [], name).toEqual([])
    }
  })
})

describe('the system prompt', () => {
  it("is OpenUI's own prompt for the default library, with the lines about Paint", () => {
    const prompt = systemPrompt(['One more rule.'], [{ name: 'oven', description: 'Reads the oven', inputSchema: {}, outputSchema: {} }])
    for (const rule of PAINT_RULES) expect(prompt).toContain(rule)
    expect(prompt).toContain('One more rule.')
    expect(prompt).toContain('oven')
    for (const name of ['Slider', 'BarChart', 'Tabs']) expect(prompt).toContain(name)
    expect(Object.keys((openuiLibrary as unknown as { components: object }).components).length).toBeGreaterThan(80)
  })
})

describe('answers to painted buttons, recorded', () => {
  const reply = (text: string): Recording => ({ question: text, model: 'm', recorded: '2026-12-20', chunks: [[text, 0]] })
  const recording: Recording = {
    ...reply('plan'),
    followUps: { 'Give me the full recipe for the beef for 12 guests.': reply('recipe for 12') },
  }
  it('play the reply recorded for the message, or for the closest message, and nothing for an unrelated one', () => {
    expect(answerTo(recording, 'Give me the full recipe for the beef for 12 guests.')?.question).toBe('recipe for 12')
    expect(answerTo(recording, 'Give me the full recipe for the beef for 10 guests.')?.question).toBe('recipe for 12')
    expect(answerTo(recording, '???')).toBeUndefined()
    expect(answerTo(reply('plan'), 'anything')).toBeUndefined()
  })
  it('come with the live Christmas example', () => {
    const christmas = loadRecording('christmas')
    expect(Object.keys(christmas.followUps ?? {})).toHaveLength(1)
    expect(answerTo(christmas, 'Give me the full recipe for the Herb-Crusted Beef Tenderloin for 8 guests.')).toBeDefined()
  })
})
