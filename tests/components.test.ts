import { openuiLibrary } from '@openuidev/react-ui/genui-lib'
import type { ElementNode } from '@openuidev/lang-core'
import { describe, expect, it } from 'vitest'
import { bounds } from '../src/paint/ops.js'
import { COLORS } from '../src/paint/palette.js'
import { painted as painters } from '../src/render/registry.js'
import { layout } from '../src/render/page.js'
import type { Session } from '../src/session.js'
import { envFor, evaluate, fixture, painted, texts } from './helpers.js'

const canvas = { w: 2200, h: 940 }
const gallery = fixture('gallery.oui')
const library = Object.keys((openuiLibrary as unknown as { components: Record<string, unknown> }).components)

function used(node: unknown, into = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => used(n, into))
  else if (node && typeof node === 'object' && (node as ElementNode).type === 'element') {
    into.add((node as ElementNode).typeName)
    for (const v of Object.values((node as ElementNode).props)) used(v, into)
  }
  return into
}

async function goTo(session: Session, page: number): Promise<void> {
  while (session.page !== page) {
    const label = session.page < page ? 'Next' : 'Back'
    const hit = session.hits.find((h) => h.kind === 'button' && h.label === label && h.key.startsWith('pager'))
    if (!hit) throw new Error(`No ${label} on page ${session.page}`)
    await session.click(hit.x + 5, hit.y + 5)
  }
}

async function click(session: Session, kind: string, label: string): Promise<void> {
  const hit = session.hits.find((h) => h.kind === kind && h.label === label)
  if (!hit) throw new Error(`No ${kind} "${label}" on page ${session.page}: ${session.hits.map((h) => `${h.kind}:${h.label}`).join(', ')}`)
  await session.click(hit.x + Math.min(10, hit.w / 2), hit.y + hit.h / 2)
}

describe("OpenUI's default library, painted", () => {
  it('has a painter for every one of its components', () => {
    expect(library.length).toBeGreaterThanOrEqual(82)
    expect(
      painters()
        .filter((p) => library.includes(p))
        .sort(),
    ).toEqual([...library].sort())
  })

  it('paints the gallery, which uses every component, inside the canvas with Paint colours only', () => {
    const { answer, root } = evaluate(gallery)
    expect(answer.parse()?.meta.errors ?? []).toEqual([])
    expect([...used(root)].sort()).toEqual([...library].sort())
    const l = layout(root, canvas, envFor(answer))
    const ops = l.pages.flatMap((p) => p.parts.flatMap((part) => part.ops))
    expect(ops.length).toBeGreaterThan(400)
    for (const op of ops) {
      const b = bounds(op)
      expect(b.x).toBeGreaterThanOrEqual(8)
      expect(b.y).toBeGreaterThanOrEqual(8)
      expect(b.x + b.w).toBeLessThanOrEqual(canvas.w)
      expect(b.y + b.h).toBeLessThanOrEqual(canvas.h)
      for (const c of ['color', 'fill', 'outline'] as const) {
        const v = (op as Record<string, unknown>)[c]
        if (v !== undefined) expect(COLORS).toContain(v)
      }
    }
    // No component falls back to the labelled box drawn for unknown ones.
    for (const name of library) expect(texts(ops).some((t) => t.startsWith(`${name}: `))).toBe(false)
  })
})

