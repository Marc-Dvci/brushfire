import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PaintHand, type Hand } from './driver.js'
import { MemoryHand } from './hands.js'
import { DEFAULT_MODEL, findKey, GATEWAY, stream } from './model/gateway.js'
import { systemPrompt } from './model/prompt.js'
import { answerTo, listRecordings, loadRecording, play } from './model/recorded.js'
import { Session, type Source } from './session.js'

const HELP = `Brushfire: OpenUI answers painted live in Microsoft Paint, with working buttons.

  brushfire "How long do I roast a 6 kg turkey?"    ask the model; Paint opens and paints the answer
  brushfire --example turkey                         paint a recorded answer (no key needed)
  brushfire --list                                   the examples: recorded answers and the gallery
  brushfire --preview out.png --example turkey       no Paint: write the picture Paint would paint

Options:
  --model <id>        model on the OpenUI Gateway (default ${DEFAULT_MODEL})
  --pace <n>          slow the pen down for watching (1 = as fast as Paint follows)
  --speed <n>         pace of a recorded answer (default 1, as it arrived; 0 = at once)
  --size <WxH>        canvas size in pixels (default: what fits Paint's window at 100 %)
  --snapshot <png>    save Paint's canvas after painting
  --strict            stop the pen when the mouse moves too (default: on clicks and keys only)
  --once              paint the answer and exit, without waiting for clicks

The key: THESYS_API_KEY, or the one \`npx @openuidev/cli generate-api-key\` saved.`

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      example: { type: 'string' },
      list: { type: 'boolean' },
      preview: { type: 'string' },
      model: { type: 'string' },
      pace: { type: 'string' },
      speed: { type: 'string' },
      size: { type: 'string' },
      snapshot: { type: 'string' },
      strict: { type: 'boolean' },
      once: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || (!values.list && !values.example && positionals.length === 0)) {
    console.log(HELP)
    return 0
  }
  if (values.list) {
    for (const name of listRecordings()) console.log(`${name.padEnd(16)} ${loadRecording(name).question}`)
    return 0
  }
  let question = positionals.join(' ')
  let source: Source
  if (values.example) {
    const recording = loadRecording(values.example)
    question = recording.question
    const speed = values.speed === undefined ? 1 : Number(values.speed)
    source = (messages) => {
      const last = messages[messages.length - 1]?.content ?? ''
      return play(messages.length > 2 ? (answerTo(recording, last) ?? recording) : recording, speed)
    }
  } else {
    const key = findKey()
    if (!key) {
      console.error(
        'No key for the OpenUI Gateway. Run `npx @openuidev/cli@latest generate-api-key`, or set THESYS_API_KEY. Try `--example turkey` with no key.',
      )
      return 2
    }
    const model = values.model ?? DEFAULT_MODEL
    source = (messages) => stream({ baseUrl: GATEWAY, model, key }, messages)
  }
  const size = values.size?.match(/^(\d+)x(\d+)$/)
  const hand: Hand = values.preview
    ? new MemoryHand(size ? { width: Number(size[1]), height: Number(size[2]) } : undefined)
    : new PaintHand()
  const session = new Session({ hand, source, system: systemPrompt(), strict: values.strict ?? false, log: (l) => console.log(l) })
  try {
    await session.open({
      ...(size ? { width: Number(size[1]), height: Number(size[2]) } : {}),
      ...(values.pace ? { pace: Number(values.pace) } : {}),
    })
    const turn = await session.ask(question)
    if (values.preview) {
      writeFileSync(values.preview, await (hand as MemoryHand).png())
      console.log(`Wrote ${values.preview}: ${turn.ops} ops`)
      return 0
    }
    if (values.snapshot) await hand.snapshot(resolve(values.snapshot))
    if (values.once) return 0
    console.log('Click the painted buttons in Paint. Ctrl+C here to stop.')
    await hand.listen()
    await new Promise<void>((resolve) => process.once('SIGINT', () => resolve()))
    return 0
  } finally {
    await hand.close()
  }
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (direct) process.exitCode = await main()
