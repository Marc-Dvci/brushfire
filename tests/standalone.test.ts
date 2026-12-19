import type { ElementNode } from '@openuidev/lang-core'
import { describe, expect, it } from 'vitest'
import { newUiState } from '../src/render/env.js'
import { paintNode } from '../src/render/registry.js'
import '../src/render/components/index.js'
import type { Session } from '../src/session.js'
import { fixture, painted, texts } from './helpers.js'

const env = {
  ui: newUiState(),
  streaming: false,
  pictures: new Map(),
  field: () => ({ value: undefined, set: () => {} }),
  act: async () => {},
  changed: () => {},
}
const el = (typeName: string, props: Record<string, unknown>): ElementNode =>
  ({ type: 'element', typeName, partial: false, props }) as unknown as ElementNode

describe('a part that belongs inside another, given on its own', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['Series', { category: 'Oven h', values: [1, 2] }, 'Oven h'],
    ['ScatterSeries', { name: 'Birds', points: [] }, 'Birds'],
    ['Point', { x: 1, y: 2 }, '1'],
    ['StepsItem', { title: 'Thaw', details: 'In the fridge' }, 'Thaw'],
    ['ListItem', { title: 'First', subtitle: 'sub' }, 'First'],
    ['SelectItem', { value: 'a', label: 'Main' }, 'Main'],
    ['CheckBoxItem', { label: 'Crispy', description: 'skin', name: 'c' }, 'Crispy'],
    ['RadioItem', { label: 'Fan', description: '160 C', value: 'fan' }, 'Fan'],
    ['SwitchItem', { label: 'Timer', description: 'Ring', name: 't' }, 'Timer'],
    ['ChipItem', { label: 'Vegetarian', value: 'v' }, 'Vegetarian'],
    ['OptionCard', { title: 'Turkey', description: '6 kg', value: 't' }, 'Turkey'],
    ['ContextCardItem', { id: 'c', title: 'Context', body: 'Body' }, 'Context'],
    ['TabItem', { value: 'a', trigger: 'First tab', content: [el('TextContent', { text: 'Inside' })] }, 'Inside'],
    ['AccordionItem', { value: 'a', trigger: 'Item', content: [el('TextContent', { text: 'Inside' })] }, 'Item'],
    ['Col', { label: 'Dish', data: ['Peas'] }, 'Dish'],
  ]
  it.each(cases)('%s still paints', (type, props, shown) => {
    const d = paintNode(el(type, props), 20, 20, 500, env, 'k')
    expect(d.ops.length, type).toBeGreaterThan(0)
    expect(texts(d.ops).join(' '), type).toContain(shown)
  })
})

async function hit(session: Session, kind: string, label: string) {
  const h = session.hits.find((x) => x.kind === kind && x.label === label)
  if (!h) throw new Error(`No ${kind} ${label}: ${session.hits.map((x) => `${x.kind}:${x.label}`).join(', ')}`)
  return h
}

async function page(session: Session, n: number) {
  while (session.page < n) {
    const next = session.hits.find((h) => h.key === 'pager/Next')!
    await session.click(next.x + 5, next.y + 5)
  }
}

describe('more of the gallery, clicked', () => {
  it.each([
    [1, 'Add'],
    [1, 'Skip'],
    [3, 'like'],
    [3, 'Open'],
  ])('runs the action of the button on page %i labelled %s, which asks the model when it has none', async (n, label) => {
    const { session } = await painted(fixture('gallery.oui'), 'Every component')
    const sent: string[] = []
    const act = session.answer!.act.bind(session.answer!)
    session.answer!.act = async (l, form, action) => {
      sent.push(l)
      return act(l, form, action)
    }
    await page(session, n)
    const b = await hit(session, 'button', label)
    await session.click(b.x + 3, b.y + 3)
    expect(sent).toEqual([label])
    expect(session.turns.at(-1)?.question).toBe(label)
  })

  it('types into a table cell and a date field', async () => {
    const { session, hand } = await painted(fixture('gallery.oui'), 'Every component')
    await page(session, 1)
    const cell = await hit(session, 'input', 'Name 1')
    await session.click(cell.x + 5, cell.y + 5)
    hand.emit({ event: 'typed', field: cell.key, text: 'Sprouts' })
    await new Promise((r) => setTimeout(r, 20))
    expect(texts(session.painted)).toContain('Sprouts')
    await page(session, 2)
    const day = await hit(session, 'input', 'day')
    await session.click(day.x + 5, day.y + 5)
    hand.emit({ event: 'typed', field: day.key, text: '2026-12-25' })
    await new Promise((r) => setTimeout(r, 20))
    expect(texts(session.painted)).toContain('2026-12-25')
  })

  it('closes the Modal with its X', async () => {
    const { session } = await painted(fixture('gallery.oui'), 'Every component')
    await page(session, 4)
    const x = await hit(session, 'close', 'Close')
    await session.click(x.x + 5, x.y + 5)
    expect(session.answer?.state().$open).toBe(false)
  })
})
