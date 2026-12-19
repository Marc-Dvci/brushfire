import { describe, expect, it } from 'vitest'
import { bounds, intersects, union, type Op } from '../src/paint/ops.js'
import { COLORS, hex, PALETTE, SERIES } from '../src/paint/palette.js'

describe('palette', () => {
  it("holds Paint's 20 swatches and nothing else", () => {
    expect(COLORS).toHaveLength(20)
    expect(hex('Indigo')).toBe('#3f48cc')
    expect(PALETTE.White).toEqual([255, 255, 255])
  })

  it('takes every chart colour from the palette', () => {
    for (const c of SERIES) expect(COLORS).toContain(c)
  })
})

describe('bounds', () => {
  it.each<[Op, { x: number; y: number; w: number; h: number }]>([
    [
      { kind: 'rect', key: 'k', x: 10, y: 20, w: 100, h: 50, outline: 'Black', stroke: 3 },
      { x: 8, y: 18, w: 104, h: 54 },
    ],
    [
      { kind: 'oval', key: 'k', x: 0, y: 0, w: 10, h: 10 },
      { x: -1, y: -1, w: 12, h: 12 },
    ],
    [
      { kind: 'line', key: 'k', x1: 50, y1: 10, x2: 10, y2: 30, color: 'Black', stroke: 1 },
      { x: 8, y: 8, w: 44, h: 24 },
    ],
    [
      { kind: 'text', key: 'k', x: 5, y: 6, w: 70, text: 'a', size: 14, color: 'Black' },
      { x: 5, y: 6, w: 70, h: 26 },
    ],
    [
      { kind: 'fill', key: 'k', x: 3, y: 4, color: 'Gold' },
      { x: 3, y: 4, w: 1, h: 1 },
    ],
    [
      {
        kind: 'pencil',
        key: 'k',
        points: [
          [1, 2],
          [5, 9],
        ],
        color: 'Black',
      },
      { x: 1, y: 2, w: 5, h: 8 },
    ],
    [
      { kind: 'shape', key: 'k', name: 'Heart', x: 10, y: 10, w: 20, h: 20, fill: 'Red' },
      { x: 8, y: 8, w: 24, h: 24 },
    ],
    [
      { kind: 'image', key: 'k', x: 10, y: 10, w: 20, h: 20, file: 'a.png' },
      { x: 8, y: 8, w: 24, h: 24 },
    ],
  ])('covers %j', (op, box) => {
    expect(bounds(op)).toEqual(box)
  })
})

describe('boxes', () => {
  it('tells touching boxes from apart ones', () => {
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true)
    expect(intersects({ x: 0, y: 0, w: 10, h: 10 }, { x: 10, y: 0, w: 10, h: 10 })).toBe(false)
  })

  it('joins boxes', () => {
    expect(union([])).toBeNull()
    expect(
      union([
        { x: 0, y: 0, w: 10, h: 10 },
        { x: 20, y: 5, w: 5, h: 20 },
      ]),
    ).toEqual({ x: 0, y: 0, w: 25, h: 25 })
  })
})
