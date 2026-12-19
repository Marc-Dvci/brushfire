import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElementNode } from '@openuidev/lang-core'
import { describe, expect, it } from 'vitest'
import type { Op, PaintShape } from '../src/paint/ops.js'
import { PALETTE } from '../src/paint/palette.js'
import { pixels, preview } from '../src/paint/preview.js'
import { newUiState } from '../src/render/env.js'
import { glyphFor, pictogram } from '../src/render/icons.js'
import { paintNode } from '../src/render/registry.js'
import { texts } from './helpers.js'

const SHAPES: PaintShape[] = [
  'Heart',
  'Five-point star',
  'Four-point star',
  'Six-point star',
  'Lightning',
  'Right arrow',
  'Left arrow',
  'Up arrow',
  'Down arrow',
  'Triangle',
  'Right triangle',
  'Diamond',
  'Pentagon',
  'Hexagon',
  'Cloud callout',
  'Oval callout',
  'Rounded rectangular callout',
]

function at(data: Uint8ClampedArray, w: number, x: number, y: number): number[] {
  const i = (y * w + x) * 4
  return [data[i]!, data[i + 1]!, data[i + 2]!]
}

describe('the preview', () => {
  it("draws each of Paint's gallery shapes, filled", async () => {
    const ops: Op[] = SHAPES.map((name, i) => ({
      kind: 'shape',
      key: name,
      name,
      x: 10 + i * 60,
      y: 10,
      w: 50,
      h: 50,
      fill: 'Red',
      outline: 'Black',
    }))
    const data = await pixels(ops, 1100, 80)
    SHAPES.forEach((name, i) => {
      // The middle of each shape (the lower middle for the heart and the arrows pointing up) is red.
      const y = name === 'Heart' || name === 'Up arrow' || name === 'Triangle' || name === 'Right triangle' ? 45 : 35
      const x = name === 'Right triangle' ? 25 : 35
      expect(at(data, 1100, x + i * 60, y), name).toEqual([...PALETTE.Red])
    })
  })

  it('pours the bucket like Paint: over the clicked colour, up to the outline', async () => {
    const ops: Op[] = [
      { kind: 'rect', key: 'r', x: 10, y: 10, w: 40, h: 40, outline: 'Black', stroke: 1 },
      { kind: 'fill', key: 'r', x: 30, y: 30, color: 'Gold' },
      { kind: 'fill', key: 'r', x: -5, y: 30, color: 'Gold' },
    ]
    const data = await pixels(ops, 80, 80)
    expect(at(data, 80, 30, 30)).toEqual([...PALETTE.Gold])
    expect(at(data, 80, 70, 70)).toEqual([255, 255, 255])
  })

  it('pastes a picture and writes a PNG', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'brushfire-'))
    const file = join(dir, 'red.png')
    writeFileSync(file, await preview([{ kind: 'rect', key: 'r', x: 0, y: 0, w: 20, h: 20, fill: 'Red' }], 20, 20))
    const data = await pixels([{ kind: 'image', key: 'i', x: 5, y: 5, w: 10, h: 10, file }], 30, 30)
    expect(at(data, 30, 10, 10)).toEqual([...PALETTE.Red])
    expect(at(data, 30, 25, 25)).toEqual([255, 255, 255])
  })
})

describe('pictograms', () => {
  it('match a Lucide name, or a word in it', () => {
    expect(glyphFor('clock')).toBe('clock')
    expect(glyphFor('calendar-clock')).toBe('calendar')
    expect(glyphFor('lucide-thermometer-sun')).toBe('thermometer')
    expect(glyphFor('chef-hat')).toBe('utensils')
    expect(glyphFor('GiftIcon')).toBe('gift')
    expect(glyphFor('quantum-flux')).toBeUndefined()
    expect(pictogram('quantum-flux', 0, 0, 28, 'Indigo', 'k')).toBeNull()
  })

  it('are a disc and white pencil strokes, thicker on big icons', () => {
    const small = pictogram('info', 10, 10, 28, 'Indigo', 'k')!
    expect(small[0]).toMatchObject({ kind: 'oval', fill: 'Indigo' })
    expect(small.slice(1).every((op) => op.kind === 'pencil' && op.color === 'White')).toBe(true)
    const big = pictogram('clock', 10, 10, 44, 'Indigo', 'k')!
    expect(big.filter((op) => op.kind === 'pencil').every((op) => op.kind === 'pencil' && op.stroke === 3)).toBe(true)
  })
})

describe('a component Brushfire does not know', () => {
  it('is drawn as a labelled box, never left out', () => {
    const node = {
      type: 'element',
      typeName: 'Sparkler',
      partial: false,
      props: { title: 'Bright', count: 3, on: true },
    } as unknown as ElementNode
    const env = {
      ui: newUiState(),
      streaming: false,
      pictures: new Map(),
      field: () => ({ value: undefined, set: () => {} }),
      act: async () => {},
      changed: () => {},
    }
    const d = paintNode(node, 20, 20, 400, env, 'k')
    expect(d.h).toBe(44)
    expect(texts(d.ops)).toEqual(['Sparkler: Bright · 3'])
  })
})
