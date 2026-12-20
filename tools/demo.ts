// Paints a recorded answer in Paint, then clicks through its demo script with the real mouse, as a person would:
// each click waits until Paint has repainted what the last one changed. Used for the film and the README pictures.
// Usage: npx tsx tools/demo.ts turkey [--speed 1] [--pace 1] [--hold 2.5] [--snapshot out.png] [--events out.jsonl]
//        [--shots dir]   a snapshot of Paint's canvas once the answer is painted and after every step
//        npx tsx tools/demo.ts live --ask "<question>" [--model id] [--steps '[["follow"]]'] [--record name]
//        asks the model on the OpenUI Gateway live; ["follow"] clicks the first painted button that asks the model
//        again, and --record keeps both answers as examples/<name>.json, to paint later with no key.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { PaintHand } from '../src/driver.js'
import { DEFAULT_MODEL, findKey, GATEWAY, stream, type ChatMessage } from '../src/model/gateway.js'
import { answerTo, EXAMPLES, loadRecording, play, type Recording } from '../src/model/recorded.js'
import { systemPrompt } from '../src/model/prompt.js'
import { Session } from '../src/session.js'

/**
 * One step: a click on a painted control (its kind, its label or /pattern/, and where across it, 0 to 1), or
 * ["type", label, text]: a click on a text field, then the text typed in Paint's text box and Enter.
 */
type Step = [kind: string, label?: string, across?: number | string]

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    speed: { type: 'string' },
    pace: { type: 'string' },
    hold: { type: 'string' },
    snapshot: { type: 'string' },
    events: { type: 'string' },
    shots: { type: 'string' },
    ask: { type: 'string' },
    model: { type: 'string' },
    steps: { type: 'string' },
    record: { type: 'string' },
  },
})
const name = positionals[0] ?? 'turkey'
const live = values.ask !== undefined
const today = new Date().toISOString().slice(0, 10)
const recording: Recording = live
  ? { question: values.ask!, model: values.model ?? DEFAULT_MODEL, recorded: today, chunks: [] }
  : loadRecording(name)
const steps = JSON.parse(values.steps ?? (live ? '[["follow"]]' : readFileSync(join(EXAMPLES, `${name}.demo.json`), 'utf8'))) as Step[]
const key = live ? findKey() : null
if (live && !key) throw new Error('No key for the OpenUI Gateway')
/** The live turns as they streamed: the first answer, then one per follow-up message. */
const turns: { message: string; recording: Recording }[] = []
async function* asked(messages: ChatMessage[]): AsyncGenerator<string> {
  const message = messages[messages.length - 1]?.content ?? ''
  const turn: Recording = { question: message, model: recording.model, recorded: today, chunks: [] }
  turns.push({ message, recording: turn })
  const started = Date.now()
  for await (const text of stream({ baseUrl: GATEWAY, model: recording.model, key: key! }, messages)) {
    turn.chunks.push([text, Date.now() - started])
    yield text
  }
}
const hold = Number(values.hold ?? 2.5) * 1000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const hand = new PaintHand()
const session = new Session({
  hand,
  source: live
    ? (messages) => asked(messages)
    : (messages) =>
        play(
          messages.length > 2 ? (answerTo(recording, messages[messages.length - 1]?.content ?? '') ?? recording) : recording,
          values.speed === undefined ? 1 : Number(values.speed),
        ),
  system: systemPrompt(),
  log: (line) => console.log(new Date().toISOString().slice(11, 19), line),
  ...(values.events ? { events: (e) => appendFileSync(resolve(values.events!), JSON.stringify(e) + '\n') } : {}),
})
try {
  await session.open(values.pace ? { pace: Number(values.pace) } : {})
  await session.ask(recording.question)
  const note = (record: object) =>
    values.events && appendFileSync(resolve(values.events), JSON.stringify({ ...record, at: Date.now() }) + '\n')
  const shot = async (n: number) => {
    if (!values.shots) return
    mkdirSync(resolve(values.shots), { recursive: true })
    await hand.snapshot(resolve(values.shots, `${name}-${n}.png`))
  }
  // Where everything is, for rings in the film: the canvas on the screen and each part on the canvas.
  note({
    kind: 'layout',
    detail: 'canvas',
    canvas: await hand.where(),
    parts: session.layout(session.answer!.tree(), session.answer!).pages[session.page]?.parts.map((p) => ({ key: p.key, box: p.box })),
  })
  await shot(0)
  await hand.listen()
  let n = 0
  for (const [kind, label = '', across = 0.5] of steps) {
    await sleep(hold)
    const typing = kind === 'type'
    const match = label.startsWith('/') ? new RegExp(label.slice(1, -1)) : null
    const hit =
      kind === 'follow'
        ? session.hits.find((h) => h.sends && (!match || match.test(h.label)))
        : session.hits.find((h) => h.kind === (typing ? 'input' : kind) && (match ? match.test(h.label) : h.label === label))
    if (!hit && live) {
      console.log(`No ${kind} "${label}" in this answer: step skipped`)
      continue
    }
    if (!hit) throw new Error(`No ${kind} "${label}" on the canvas: ${session.hits.map((h) => `${h.kind}:${h.label}`).join(', ')}`)
    const before = session.clicks
    const typed = session.typings
    await hand.userClick(hit.x + hit.w * (typing ? 0.3 : Number(across)), hit.y + hit.h / 2)
    while (session.clicks === before || !session.idle) await sleep(50)
    if (typing) {
      await sleep(600)
      for (const ch of String(across)) {
        await hand.userType(ch)
        await sleep(90)
      }
      await hand.userType('\n')
      while (session.typings === typed || !session.idle) await sleep(50)
    }
    await shot(++n)
    await hand.listen()
  }
  await sleep(hold)
  if (values.snapshot) await hand.snapshot(resolve(values.snapshot))
  if (live && values.record && turns.length) {
    const [first, ...more] = turns
    const kept: Recording = { ...first!.recording, followUps: Object.fromEntries(more.map((t) => [t.message, t.recording])) }
    writeFileSync(join(EXAMPLES, `${values.record}.json`), JSON.stringify(kept, null, 1))
    console.log(`Kept the live answers as examples/${values.record}.json`)
  }
} finally {
  await hand.close()
}
