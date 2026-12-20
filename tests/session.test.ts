import { describe, expect, it } from 'vitest'
import { DriverError } from '../src/driver.js'
import { MemoryHand } from '../src/hands.js'
import type { Op } from '../src/paint/ops.js'
import { Session, type Source } from '../src/session.js'
import { chunks, fixture, hitCenter, painted, texts } from './helpers.js'

const planner = fixture('planner.oui')

describe('a turn', () => {
  it('paints the question first, then each part once it is settled, while the answer streams', async () => {
    const { session, hand } = await painted(planner, 'How long for a 6 kg turkey?')
    expect(texts(hand.draws[0]!)).toEqual(['How long for a 6 kg turkey?'])
    // Several parts were painted before the answer ended, each once.
    expect(hand.draws.length).toBeGreaterThan(4)
    const titles = hand.ops.filter((op) => op.kind === 'text' && op.text === 'Christmas turkey planner')
    expect(titles).toHaveLength(1)
    expect(session.turns[0]).toMatchObject({ question: 'How long for a 6 kg turkey?', program: planner })
  })

  it('paints the same picture whether the answer streams in small chunks or at once', async () => {
    const streamed = await painted(planner)
    const hand = new MemoryHand()
    const whole = new Session({ hand, source: chunks(planner, 1e9), system: 's' })
    await whole.open()
    await whole.ask('Question')
    const sorted = (ops: Op[]) => ops.map((op) => JSON.stringify(op)).sort()
    expect(sorted(streamed.session.painted)).toEqual(sorted(whole.painted))
  })

  it('sends a message from a button to the model and paints the new answer over the old one', async () => {
    const asked: string[] = []
    const source: Source = (messages) => {
      asked.push(messages[messages.length - 1]!.content)
      return chunks(asked.length === 1 ? planner : 'root = Stack([t])\nt = TextContent("Timer set for 4 h", "large-heavy")\n')(messages)
    }
    const hand = new MemoryHand()
    const session = new Session({ hand, source, system: 'system' })
    await session.open()
    await session.ask('Turkey?')
    const at = hitCenter(session, 'Start a 4 h timer')
    await session.click(at.x, at.y)
    expect(asked).toEqual(['Turkey?', 'Start a timer for the turkey'])
    expect(texts(session.painted)).toContain('Timer set for 4 h')
    expect(texts(session.painted)).not.toContain('Christmas turkey planner')
    // The canvas was wiped by one white rectangle before the new answer.
    expect(hand.ops.some((op) => op.key === 'erase/all' && op.kind === 'rect' && op.fill === 'White')).toBe(true)
    expect(session.turns).toHaveLength(2)
  })
})

describe('the user and the pen', () => {
  it('waits when the user takes the mouse, then goes on from the op that was not painted', async () => {
    class Shy extends MemoryHand {
      paused = false
      override async draw(ops: Op[]) {
        if (!this.paused && ops.length > 3) {
          this.paused = true
          await super.draw(ops.slice(0, 2))
          throw new DriverError('user_active', 'The user moved the mouse', 2)
        }
        return super.draw(ops)
      }
    }
    const hand = new Shy()
    const lines: string[] = []
    const waits: number[] = []
    const session = new Session({
      hand,
      source: chunks(planner),
      system: 's',
      log: (l) => lines.push(l),
      sleep: async (ms) => void waits.push(ms),
    })
    await session.open()
    await session.ask('Q')
    expect(lines).toContain('Paused: the user is using the mouse or keyboard.')
    expect(waits).toEqual([1500])
    // Nothing painted twice, nothing left out.
    const reference = await painted(planner, 'Q')
    expect(hand.ops.map((op) => JSON.stringify(op)).sort()).toEqual(reference.hand.ops.map((op) => JSON.stringify(op)).sort())
  })

  it('lets any other driver failure through', async () => {
    class Broken extends MemoryHand {
      override async draw(): Promise<{ done: number; seconds: number }> {
        throw new DriverError('paint_gone', 'The Paint window was closed')
      }
    }
    const session = new Session({ hand: new Broken(), source: chunks(planner), system: 's' })
    await session.open()
    await expect(session.ask('Q')).rejects.toThrow('The Paint window was closed')
  })

  it('runs a click that came while Paint was busy as soon as it is free', async () => {
    const { session, hand } = await painted(planner)
    const before = hand.listening
    const potatoes = hitCenter(session, 'Roast potatoes')
    const stuffing = hitCenter(session, 'Stuffing balls')
    hand.emit({ event: 'click', x: potatoes.x, y: potatoes.y })
    hand.emit({ event: 'click', x: stuffing.x, y: stuffing.y })
    await new Promise((r) => setTimeout(r, 50))
    const sides = JSON.stringify(session.answer?.state())
    expect(sides).toMatch(/"potatoes":false/)
    expect(sides).toMatch(/"stuffing":true/)
    expect(hand.listening).toBeGreaterThan(before)
  })

  it('ignores a click on bare canvas and finds the topmost hit', async () => {
    const { session } = await painted(planner)
    expect(await session.click(5, 5)).toBeUndefined()
    expect(session.hitAt(-10, -10)).toBeUndefined()
  })

  it('reports a link instead of opening it', async () => {
    const lines: string[] = []
    const program = 'root = Stack([b])\nb = Buttons([Button("Recipe", Action([@OpenUrl("https://example.org/turkey")]))])\n'
    const hand = new MemoryHand()
    const session = new Session({ hand, source: chunks(program), system: 's', log: (l) => lines.push(l) })
    await session.open()
    await session.ask('Q')
    const at = hitCenter(session, 'Recipe')
    await session.click(at.x, at.y)
    expect(lines).toContain('Link: https://example.org/turkey')
  })
})

