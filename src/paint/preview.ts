import { createCanvas, loadImage, type SKRSContext2D } from '@napi-rs/canvas'
import { readFileSync } from 'node:fs'
import type { Op, PaintShape } from './ops.js'
import { lineHeight } from './ops.js'
import { PALETTE, hex } from './palette.js'
import { PX_PER_POINT } from '../layout/text.js'

/**
 * Draws a plan the way Paint will, on an in-memory canvas: the same shapes, text sizes and the bucket's flood fill.
 * Brushfire uses it to show a plan before Paint draws it (`--preview`), and the tests use it to check the plan's
 * pixels with no Paint at hand.
 */
export async function preview(ops: Op[], width: number, height: number): Promise<Buffer> {
  return (await render(ops, width, height)).toBuffer('image/png')
}

/** The picture's pixels, RGBA, row by row. */
export async function pixels(ops: Op[], width: number, height: number): Promise<Uint8ClampedArray> {
  return (await render(ops, width, height)).getContext('2d').getImageData(0, 0, width, height).data
}

async function render(ops: Op[], width: number, height: number) {
  const canvas = createCanvas(width, height)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  for (const op of ops) await draw(ctx, op, width, height)
  return canvas
}

/** Paint's rounded rectangle: its corner grows with the shape, up to about a quarter of the short side. */
export function cornerRadius(w: number, h: number): number {
  return Math.min(w, h) * 0.25
}

async function draw(ctx: SKRSContext2D, op: Op, width: number, height: number): Promise<void> {
  switch (op.kind) {
    case 'rect':
    case 'round':
    case 'oval': {
      ctx.beginPath()
      if (op.kind === 'rect') ctx.rect(op.x, op.y, op.w, op.h)
      else if (op.kind === 'round') ctx.roundRect(op.x, op.y, op.w, op.h, cornerRadius(op.w, op.h))
      else ctx.ellipse(op.x + op.w / 2, op.y + op.h / 2, op.w / 2, op.h / 2, 0, 0, 2 * Math.PI)
      if (op.fill) {
        ctx.fillStyle = hex(op.fill)
        ctx.fill()
      }
      if (op.outline) {
        ctx.strokeStyle = hex(op.outline)
        ctx.lineWidth = op.stroke ?? 1
        ctx.stroke()
      }
      return
    }
    case 'line':
      ctx.beginPath()
      ctx.moveTo(op.x1, op.y1)
      ctx.lineTo(op.x2, op.y2)
      ctx.strokeStyle = hex(op.color)
      ctx.lineWidth = op.stroke
      ctx.lineCap = 'round'
      ctx.stroke()
      return
    case 'text': {
      const family = op.font === 'Consolas' ? 'Consolas' : 'Segoe UI'
      ctx.font = `${op.bold ? '600 ' : ''}${op.size * PX_PER_POINT}px "${family}"`
      ctx.fillStyle = hex(op.color)
      ctx.textBaseline = 'alphabetic'
      const baseline = op.y + lineHeight(op.size) * 0.74
      ctx.textAlign = 'left'
      // Paint prints a text box's letters inside the box and nowhere else.
      ctx.save()
      ctx.beginPath()
      ctx.rect(op.x, op.y, op.w, lineHeight(op.size))
      ctx.clip()
      ctx.fillText(op.text, op.x, baseline)
      ctx.restore()
      return
    }
    case 'pencil':
      ctx.beginPath()
      op.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)))
      ctx.strokeStyle = hex(op.color)
      ctx.lineWidth = op.stroke ?? 1
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.stroke()
      return
    case 'fill':
      flood(ctx, Math.round(op.x), Math.round(op.y), PALETTE[op.color], width, height)
      return
    case 'shape':
      ctx.beginPath()
      shapePath(ctx, op.name, op.x, op.y, op.w, op.h)
      if (op.fill) {
        ctx.fillStyle = hex(op.fill)
        ctx.fill()
      }
      if (op.outline) {
        ctx.strokeStyle = hex(op.outline)
        ctx.stroke()
      }
      return
    case 'image': {
      const image = await loadImage(readFileSync(op.file))
      ctx.drawImage(image, op.x, op.y, op.w, op.h)
      return
    }
  }
}

