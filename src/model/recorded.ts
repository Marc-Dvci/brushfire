import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** A saved answer: the question, the model that wrote it, and the chunks as they arrived (text, ms since start). */
export interface Recording {
  question: string
  model: string
  recorded: string
  chunks: [string, number][]
  /** Answers to the follow-up messages the answer's buttons send, by message. */
  followUps?: Record<string, Recording>
}

export const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'examples')

export function listRecordings(folder = EXAMPLES): string[] {
  return readdirSync(folder)
    .filter((f) => f.endsWith('.json') && !f.endsWith('.demo.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort()
}

export function loadRecording(name: string, folder = EXAMPLES): Recording {
  return JSON.parse(readFileSync(join(folder, `${name}.json`), 'utf8')) as Recording
}

/**
 * The recorded answer to a message a painted button sent: the one recorded for that message, else the one recorded for
 * the most similar message (the same button with another number in it, say "for 10 guests" instead of "for 12").
 */
export function answerTo(recording: Recording, message: string): Recording | undefined {
  const followUps = Object.entries(recording.followUps ?? {})
  if (!followUps.length) return undefined
  const exact = recording.followUps?.[message]
  if (exact) return exact
  const words = (text: string) => new Set(text.toLowerCase().match(/[a-z]+/g) ?? [])
  const asked = words(message)
  const score = (key: string) => [...words(key)].filter((w) => asked.has(w)).length
  const [key, best] = followUps.reduce((a, b) => (score(b[0]) > score(a[0]) ? b : a))
  return score(key) > 0 ? best : undefined
}

/** Plays a recording back at its own pace from its first chunk (`speed` 2 = twice as fast, 0 = at once). */
export async function* play(
  recording: Recording,
  speed = 1,
  sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
): AsyncGenerator<string> {
  let clock = recording.chunks[0]?.[1] ?? 0
  for (const [text, at] of recording.chunks) {
    if (speed > 0 && at > clock) await sleep((at - clock) / speed)
    clock = at
    yield text
  }
}