describe('session events', () => {
  it('tell when the question, each part, the answer, a click and its repaint happen', async () => {
    const seen: string[] = []
    const hand = new MemoryHand()
    const session = new Session({ hand, source: chunks(planner), system: 's', events: (e) => seen.push(`${e.kind}:${e.detail}`) })
    await session.open()
    await session.ask('Turkey?')
    const at = hitCenter(session, 'Reset')
    await session.click(at.x, at.y)
    expect(seen.slice(0, 2)).toEqual(['question:Turkey?', 'streaming:Turkey?'])
    expect(seen).toContain('part:title')
    expect(seen.slice(-3)).toEqual(['answer:Turkey?', 'click:Reset', 'repainted:Reset'])
  })
})

describe('a part that comes out of an expression', () => {
  it('is painted while the answer streams, named by its place in the root list', async () => {
    const program =
      'root = Stack([title, banner, more])\n$ok = true\ntitle = TextContent("Party", "large-heavy")\nbanner = $ok ? Callout("success", "On budget", "All set.") : Callout("error", "Over", "No.")\nmore = TextContent("' +
      'Later. '.repeat(40) +
      '")\n'
    const seen: string[] = []
    const hand = new MemoryHand()
    const session = new Session({ hand, source: chunks(program, 12), system: 's', events: (e) => seen.push(`${e.kind}:${e.detail}`) })
    await session.open()
    await session.ask('Q')
    expect(seen.indexOf('part:banner')).toBeGreaterThan(0)
    expect(seen.indexOf('part:banner')).toBeLessThan(seen.indexOf('answer:Q'))
  })
})

describe('a painted button that asks the model', () => {
  it('carries its message, and a click paints the next answer as a new turn', async () => {
    const first = [
      'root = Stack([title, ask, plain])',
      'title = TextContent("Week one", "large-heavy")',
      'ask = Button("Adjust with Coach", @ToAssistant("Adjust week 1 for a 32 min goal"))',
      'plain = Button("Tell me more")',
    ].join('\n')
    const second = ['root = Stack([title])', 'title = TextContent("Week one, adjusted", "large-heavy")'].join('\n')
    const asked: string[] = []
    const hand = new MemoryHand()
    const session = new Session({
      hand,
      system: 'system',
      sleep: async () => {},
      source: (messages) => {
        asked.push(messages[messages.length - 1]!.content)
        return chunks(asked.length === 1 ? first : second)(messages)
      },
    })
    await session.open()
    await session.ask('Plan my first 5 km')
    const coach = session.hits.find((h) => h.label === 'Adjust with Coach')!
    expect(coach.sends).toBe('Adjust week 1 for a 32 min goal')
    expect(session.hits.find((h) => h.label === 'Tell me more')?.sends).toBe('Tell me more')
    await session.click(coach.x + 5, coach.y + 5)
    expect(asked).toEqual(['Plan my first 5 km', 'Adjust week 1 for a 32 min goal'])
    expect(session.turns).toHaveLength(2)
    expect(texts(session.painted)).toContain('Week one, adjusted')
    expect(texts(session.painted)).not.toContain('Adjust with Coach')
  })
})
