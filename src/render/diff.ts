import type { Box, Op } from '../paint/ops.js'
import { bounds, intersects } from '../paint/ops.js'

/** What to do on the canvas to turn one painting into the next. */
export interface Repaint {
  /** White rectangles painted first, over what changed. */
  erase: Box[]
  /** Ops painted after, in their original order. */
  ops: Op[]
}

const PAD = 3

function byKey(ops: Op[]): Map<string, Op[]> {
  const map = new Map<string, Op[]>()
  for (const op of ops) {
    const list = map.get(op.key)
    if (list) list.push(op)
    else map.set(op.key, [op])
  }
  return map
}

function box(ops: Op[]): Box {
  const all = ops.map(bounds)
  const x = Math.min(...all.map((b) => b.x)) - PAD
  const y = Math.min(...all.map((b) => b.y)) - PAD
  const r = Math.max(...all.map((b) => b.x + b.w)) + PAD
  const btm = Math.max(...all.map((b) => b.y + b.h)) + PAD
  return { x, y, w: r - x, h: btm - y }
}

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h)

/** The box around two boxes, when it adds little to what they cover (two edges of a frame are not joined). */
function join(a: Box, b: Box): Box | null {
  if (!intersects(a, b)) return null
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const both: Box = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  const covered = area(a) + area(b) - Math.max(0, ox) * Math.max(0, oy)
  return area(both) - covered <= area(a) + area(b) ? both : null
}

/** Joins overlapping boxes where that erases little more, so most places are erased once. */
export function mergeBoxes(boxes: Box[]): Box[] {
  const out = boxes.map((b) => ({ ...b }))
  let changed = true
  while (changed) {
    changed = false
    outer: for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const both = join(out[i]!, out[j]!)
        if (both) {
          out[i] = both
          out.splice(j, 1)
          changed = true
          break outer
        }
      }
    }
  }
  return out
}

/** A component that pours the bucket (or pastes a picture) is only ever erased and drawn whole. */
function pours(ops: Op[]): boolean {
  return ops.some((op) => op.kind === 'fill' || op.kind === 'image')
}

/** The places an op paints: a bare outline paints only its four edges, anything else its box. */
function areas(op: Op): Box[] {
  const b = bounds(op)
  if (!outlineOnly(op)) return [padded(b)]
  const t = ((op as { stroke?: number }).stroke ?? 1) + 2 * PAD
  return [
    { x: b.x - PAD, y: b.y - PAD, w: b.w + 2 * PAD, h: t },
    { x: b.x - PAD, y: b.y + b.h + PAD - t, w: b.w + 2 * PAD, h: t },
    { x: b.x - PAD, y: b.y - PAD, w: t, h: b.h + 2 * PAD },
    { x: b.x + b.w + PAD - t, y: b.y - PAD, w: t, h: b.h + 2 * PAD },
  ]
}

/** The ops of one component that went away and the ones that came, compared as written. */
function changes(before: Op[], after: Op[]): { gone: Op[]; come: Op[] } {
  const left = new Map<string, number>()
  for (const op of before) left.set(JSON.stringify(op), (left.get(JSON.stringify(op)) ?? 0) + 1)
  const come: Op[] = []
  for (const op of after) {
    const k = JSON.stringify(op)
    const n = left.get(k) ?? 0
    if (n > 0) left.set(k, n - 1)
    else come.push(op)
  }
  const gone = before.filter((op) => {
    const k = JSON.stringify(op)
    const n = left.get(k) ?? 0
    if (n <= 0) return false
    left.set(k, n - 1)
    return true
  })
  return { gone, come }
}

/**
 * The least Paint has to redo. A component whose ops changed is erased where it was and where it will be, and drawn
 * again; a card that only moves its border erases just the border's edges, not everything inside it. Every component
 * the erased places touch is drawn again whole, and a component that pours the bucket is erased whole, so the bucket
 * is only ever poured inside its own closed outline.
 */
