import { describe, expect, it } from 'vitest'
import { bounds } from '../src/paint/ops.js'
import { COLUMN_GAP, header, layout, pager, topLevel, MARGIN } from '../src/render/page.js'
import { envFor, evaluate, fixture } from './helpers.js'

const canvas = { w: 2200, h: 940 }

describe('layout', () => {
  it('places the planner on one page, in three columns, inside the canvas', () => {
    const { answer, root } = evaluate(fixture('planner.oui'))
    const l = layout(root, canvas, envFor(answer))
    expect(l.columns).toBe(3)
    expect(l.pages).toHaveLength(1)
    for (const op of l.pages[0]!.parts.flatMap((p) => p.ops)) {
      const b = bounds(op)
      expect(b.x).toBeGreaterThanOrEqual(8)
      expect(b.y + b.h).toBeLessThanOrEqual(canvas.h)
    }
  })

  it('uses one column on a narrow canvas', () => {
    const { answer, root } = evaluate(fixture('planner.oui'))
    expect(layout(root, { w: 700, h: 3000 }, envFor(answer)).columns).toBe(1)
  })

  it('starts a new page when no column has room', () => {
    const parts = Array.from({ length: 12 }, (_, i) => `p${i}`)
    const program =
      `root = Stack([${parts.join(', ')}])\n` +
      parts.map((p) => `${p} = Card([TextContent("${'Long line of text. '.repeat(30)}")])`).join('\n')
    const { answer, root } = evaluate(program)
    const l = layout(root, canvas, envFor(answer))
    expect(l.pages.length).toBeGreaterThan(1)
    expect(l.pages.flatMap((p) => p.parts)).toHaveLength(12)
  })

  it('puts each part in the column that ends highest, so a short column takes the next part', () => {
    const tall = 'Card([TextContent("' + 'Tall. '.repeat(300) + '")])'
    const program = `root = Stack([a, b, c, d])\na = TextContent("Short")\nb = ${tall}\nc = ${tall}\nd = TextContent("Small part")\n`
    const { answer, root } = evaluate(program)
    const l = layout(root, canvas, envFor(answer))
    const xs = l.pages[0]!.parts.map((p) => p.box.x)
    const at = (col: number) => MARGIN + col * (l.columnWidth + COLUMN_GAP)
    expect(xs).toEqual([at(0), at(1), at(2), at(0)])
  })

  it('lets a title that opens the answer span the page, with the parts below it', () => {
    const program =
      'root = Stack([t, a, b])\nt = TextContent("Christmas planner", "large-heavy")\na = TextContent("One")\nb = TextContent("Two")\n'
    const { answer, root } = evaluate(program)
    const [title, a, b] = layout(root, canvas, envFor(answer)).pages[0]!.parts
    expect(title!.box.w).toBe(canvas.w - 2 * MARGIN)
    expect(a!.box.y).toBeGreaterThan(title!.box.y + title!.box.h)
    expect(b!.box.y).toBe(a!.box.y)
    expect(b!.box.x).toBeGreaterThan(a!.box.x)
  })

  it('lets a row of parts span the page below everything painted before it', () => {
    const program =
      'root = Stack([a, b, row])\na = TextContent("One")\nb = Card([TextContent("' +
      'Two. '.repeat(60) +
      '")])\nrow = Stack([Card([TextContent("Left")]), Card([TextContent("Right")])], "row")\n'
    const { answer, root } = evaluate(program)
    const [a, b, row] = layout(root, canvas, envFor(answer)).pages[0]!.parts
    expect(row!.box.w).toBe(canvas.w - 2 * MARGIN)
    expect(row!.box.y).toBeGreaterThanOrEqual(Math.max(a!.box.y + a!.box.h, b!.box.y + b!.box.h))
  })

  it('reads a column Stack as the list of parts, and anything else as one part', () => {
    expect(topLevel(null)).toEqual([])
    expect(topLevel(evaluate('root = Stack([a, b])\na = TextContent("x")\nb = TextContent("y")\n').root)).toHaveLength(2)
    expect(topLevel(evaluate('root = Card([TextContent("x")])\n').root)).toHaveLength(1)
    expect(topLevel(evaluate('root = Stack([TextContent("x")], "row")\n').root)).toHaveLength(1)
  })
})

describe('header and pager', () => {
  it('writes the question across the top, or nothing', () => {
    expect(header('  ', canvas)).toEqual([])
    expect(header('How long?', canvas)[0]).toMatchObject({ kind: 'text', text: 'How long?' })
  })

  it('offers Back and Next where there is a page to go to', () => {
    const go: number[] = []
    expect(pager(0, 1, canvas, () => {}).hits).toEqual([])
    const first = pager(0, 3, canvas, (p) => go.push(p))
    expect(first.hits.map((h) => h.label)).toEqual(['Next'])
    const middle = pager(1, 3, canvas, (p) => go.push(p))
    expect(middle.hits.map((h) => h.label)).toEqual(['Back', 'Next'])
    for (const h of middle.hits) void h.run?.({ x: 0, y: 0 })
    expect(go).toEqual([0, 2])
  })
})
