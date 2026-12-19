import { fit, textWidth, wrap } from '../layout/text.js'
import type { Font, Op, StrokeSize, TextSize } from '../paint/ops.js'
import { lineHeight } from '../paint/ops.js'
import type { PaintColor } from '../paint/palette.js'
import type { Drawing, Hit } from './env.js'

/** Room Paint's text box needs beyond the ink, so a line never wraps inside the box. */
export const TEXT_SLACK = 24

export interface TextStyle {
  size: TextSize
  color: PaintColor
  bold?: boolean
  font?: Font
}

/**
 * One line of text whose top-left is (x, y), in a box `w` wide. Centred and right-aligned text is placed here, from
 * the measured font widths, and typed left-aligned: Paint centres a line in the box it first opens (about ten
 * characters wide, whatever the width asked for), so its own alignment would put short text in the wrong place.
 */
export function line(
  key: string,
  x: number,
  y: number,
  w: number,
  text: string,
  style: TextStyle,
  align: 'left' | 'center' | 'right' = 'left',
): Op {
  const ink = textWidth(text, style.size, style.bold, style.font)
  const left = align === 'center' ? x + (w - ink) / 2 : align === 'right' ? x + w - ink : x
  return {
    kind: 'text',
    key,
    x: Math.round(left),
    y: Math.round(y),
    w: Math.round(align === 'left' ? Math.max(w, ink + TEXT_SLACK) : ink + TEXT_SLACK),
    text,
    size: style.size,
    color: style.color,
    ...(style.bold ? { bold: true } : {}),
    ...(style.font && style.font !== 'Segoe UI' ? { font: style.font } : {}),
  }
}

/** Wrapped text, one op per line, with at most `maxLines` lines (the last one ends with an ellipsis). */
export function paragraph(
  key: string,
  x: number,
  y: number,
  w: number,
  text: string,
  style: TextStyle,
  maxLines = 12,
  align: 'left' | 'center' | 'right' = 'left',
): Drawing {
  let lines = wrap(text, w, style.size, style.bold, style.font)
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines)
    lines[maxLines - 1] = fit(lines[maxLines - 1] + '…', w, style.size, style.bold, style.font)
  }
  const lh = lineHeight(style.size)
  const ops: Op[] = []
  lines.forEach((l, i) => {
    if (l.trim()) ops.push(line(key, x, y + i * lh, w, l, style, align))
  })
  return { h: lines.length * lh, ops, hits: [] }
}

/** A single line cut to the width, with an ellipsis when cut. */
export function label(
  key: string,
  x: number,
  y: number,
  w: number,
  text: string,
  style: TextStyle,
  align: 'left' | 'center' | 'right' = 'left',
): Op {
  return line(key, x, y, w, fit(text, w, style.size, style.bold, style.font), style, align)
}

export function rect(
  key: string,
  x: number,
  y: number,
  w: number,
  h: number,
  outline?: PaintColor,
  fill?: PaintColor,
  stroke: StrokeSize = 1,
): Op {
  return {
    kind: 'rect',
    key,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    ...(outline ? { outline, stroke } : {}),
    ...(fill ? { fill } : {}),
  }
}

export function round(
  key: string,
  x: number,
  y: number,
  w: number,
  h: number,
  outline?: PaintColor,
  fill?: PaintColor,
  stroke: StrokeSize = 1,
): Op {
  return {
    kind: 'round',
    key,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    ...(outline ? { outline, stroke } : {}),
    ...(fill ? { fill } : {}),
  }
}

export function oval(
  key: string,
  x: number,
  y: number,
  w: number,
  h: number,
  outline?: PaintColor,
  fill?: PaintColor,
  stroke: StrokeSize = 1,
): Op {
  return {
    kind: 'oval',
    key,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    ...(outline ? { outline, stroke } : {}),
    ...(fill ? { fill } : {}),
  }
}

export function seg(key: string, x1: number, y1: number, x2: number, y2: number, color: PaintColor, stroke: StrokeSize = 1): Op {
  return { kind: 'line', key, x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), color, stroke }
}

export function bucket(key: string, x: number, y: number, color: PaintColor): Op {
  return { kind: 'fill', key, x: Math.round(x), y: Math.round(y), color }
}

/**
 * A small mark drawn in one pencil stroke through the points. Small marks are the pencil's: one stroke with no
 * shape to set down, about ten times faster than lines with the Line tool.
 */
export function mark(key: string, points: [number, number][], color: PaintColor, stroke = 1): Op {
  return {
    kind: 'pencil',
    key,
    points: points.map(([px, py]) => [Math.round(px), Math.round(py)] as [number, number]),
    color,
    ...(stroke !== 1 ? { stroke } : {}),
  }
}

/** A tick, in one pencil stroke. */
export function tick(key: string, x: number, y: number, size: number, color: PaintColor): Op[] {
  return [
    mark(
      key,
      [
        [x + size * 0.22, y + size * 0.52],
        [x + size * 0.42, y + size * 0.72],
        [x + size * 0.8, y + size * 0.3],
      ],
      color,
      3,
    ),
  ]
}

/** A small chevron, in one pencil stroke. */
export function chevron(
  key: string,
  cx: number,
  cy: number,
  color: PaintColor,
  dir: 'down' | 'right' | 'left' | 'up' = 'down',
  size = 6,
): Op[] {
  const s = size
  const points: Record<typeof dir, [number, number][]> = {
    down: [
      [cx - s, cy - s / 2],
      [cx, cy + s / 2],
      [cx + s, cy - s / 2],
    ],
    up: [
      [cx - s, cy + s / 2],
      [cx, cy - s / 2],
      [cx + s, cy + s / 2],
    ],
    right: [
      [cx - s / 2, cy - s],
      [cx + s / 2, cy],
      [cx - s / 2, cy + s],
    ],
    left: [
      [cx + s / 2, cy - s],
      [cx - s / 2, cy],
      [cx + s / 2, cy + s],
    ],
  }
  return [mark(key, points[dir], color, 3)]
}

/** Stacks drawings top to bottom from y, with a gap. Returns the combined drawing. */
export function column(parts: ((y: number) => Drawing)[], y: number, gap: number): Drawing {
  const ops: Op[] = []
  const hits: Hit[] = []
  let cursor = y
  let first = true
  for (const part of parts) {
    if (!first) cursor += gap
    const d = part(cursor)
    if (d.h === 0 && d.ops.length === 0) {
      if (!first) cursor -= gap
      continue
    }
    first = false
    ops.push(...d.ops)
    hits.push(...d.hits)
    cursor += d.h
  }
  return { h: cursor - y, ops, hits }
}

export const EMPTY: Drawing = { h: 0, ops: [], hits: [] }