describe('clicking the painted gallery', () => {
  it('runs checkboxes, radios, switches, tabs, accordions and the carousel through OpenUI', async () => {
    const { session } = await painted(gallery, 'Every component')
    await goTo(session, 3)
    await click(session, 'checkbox', 'Gravy')
    expect(session.answer?.state().$opts).toEqual({ crispy: true, gravy: true })
    await click(session, 'radio', 'Gas')
    await click(session, 'switch', 'Baste')
    await click(session, 'tab', 'Second tab')
    expect(texts(session.painted)).toContain('Second content')
    expect(texts(session.painted)).not.toContain('First content')
    await click(session, 'accordion', 'Closed item')
    expect(texts(session.painted)).toContain('Hidden')
    await click(session, 'carousel', 'Next')
    expect(texts(session.painted)).toContain('Slide two')
    await click(session, 'carousel', 'Previous')
    expect(texts(session.painted)).toContain('Slide one')
    await click(session, 'chip', 'Gluten free')
    const state = JSON.stringify(session.answer?.state())
    expect(state).toContain('gas')
  })

  it('opens a Select as a painted list and picks from it', async () => {
    const { session } = await painted(gallery, 'Every component')
    await goTo(session, 2)
    await click(session, 'select', 'course')
    const options = session.hits.filter((h) => h.kind === 'option')
    expect(options.length).toBeGreaterThan(1)
    const pick = options[options.length - 1]!
    await session.click(pick.x + 5, pick.y + pick.h / 2)
    expect(session.hits.some((h) => h.kind === 'option')).toBe(false)
    expect(texts(session.painted)).toContain(pick.label)
  })

  it('moves a range slider by the thumb nearest the click', async () => {
    const { session } = await painted(gallery, 'Every component')
    await goTo(session, 2)
    const slider = session.hits.find((h) => h.kind === 'slider')!
    await session.click(slider.x + slider.w * 0.02, slider.y + slider.h / 2)
    const size = session.answer?.state().$size as number[]
    expect(size[0]).toBeLessThan(4)
    expect(size[1]).toBe(8)
  })

  it("lets the user type in a field with Paint's own text box", async () => {
    const { session, hand } = await painted(gallery, 'Every component')
    await goTo(session, 2)
    const field = session.hits.find((h) => h.kind === 'input' && h.label === 'name')!
    await session.click(field.x + 10, field.y + 10)
    expect(hand.typed.at(-1)).toMatchObject({ field: field.key })
    hand.emit({ event: 'typed', field: field.key, text: 'Ada' })
    await new Promise((r) => setTimeout(r, 20))
    expect(texts(session.painted)).toContain('Ada')
    expect(session.typings).toBe(1)
  })

  it('closes the Modal with its own button', async () => {
    const { session } = await painted(gallery, 'Every component')
    await goTo(session, 4)
    expect(texts(session.painted)).toContain('Inside the modal')
    await click(session, 'button', 'Close')
    expect(session.answer?.state().$open).toBe(false)
    expect(texts(session.painted)).not.toContain('Inside the modal')
  })
})

describe('chart lines', () => {
  it('make one line per straight run and none of no length, so the bucket stays inside a step area', async () => {
    const { polyline } = await import('../src/render/components/charts.js')
    const ops = polyline(
      'k',
      [
        [0, 20],
        [100, 20],
        [100, 180],
        [200, 180],
        [200, 180],
        [300, 180],
        [300, 60],
      ],
      'Indigo',
      3,
    )
    expect(ops.map((o) => (o.kind === 'line' ? [o.x1, o.y1, o.x2, o.y2] : []))).toEqual([
      [0, 20, 100, 20],
      [100, 20, 100, 180],
      [100, 180, 300, 180],
      [300, 180, 300, 60],
    ])
    const { answer, root } = evaluate('root = Stack([c])\nc = AreaChart(["a", "b", "c", "d"], [Series("t", [20, 180, 180, 60])], "step")\n')
    const all = layout(root, canvas, envFor(answer)).pages[0]!.parts.flatMap((p) => p.ops)
    expect(all.filter((o) => o.kind === 'line' && o.x1 === o.x2 && o.y1 === o.y2)).toEqual([])
  })
})

describe('rows', () => {
  it('wrap when a child would be too narrow for its table, and stay side by side when there is room', async () => {
    const { row } = await import('../src/render/components/layout.js')
    const program = [
      'root = Stack([menu, list], "row")',
      'menu = Card([TextContent("Menu"), TextContent("Starter: soup")])',
      'list = Card([Table([Col("Ingredient", ["Turkey", "Potatoes"]), Col("Qty", [2.4, 2]), Col("Unit", ["kg", "kg"]), Col("Aisle", ["Butcher", "Produce"])])])',
    ].join('\n')
    const { answer, root } = evaluate(program)
    const parts = root!.props.children as ElementNode[]
    const texts = (w: number) => row(parts, 0, 0, w, 16, envFor(answer), 'r').ops.filter((op) => op.kind === 'text')
    const at = (ops: ReturnType<typeof texts>, text: string) => ops.find((op) => op.kind === 'text' && op.text === text)!
    const narrow = texts(688)
    expect(at(narrow, 'Ingredient').y).toBeGreaterThan(at(narrow, 'Starter: soup').y)
    const wide = texts(1500)
    expect(at(wide, 'Ingredient').x).toBeGreaterThan(at(wide, 'Starter: soup').x)
    expect(Math.abs(bounds(at(wide, 'Menu')).y - bounds(at(wide, 'Ingredient')).y)).toBeLessThan(120)
  })
})