export function repaint(before: Op[], after: Op[], canvas: { w: number; h: number }): Repaint {
  const old = byKey(before)
  const now = byKey(after)
  const painted = before.map(bounds)
  const dirty: Box[] = []
  // New components over bare canvas: drawn, with nothing to erase first.
  const fresh = new Set<string>()
  for (const [key, ops] of now) {
    const prev = old.get(key)
    if (prev && JSON.stringify(prev) === JSON.stringify(ops)) continue
    if (!prev) {
      if (painted.some((b) => intersects(b, box(ops)))) dirty.push(box(ops))
      else fresh.add(key)
      continue
    }
    if (pours(prev) || pours(ops)) {
      dirty.push(box(prev), box(ops))
      continue
    }
    // A frame that only moves its border (a card growing or shrinking) is erased along its edges; any other change
    // erases the component where it was and where it will be.
    const { gone, come } = changes(prev, ops)
    if ([...gone, ...come].every(outlineOnly)) dirty.push(...gone.flatMap(areas), ...come.flatMap(areas))
    else dirty.push(box(prev), box(ops))
  }
  for (const [key, ops] of old) if (!now.has(key)) dirty.push(box(ops))
  if (dirty.length === 0) return { erase: [], ops: after.filter((op) => fresh.has(op.key)) }
  // Erasing stays 8 px inside the canvas: Paint's resize handles sit on its edge.
  const clamp = (b: Box): Box => {
    const x = Math.max(8, b.x)
    const y = Math.max(8, b.y)
    return { x, y, w: Math.min(canvas.w - 8, b.x + b.w) - x, h: Math.min(canvas.h - 8, b.y + b.h) - y }
  }
  let erase = mergeBoxes(dirty.map(clamp)).filter((b) => b.w > 0 && b.h > 0)
  // Every component the erased area touches is drawn again, whole. Its text and filled shapes are erased first
  // (typing text twice thickens it); its bare outlines are not (drawing an outline again changes nothing), and a
  // component that pours the bucket is erased whole, so the bucket always meets its own outline.
  let redraw = new Set<string>()
  for (let round = 0; round < 12; round++) {
    const touched = new Set<string>()
    for (const [key, ops] of now) {
      // The bucket's paint reaches anywhere inside its component, so such a component is as wide as its box.
      const hit = pours(ops) ? erase.some((e) => intersects(e, box(ops))) : ops.some((op) => erase.some((e) => touches(op, e)))
      if (hit) touched.add(key)
    }
    const grow: Box[] = [...erase]
    for (const key of touched) {
      const ops = now.get(key)!
      // What the component paints inside its outlines is cleared as one place.
      const inside = pours(ops) ? ops : ops.filter((op) => !outlineOnly(op))
      if (inside.length) grow.push(clamp(box(inside)))
    }
    const merged = mergeBoxes(grow).filter((b) => b.w > 0 && b.h > 0)
    const stable = touched.size === redraw.size && JSON.stringify(merged) === JSON.stringify(erase)
    redraw = touched
    erase = merged
    if (stable) break
  }
  return { erase, ops: after.filter((op) => redraw.has(op.key) || fresh.has(op.key)) }
}

function padded(b: Box): Box {
  return { x: b.x - PAD, y: b.y - PAD, w: b.w + 2 * PAD, h: b.h + 2 * PAD }
}

/** A shape with an outline and nothing inside. */
function outlineOnly(op: Op): boolean {
  return (op.kind === 'rect' || op.kind === 'round' || op.kind === 'oval') && !op.fill
}

/** Whether an op paints anything inside a box. A bare outline paints only its edges. */
export function touches(op: Op, area: Box): boolean {
  const b = bounds(op)
  if (!intersects(b, area)) return false
  if (!outlineOnly(op)) return true
  const t = (op.kind === 'line' ? 1 : (op as { stroke?: number }).stroke ?? 1) + 2
  const edges: Box[] = [
    { x: b.x, y: b.y, w: b.w, h: t },
    { x: b.x, y: b.y + b.h - t, w: b.w, h: t },
    { x: b.x, y: b.y, w: t, h: b.h },
    { x: b.x + b.w - t, y: b.y, w: t, h: b.h },
  ]
  return edges.some((e) => intersects(e, area))
}
