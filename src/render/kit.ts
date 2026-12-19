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

/** One line of text whose top-left is (x, y). The box is made wide enough for the line. */
export function line(key: string, x: number, y: number, w: number, text: string, style: TextStyle, align: 'left' | 'center' | 'right' = 'left'): Op {
  const need = textWidth(text, style.size, style.bold, style.font) + TEXT_SLACK
  return {
    kind: 'text',
    key,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(align === 'left' ? Math.max(w, need) : Math.max(w, need)),
    text,
    size: style.size,
    color: style.color,
    ...(style.bold ? { bold: true } : {}),
    ...(align !== 'left' ? { align } : {}),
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
export function label(key: string, x: number, y: number, w: number, text: string, style: TextStyle, align: 'left' | 'center' | 'right' = 'left'): Op {
  return line(key, x, y, w, fit(text, w, style.size, style.bold, style.font), style, align)
}

export function rect(key: string, x: number, y: number, w: number, h: number, outline?: PaintColor, fill?: PaintColor, stroke: StrokeSize = 1): Op {
  return { kind: 'rect', key, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ...(outline ? { outline, stroke } : {}), ...(fill ? { fill } : {}) }
}

export function round(key: string, x: number, y: number, w: number, h: number, outline?: PaintColor, fill?: PaintColor, stroke: StrokeSize = 1): Op {
  return { kind: 'round', key, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ...(outline ? { outline, stroke } : {}), ...(fill ? { fill } : {}) }
}

export function oval(key: string, x: number, y: number, w: number, h: number, outline?: PaintColor, fill?: PaintColor, stroke: StrokeSize = 1): Op {
  return { kind: 'oval', key, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ...(outline ? { outline, stroke } : {}), ...(fill ? { fill } : {}) }
}

export function seg(key: string, x1: number, y1: number, x2: number, y2: number, color: PaintColor, stroke: StrokeSize = 1): Op {
  return { kind: 'line', key, x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), color, stroke }
}

export function bucket(key: string, x: number, y: number, color: PaintColor): Op {
  return { kind: 'fill', key, x: Math.round(x), y: Math.round(y), color }
}

/** A tick, drawn with two lines. */
export function tick(key: string, x: number, y: number, size: number, color: PaintColor): Op[] {
  return [seg(key, x + size * 0.2, y + size * 0.52, x + size * 0.42, y + size * 0.74, color, 3), seg(key, x + size * 0.42, y + size * 0.74, x + size * 0.82, y + size * 0.28, color, 3)]
}

/** A small chevron pointing down (or right), drawn with two lines. */
export function chevron(key: string, cx: number, cy: number, color: PaintColor, dir: 'down' | 'right' | 'left' | 'up' = 'down', size = 6): Op[] {
  switch (dir) {
    case 'down':
      return [seg(key, cx - size, cy - size / 2, cx, cy + size / 2, color, 3), seg(key, cx, cy + size / 2, cx + size, cy - size / 2, color, 3)]
    case 'up':
      return [seg(key, cx - size, cy + size / 2, cx, cy - size / 2, color, 3), seg(key, cx, cy - size / 2, cx + size, cy + size / 2, color, 3)]
    case 'right':
      return [seg(key, cx - size / 2, cy - size, cx + size / 2, cy, color, 3), seg(key, cx + size / 2, cy, cx - size / 2, cy + size, color, 3)]
    case 'left':
      return [seg(key, cx + size / 2, cy - size, cx - size / 2, cy, color, 3), seg(key, cx - size / 2, cy, cx + size / 2, cy + size, color, 3)]
  }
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

export function merge(h: number, ...parts: Drawing[]): Drawing {
  return { h, ops: parts.flatMap((p) => p.ops), hits: parts.flatMap((p) => p.hits) }
}

export const EMPTY: Drawing = { h: 0, ops: [], hits: [] }
