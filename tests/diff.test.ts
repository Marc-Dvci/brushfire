import { describe, expect, it } from 'vitest'
import type { Op } from '../src/paint/ops.js'
import { intersects } from '../src/paint/ops.js'
import { mergeBoxes, repaint, touches } from '../src/render/diff.js'

const canvas = { w: 1000, h: 600 }
const frame: Op = { kind: 'rect', key: 'card', x: 20, y: 20, w: 400, h: 300, outline: 'Light gray', stroke: 1 }
const title: Op = { kind: 'text', key: 'title', x: 40, y: 40, w: 200, text: 'Oven time: 4 h', size: 14, color: 'Black' }
const note: Op = { kind: 'text', key: 'note', x: 40, y: 200, w: 200, text: 'Rest 30 min', size: 14, color: 'Gray' }
const other: Op = { kind: 'text', key: 'other', x: 600, y: 40, w: 200, text: 'Elsewhere', size: 14, color: 'Black' }

describe('repaint', () => {
  it('does nothing when nothing changed', () => {
    expect(repaint([frame, title, note], [frame, title, note], canvas)).toEqual({ erase: [], ops: [] })
  })

  it('erases a changed text and types it again, leaving the rest alone', () => {
    const changed = { ...title, text: 'Oven time: 5 h' }
    const r = repaint([frame, title, note, other], [frame, changed, note, other], canvas)
    expect(r.ops.map((o) => o.key)).toContain('title')
    expect(r.ops.map((o) => o.key)).not.toContain('note')
    expect(r.ops.map((o) => o.key)).not.toContain('other')
    expect(r.erase.some((e) => intersects(e, { x: 40, y: 40, w: 10, h: 10 }))).toBe(true)
  })

  it('draws a frame the erased area crosses again, without erasing the whole frame', () => {
    const edgeText: Op = { kind: 'text', key: 'edge', x: 10, y: 100, w: 100, text: 'a', size: 14, color: 'Black' }
    const r = repaint([frame, edgeText], [frame, { ...edgeText, text: 'b' }], canvas)
    expect(r.ops.map((o) => o.key)).toEqual(['card', 'edge'])
    for (const e of r.erase) expect(e.w * e.h).toBeLessThan(400 * 300)
  })

  it('erases what was removed', () => {
    const r = repaint([title, note], [title], canvas)
    expect(r.erase.length).toBe(1)
    expect(r.ops).toEqual([])
  })

  it('erases a component that pours the bucket whole, and pours inside its outline again', () => {
    const pie: Op[] = [
      { kind: 'oval', key: 'pie', x: 100, y: 100, w: 200, h: 200, outline: 'Black', stroke: 1 },
      { kind: 'fill', key: 'pie', x: 200, y: 150, color: 'Indigo' },
    ]
    const label: Op = { kind: 'text', key: 'label', x: 150, y: 180, w: 60, text: '40%', size: 12, color: 'Black' }
    const r = repaint([...pie, label], [...pie, { ...label, text: '45%' }], canvas)
    expect(r.ops.filter((o) => o.key === 'pie')).toHaveLength(2)
    expect(r.erase.some((e) => e.x <= 100 && e.y <= 100 && e.x + e.w >= 300 && e.y + e.h >= 300)).toBe(true)
  })

  it('keeps every erase 8 px inside the canvas, clear of the resize handles', () => {
    const corner: Op = { kind: 'text', key: 'c', x: 0, y: 0, w: 2000, text: 'x', size: 14, color: 'Black' }
    const r = repaint([corner], [{ ...corner, text: 'y' }], canvas)
    for (const e of r.erase) {
      expect(e.x).toBeGreaterThanOrEqual(8)
      expect(e.y).toBeGreaterThanOrEqual(8)
      expect(e.x + e.w).toBeLessThanOrEqual(canvas.w - 8)
    }
  })
})

describe('touches', () => {
  it('counts only the edges of a bare outline', () => {
    expect(touches(frame, { x: 100, y: 100, w: 20, h: 20 })).toBe(false)
    expect(touches(frame, { x: 15, y: 100, w: 10, h: 20 })).toBe(true)
    expect(touches({ ...frame, fill: 'White' }, { x: 100, y: 100, w: 20, h: 20 })).toBe(true)
    expect(touches(frame, { x: 900, y: 500, w: 20, h: 20 })).toBe(false)
  })
})

describe('mergeBoxes', () => {
  it('joins overlapping boxes and keeps apart ones apart', () => {
    const merged = mergeBoxes([
      { x: 0, y: 0, w: 10, h: 10 },
      { x: 5, y: 5, w: 10, h: 10 },
      { x: 100, y: 100, w: 5, h: 5 },
    ])
    expect(merged).toEqual([
      { x: 0, y: 0, w: 15, h: 15 },
      { x: 100, y: 100, w: 5, h: 5 },
    ])
  })
})