/** Paint's bucket: pours over the pixels that share the clicked pixel's colour, within a small tolerance. */
export function flood(
  ctx: SKRSContext2D,
  x: number,
  y: number,
  rgb: readonly [number, number, number],
  width: number,
  height: number,
  tolerance = 40,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return
  const image = ctx.getImageData(0, 0, width, height)
  const d = image.data
  const at = (px: number, py: number) => (py * width + px) * 4
  const i0 = at(x, y)
  const seed = [d[i0]!, d[i0 + 1]!, d[i0 + 2]!]
  if (seed[0] === rgb[0] && seed[1] === rgb[1] && seed[2] === rgb[2]) return
  const near = (i: number) => Math.abs(d[i]! - seed[0]!) + Math.abs(d[i + 1]! - seed[1]!) + Math.abs(d[i + 2]! - seed[2]!) <= tolerance
  const seen = new Uint8Array(width * height)
  const stack = [x, y]
  while (stack.length) {
    const py = stack.pop()!
    const px = stack.pop()!
    if (px < 0 || py < 0 || px >= width || py >= height) continue
    const k = py * width + px
    if (seen[k]) continue
    seen[k] = 1
    const i = k * 4
    if (!near(i)) continue
    d[i] = rgb[0]
    d[i + 1] = rgb[1]
    d[i + 2] = rgb[2]
    d[i + 3] = 255
    stack.push(px + 1, py, px - 1, py, px, py + 1, px, py - 1)
  }
  ctx.putImageData(image, 0, 0)
}

function shapePath(ctx: SKRSContext2D, name: PaintShape, x: number, y: number, w: number, h: number): void {
  const poly = (pts: [number, number][]) =>
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(x + px * w, y + py * h) : ctx.lineTo(x + px * w, y + py * h)))
  const star = (n: number, inner: number) =>
    poly(
      Array.from({ length: 2 * n }, (_, i) => {
        const r = i % 2 === 0 ? 0.5 : 0.5 * inner
        const a = -Math.PI / 2 + (i * Math.PI) / n
        return [0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a)] as [number, number]
      }),
    )
  switch (name) {
    case 'Heart':
      ctx.moveTo(x + w / 2, y + h)
      ctx.bezierCurveTo(x - w * 0.3, y + h * 0.45, x + w * 0.1, y - h * 0.2, x + w / 2, y + h * 0.25)
      ctx.bezierCurveTo(x + w * 0.9, y - h * 0.2, x + w * 1.3, y + h * 0.45, x + w / 2, y + h)
      break
    case 'Five-point star':
      star(5, 0.4)
      break
    case 'Four-point star':
      star(4, 0.35)
      break
    case 'Six-point star':
      star(6, 0.55)
      break
    case 'Lightning':
      poly([
        [0.55, 0],
        [0.15, 0.55],
        [0.45, 0.55],
        [0.3, 1],
        [0.85, 0.4],
        [0.55, 0.4],
        [0.75, 0],
      ])
      break
    case 'Right arrow':
      poly([
        [0, 0.3],
        [0.55, 0.3],
        [0.55, 0],
        [1, 0.5],
        [0.55, 1],
        [0.55, 0.7],
        [0, 0.7],
      ])
      break
    case 'Left arrow':
      poly([
        [1, 0.3],
        [0.45, 0.3],
        [0.45, 0],
        [0, 0.5],
        [0.45, 1],
        [0.45, 0.7],
        [1, 0.7],
      ])
      break
    case 'Up arrow':
      poly([
        [0.3, 1],
        [0.3, 0.45],
        [0, 0.45],
        [0.5, 0],
        [1, 0.45],
        [0.7, 0.45],
        [0.7, 1],
      ])
      break
    case 'Down arrow':
      poly([
        [0.3, 0],
        [0.3, 0.55],
        [0, 0.55],
        [0.5, 1],
        [1, 0.55],
        [0.7, 0.55],
        [0.7, 0],
      ])
      break
    case 'Triangle':
      poly([
        [0.5, 0],
        [1, 1],
        [0, 1],
      ])
      break
    case 'Right triangle':
      poly([
        [0, 0],
        [1, 1],
        [0, 1],
      ])
      break
    case 'Diamond':
      poly([
        [0.5, 0],
        [1, 0.5],
        [0.5, 1],
        [0, 0.5],
      ])
      break
    case 'Pentagon':
      poly([
        [0.5, 0],
        [1, 0.38],
        [0.81, 1],
        [0.19, 1],
        [0, 0.38],
      ])
      break
    case 'Hexagon':
      poly([
        [0.25, 0],
        [0.75, 0],
        [1, 0.5],
        [0.75, 1],
        [0.25, 1],
        [0, 0.5],
      ])
      break
    default:
      ctx.roundRect(x, y, w, h * 0.8, Math.min(w, h) * 0.2)
      poly([
        [0.25, 0.8],
        [0.2, 1],
        [0.45, 0.8],
      ])
  }
  ctx.closePath()
}
