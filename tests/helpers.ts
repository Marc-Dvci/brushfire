import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElementNode } from '@openuidev/lang-core'
import { MemoryHand } from '../src/hands.js'
import type { Op } from '../src/paint/ops.js'
import type { Env } from '../src/render/env.js'
import { newUiState } from '../src/render/env.js'
import { Answer } from '../src/runtime.js'
import { Session, type Source } from '../src/session.js'

export const FIXTURES = join(import.meta.dirname, 'fixtures')

export function fixture(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8')
}

/** An answer evaluated to the end by OpenUI's runtime. */
export function evaluate(program: string): { answer: Answer; root: ElementNode | null } {
  const answer = new Answer()
  const root = answer.update(program, true)
  return { answer, root }
}

export function envFor(answer: Answer, changed: () => void = () => {}): Env {
  return {
    ui: newUiState(),
    streaming: false,
    pictures: new Map(),
    field(name, type, binding) {
      return answer.field(this.formName, type, name, binding)
    },
    act(label, action) {
      return answer.act(label, this.formName, action)
    },
    changed,
  }
}

/** A source that streams a program in small chunks, as a model would. */
export function chunks(program: string, size = 23): Source {
  return async function* () {
    for (let i = 0; i < program.length; i += size) yield program.slice(i, i + size)
  }
}

export async function painted(program: string, question = 'Question'): Promise<{ session: Session; hand: MemoryHand }> {
  const hand = new MemoryHand()
  const session = new Session({ hand, source: chunks(program), system: 'system', sleep: async () => {} })
  await session.open()
  await session.ask(question)
  return { session, hand }
}

export function texts(ops: Op[]): string[] {
  return ops.flatMap((op) => (op.kind === 'text' ? [op.text] : []))
}

/** The middle of the first hit whose label matches. */
export function hitCenter(session: Session, label: string | RegExp): { x: number; y: number } {
  const hit = session.hits.find((h) => (typeof label === 'string' ? h.label === label : label.test(h.label)))
  if (!hit) throw new Error(`No hit labelled ${label}: ${session.hits.map((h) => h.label).join(', ')}`)
  return { x: hit.x + hit.w / 2, y: hit.y + hit.h / 2 }
}
