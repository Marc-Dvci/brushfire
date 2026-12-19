import type { PaintColor } from './palette.js'

/**
 * One thing Paint is asked to do, in canvas pixels. Each kind maps to one of Paint's own tools:
 * rect and round use Rectangle and Rounded rectangle, oval uses Oval, line uses Line, text uses Text,
 * fill uses Fill (the bucket), pencil uses Pencil.
 */
export type Op =
  | {
      kind: 'rect' | 'round' | 'oval'
      x: number
      y: number
      w: number
      h: number
      outline?: PaintColor
      fill?: PaintColor
      stroke?: StrokeSize
      key: string
    }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: PaintColor; stroke: StrokeSize; key: string }
  | {
      kind: 'text'
      x: number
      y: number
      w: number
      text: string
      size: TextSize
      color: PaintColor
      bold?: boolean
      font?: Font
      key: string
    }
  | { kind: 'fill'; x: number; y: number; color: PaintColor; key: string }
  | { kind: 'pencil'; points: [number, number][]; color: PaintColor; stroke?: number; key: string }
  | { kind: 'shape'; name: PaintShape; x: number; y: number; w: number; h: number; fill?: PaintColor; outline?: PaintColor; key: string }
  | { kind: 'image'; x: number; y: number; w: number; h: number; file: string; key: string }

/** Paint's other shapes, by the names on Paint's Shapes gallery. */
export type PaintShape =
  | 'Heart'
  | 'Five-point star'
  | 'Four-point star'
  | 'Six-point star'
  | 'Lightning'
  | 'Right arrow'
  | 'Left arrow'
  | 'Up arrow'
  | 'Down arrow'
  | 'Triangle'
  | 'Right triangle'
  | 'Diamond'
  | 'Pentagon'
  | 'Hexagon'
  | 'Cloud callout'
  | 'Oval callout'
  | 'Rounded rectangular callout'

/** Paint's shapes and lines come in these widths only. */
export type StrokeSize = 1 | 3 | 5 | 8
/** Paint's text size list. */
export type TextSize = 8 | 9 | 10 | 11 | 12 | 14 | 16 | 18 | 20 | 22 | 24 | 26 | 28 | 36 | 48 | 72
export type Font = 'Segoe UI' | 'Consolas'

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

/** The area an op covers, for repainting and for keeping ops on the canvas. */
export function bounds(op: Op): Box {
  switch (op.kind) {
    case 'shape':
    case 'image':
      return { x: op.x - 2, y: op.y - 2, w: op.w + 4, h: op.h + 4 }
    case 'rect':
    case 'round':
    case 'oval': {
      const pad = Math.ceil((op.stroke ?? 1) / 2)
      return { x: op.x - pad, y: op.y - pad, w: op.w + 2 * pad, h: op.h + 2 * pad }
    }
    case 'line': {
      const pad = Math.ceil(op.stroke / 2) + 1
      const x = Math.min(op.x1, op.x2) - pad
      const y = Math.min(op.y1, op.y2) - pad
      return { x, y, w: Math.abs(op.x2 - op.x1) + 2 * pad, h: Math.abs(op.y2 - op.y1) + 2 * pad }
    }
    case 'text':
      return { x: op.x, y: op.y, w: op.w, h: lineHeight(op.size) }
    case 'fill':
      return { x: op.x, y: op.y, w: 1, h: 1 }
    case 'pencil': {
      // A pencil stroke covers its own pixels and half its width on each side.
      const pad = Math.floor((op.stroke ?? 1) / 2)
      const xs = op.points.map((p) => p[0])
      const ys = op.points.map((p) => p[1])
      const x = Math.min(...xs) - pad
      const y = Math.min(...ys) - pad
      return { x, y, w: Math.max(...xs) + pad - x + 1, h: Math.max(...ys) + pad - y + 1 }
    }
  }
}

export function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

export function union(boxes: Box[]): Box | null {
  if (boxes.length === 0) return null
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  const r = Math.max(...boxes.map((b) => b.x + b.w))
  const btm = Math.max(...boxes.map((b) => b.y + b.h))
  return { x, y, w: r - x, h: btm - y }
}

/** Measured in Paint 11.2609: the height of one line of Segoe UI text at each size, in pixels. */
const LINE_HEIGHTS: Record<TextSize, number> = {
  8: 15,
  9: 17,
  10: 18,
  11: 20,
  12: 23,
  14: 26,
  16: 30,
  18: 33,
  20: 37,
  22: 41,
  24: 44,
  26: 48,
  28: 50,
  36: 67,
  48: 89,
  72: 133,
}

export function lineHeight(size: TextSize): number {
  return LINE_HEIGHTS[size]
}

export const TEXT_SIZES = Object.keys(LINE_HEIGHTS).map(Number) as TextSize[]
