import { describe, expect, it } from 'vitest'
import { reach, references, settled, statements } from '../src/render/settle.js'
import { Answer } from '../src/runtime.js'
import { layout } from '../src/render/page.js'
import { envFor, fixture } from './helpers.js'

describe('statements', () => {
  it('splits a program into named statements', () => {
    const s = statements('root = Stack([a, b])\na = TextContent("x")\nb = Card([a])\n')
    expect([...s.body.keys()]).toEqual(['root', 'a', 'b'])
    expect(s.open).toBeNull()
  })

  it('marks the last statement open until its line ends', () => {
    expect(statements('root = Stack([a])\na = TextContent("hel').open).toBe('a')
    expect(statements('root = Stack([a])\na = TextContent("hello")').open).toBe('a')
    expect(statements('root = Stack([a])\na = TextContent("hello")\n').open).toBeNull()
  })

  it('keeps a statement that spans lines as one statement', () => {
    const s = statements('t = Table([\n  Col("A", x),\n  Col("B", y)\n])\nx = [1]\n')
    expect([...s.body.keys()]).toEqual(['t', 'x'])
    expect(s.body.get('t')).toContain('Col("B", y)')
  })

  it('keeps a bracket inside a string from opening a statement', () => {
    const s = statements('a = TextContent("x = (")\nb = TextContent("y")\n')
    expect([...s.body.keys()]).toEqual(['a', 'b'])
  })

  it('reads a $state declaration as a statement', () => {
    expect([...statements('$kg = [6]\nroot = Stack([])\n').body.keys()]).toEqual(['$kg', 'root'])
  })
})

describe('references', () => {
  it('leaves out strings, object keys and member names', () => {
    const refs = references('Input("name", "a b c", "text", { required: true, minLength: 2 }, $v) + data.rows')
    expect(refs.has('required')).toBe(false)
    expect(refs.has('minLength')).toBe(false)
    expect(refs.has('rows')).toBe(false)
    expect(refs.has('a')).toBe(false)
    expect(refs.has('$v')).toBe(true)
    expect(refs.has('data')).toBe(true)
  })

  it('leaves out the names after @', () => {
    expect(references('@Round($kg[0] * 40, 1)').has('Round')).toBe(false)
  })
})

describe('reach', () => {
  it('follows references through statements, once each', () => {
    const s = statements('root = Stack([a])\na = Card([b, b])\nb = TextContent(c)\nc = "x"\nd = TextContent("unused")\n')
    expect([...reach('a', s)].sort()).toEqual(['Card', 'TextContent', 'a', 'b', 'c'])
  })
})

describe('settled', () => {
  const program =
    'root = Stack([title, chart])\ntitle = TextContent("Hi")\nchart = BarChart(labels, [s1])\nlabels = ["a"]\ns1 = Series("x", [1])\n'

  it('settles everything once the answer has ended', () => {
    expect(settled(undefined, statements(''), ['x'], false)).toBe(true)
  })

  it('waits for a part with no statement of its own', () => {
    expect(settled(undefined, statements(program), [], true)).toBe(false)
  })

  it('waits while a reached statement is unresolved', () => {
    const s = statements(program.slice(0, program.indexOf('s1 =')))
    expect(settled('title', s, ['s1'], true)).toBe(true)
    expect(settled('chart', s, ['s1'], true)).toBe(false)
  })

  it('waits while a reached statement is still being written', () => {
    const cut = program.indexOf('[1]')
    const s = statements(program.slice(0, cut))
    expect(settled('chart', s, [], true)).toBe(false)
    expect(settled('title', s, [], true)).toBe(true)
  })

  it('settles parts in reading order and never takes one back while the planner streams', () => {
    const text = fixture('planner.oui')
    const answer = new Answer()
    const seen = new Map<string, string>()
    const cuts = [...Array.from({ length: Math.ceil(text.length / 7) }, (_, i) => i * 7 + 1), text.length]
    for (const n of cuts) {
      const part = text.slice(0, n)
      const streamingRoot = answer.update(part, false)
      const s = statements(part)
      const unresolved = answer.parse()?.meta.unresolved ?? []
      for (const p of layout(streamingRoot, { w: 2200, h: 940 }, envFor(answer)).pages.flatMap((pg) => pg.parts)) {
        if (!p.statement || !settled(p.statement, s, unresolved, true)) continue
        const drawn = JSON.stringify(p.ops.map((op) => ({ ...op, key: '' })))
        // Once settled, a part draws the same ops whatever arrives later (positions aside).
        if (seen.has(p.statement)) expect(drawn.length).toBe(seen.get(p.statement)!.length)
        else seen.set(p.statement, drawn)
      }
    }
    expect([...seen.keys()]).toEqual(['title', 'timer', 'plan', 'sides', 'chart', 'tips', 'done'])
  })
})

describe('rootParts', () => {
  it("names the root's parts in order, and nothing when there is no root list", async () => {
    const { rootParts } = await import('../src/render/settle.js')
    expect(rootParts(statements('root = Stack([title, kpis, banner], "column")\ntitle = TextContent("x")\n'))).toEqual([
      'title',
      'kpis',
      'banner',
    ])
    expect(rootParts(statements('title = TextContent("x")\n'))).toEqual([])
  })
})
