import { writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadRecording } from '../src/model/recorded.js'
import { pixels, preview } from '../src/paint/preview.js'
import type { Session } from '../src/session.js'
import type { MemoryHand } from '../src/hands.js'
import type { Op } from '../src/paint/ops.js'
import { fixture, painted } from './helpers.js'

const W = 2200
const H = 940

/** Share of pixels that differ by more than a faint anti-aliasing shade (any channel off by more than 40). */
async function difference(session: Session, hand: MemoryHand): Promise<number> {
  const built = await pixels(hand.ops, W, H)
  const fresh = await pixels(session.painted, W, H)
  let off = 0
  for (let i = 0; i < built.length; i += 4) {
    const d = Math.max(Math.abs(built[i]! - fresh[i]!), Math.abs(built[i + 1]! - fresh[i + 1]!), Math.abs(built[i + 2]! - fresh[i + 2]!))
    if (d > 40) off++
  }
  return off / (W * H)
}

async function same(session: Session, hand: MemoryHand, step: string): Promise<void> {
  const share = await difference(session, hand)
  if (share >= 0.00005 && process.env.BRUSHFIRE_DUMP) {
    writeFileSync(`scratch/repaint-${step}-built.png`, await preview(hand.ops, W, H))
    writeFileSync(`scratch/repaint-${step}-fresh.png`, await preview(session.painted, W, H))
  }
  expect(share, `after ${step}`).toBeLessThan(0.00005)
}

async function click(session: Session, kind: string, label: string | RegExp, at = 0.5): Promise<void> {
  const hit = session.hits.find((h) => h.kind === kind && (typeof label === 'string' ? h.label === label : label.test(h.label)))
  if (!hit) throw new Error(`No ${kind} ${label}: ${session.hits.map((h) => `${h.kind}:${h.label}`).join(', ')}`)
  await session.click(hit.x + hit.w * at, hit.y + hit.h / 2)
}

const turkey = loadRecording('turkey')
  .chunks.map((c) => c[0])
  .join('')

describe('repaints after clicks', () => {
  it('leave the turkey planner as a fresh painting of the same state', async () => {
    const { session, hand } = await painted(turkey, 'Turkey')
    await same(session, hand, 'first')
    await click(session, 'slider', 'Turkey Weight (kg)', 0.714)
    await same(session, hand, 'weight')
    await click(session, 'slider', 'Dinner Time (24h)', 0.857)
    await same(session, hand, 'dinner')
    await click(session, 'select', 'stuffed')
    await same(session, hand, 'open')
    await click(session, 'option', /^Stuffed/)
    await same(session, hand, 'pick')
    await click(session, 'tab', /^While Turkey Rests/)
    await same(session, hand, 'tab')
    await click(session, 'button', /^Reset/)
    await same(session, hand, 'reset')
    expect(session.answer?.state()).toMatchObject({ $weight: [6], $serveHour: [15] })
  })

  it("blank a text field before Paint's text box opens on it, and leave a fresh painting after typing", async () => {
    const { session, hand } = await painted(fixture('gallery.oui'), 'Every component')
    while (session.page !== 2) {
      const next = session.hits.find((h) => h.kind === 'button' && h.label === 'Next' && h.key.startsWith('pager'))!
      await session.click(next.x + 5, next.y + 5)
    }
    const field = session.hits.find((h) => h.kind === 'input' && h.label === 'name')!
    const placeholder = session.painted.find((op) => op.key === field.key && op.kind === 'text') as Extract<Op, { kind: 'text' }>
    expect(placeholder).toMatchObject({ text: 'Your name' })
    await session.click(field.x + 10, field.y + 10)
    // Where the placeholder was, the canvas is white before the user types a letter.
    const built = await pixels(hand.ops, W, H)
    const at = (x: number, y: number) => built[(Math.round(y) * W + Math.round(x)) * 4]!
    let dark = 0
    for (let x = placeholder.x; x < placeholder.x + 60; x++)
      for (let y = placeholder.y; y < placeholder.y + 18; y++) if (at(x, y) < 200) dark++
    expect(dark).toBe(0)
    hand.emit({ event: 'typed', field: field.key, text: 'Ada Lovelace' })
    await new Promise((r) => setTimeout(r, 20))
    expect(session.painted.some((op) => op.key.startsWith('typing/'))).toBe(false)
    await same(session, hand, 'typed')
  })

  it('leave the planner fixture as a fresh painting after slider, checkboxes and Reset', async () => {
    const { session, hand } = await painted(fixture('planner.oui'), 'Planner')
    await click(session, 'slider', /kg|weight/i, 0.9)
    await same(session, hand, 'p-slider')
    for (const h of session.hits.filter((h) => h.kind === 'checkbox')) {
      await session.click(h.x + 5, h.y + h.h / 2)
      await same(session, hand, `p-${h.label}`)
    }
    await click(session, 'button', 'Reset')
    await same(session, hand, 'p-reset')
  })
})
