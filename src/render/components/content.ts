import type { ElementNode } from '@openuidev/lang-core'
import { fit, textWidth } from '../../layout/text.js'
import type { Op, PaintShape, TextSize } from '../../paint/ops.js'
import { lineHeight } from '../../paint/ops.js'
import type { PaintColor } from '../../paint/palette.js'
import type { Drawing, Env, Hit, Painter } from '../env.js'
import { children, isElement, num, str, THEME, TONES } from '../env.js'
import { bucket, column, EMPTY, label, line, oval, paragraph, rect, round, seg } from '../kit.js'
import { childKey, paintNode, register } from '../registry.js'

const TEXT_SIZES: Record<string, { size: TextSize; bold: boolean }> = {
  small: { size: 12, bold: false },
  default: { size: 14, bold: false },
  large: { size: 18, bold: false },
  'small-heavy': { size: 12, bold: true },
  'large-heavy': { size: 24, bold: true },
}

const TextContent: Painter = (node, x, y, w, _env, key) => {
  const style = TEXT_SIZES[str(node.props.size, 'default')] ?? TEXT_SIZES.default!
  return paragraph(key, x, y, w, str(node.props.text), { size: style.size, bold: style.bold, color: THEME.text })
}

const CardHeader: Painter = (node, x, y, w, _env, key) =>
  column(
    [
      (cy) => (node.props.title ? paragraph(key, x, cy, w, str(node.props.title), { size: 20, bold: true, color: THEME.text }, 3) : EMPTY),
      (cy) => (node.props.subtitle ? paragraph(key, x, cy, w, str(node.props.subtitle), { size: 14, color: THEME.muted }, 3) : EMPTY),
    ],
    y,
    2,
  )

const InlineHeader: Painter = (node, x, y, w, _env, key) =>
  column(
    [
      (cy) => paragraph(key, x, cy, w, str(node.props.heading), { size: 18, bold: true, color: THEME.text }, 2),
      (cy) => (node.props.description ? paragraph(key, x, cy, w, str(node.props.description), { size: 14, color: THEME.muted }, 3) : EMPTY),
    ],
    y,
    2,
  )

const Label: Painter = (node, x, y, w, _env, key) => paragraph(key, x, y, w, str(node.props.text), { size: 12, bold: true, color: THEME.text }, 2)

const Separator: Painter = (node, x, y, w, _env, key) => {
  if (node.props.orientation === 'vertical') return { h: 24, ops: [seg(key, x + w / 2, y, x + w / 2, y + 24, THEME.border)], hits: [] }
  return { h: 9, ops: [seg(key, x, y + 4, x + w, y + 4, THEME.border)], hits: [] }
}

/** Callout and TextCallout: a tinted panel with a coloured bar on its left edge. */
function callout(variant: string, title: string, description: string, x: number, y: number, w: number, key: string): Drawing {
  const tone = TONES[variant] ?? TONES.neutral!
  const pad = 14
  const inner = column(
    [
      (cy) => (title ? paragraph(key, x + pad + 8, cy, w - 2 * pad - 8, title, { size: 14, bold: true, color: tone.text }, 2) : EMPTY),
      (cy) => (description ? paragraph(key, x + pad + 8, cy, w - 2 * pad - 8, description, { size: 14, color: tone.text }, 6) : EMPTY),
    ],
    y + pad,
    2,
  )
  const h = inner.h + 2 * pad
  const frame: Op[] =
    variant === 'neutral' ? [rect(key, x, y, w, h, THEME.border)] : [rect(key, x, y, w, h, undefined, tone.fill)]
  return { h, ops: [...frame, rect(key, x, y, 6, h, undefined, tone.accent), ...inner.ops], hits: [] }
}

const Callout: Painter = (node, x, y, w, env, key) => {
  if (node.props.visible !== undefined) {
    const visible = env.field<boolean>('visible', 'Callout', node.props.visible)
    if (visible.value === false) return EMPTY
  }
  return callout(str(node.props.variant, 'info'), str(node.props.title), str(node.props.description), x, y, w, key)
}

const TextCallout: Painter = (node, x, y, w, _env, key) =>
  callout(str(node.props.variant, 'neutral'), str(node.props.title), str(node.props.description), x, y, w, key)

const CodeBlock: Painter = (node, x, y, w, _env, key) => {
  const code = str(node.props.codeString)
  const lines = code.replace(/\t/g, '  ').split('\n').slice(0, 18)
  const lh = lineHeight(12)
  const pad = 12
  const head = 22
  const h = head + lines.length * lh + 2 * pad
  const ops: Op[] = [rect(key, x, y, w, h, THEME.border), rect(key, x, y, 6, h, undefined, 'Blue-gray')]
  ops.push(label(key, x + pad + 6, y + 6, w - 2 * pad, str(node.props.language, 'code'), { size: 10, bold: true, color: THEME.muted }))
  lines.forEach((l, i) => {
    if (l.trim()) ops.push(label(key, x + pad + 6, y + head + pad + i * lh, w - 2 * pad - 6, l, { size: 12, color: THEME.text, font: 'Consolas' }))
  })
  return { h, ops, hits: [] }
}

/** Markdown as Paint can type it: headings, bullets, numbered lines and paragraphs, with the marks taken out. */
const MarkDownRenderer: Painter = (node, x, y, w, _env, key) => {
  const blocks = markdownBlocks(str(node.props.textMarkdown))
  const framed = node.props.variant === 'card' || node.props.variant === 'sunk'
  const pad = framed ? 16 : 0
  const body = column(
    blocks.map((b) => (cy: number) => {
      if (b.kind === 'heading') return paragraph(key, x + pad, cy, w - 2 * pad, b.text, { size: b.level <= 1 ? 20 : b.level === 2 ? 18 : 16, bold: true, color: THEME.text }, 3)
      if (b.kind === 'bullet' || b.kind === 'number') {
        const mark = b.kind === 'bullet' ? '•' : `${b.n}.`
        const indent = 22 + b.depth * 18
        const p = paragraph(key, x + pad + indent, cy, w - 2 * pad - indent, b.text, { size: 14, color: THEME.text }, 6)
        return { ...p, ops: [line(key, x + pad + b.depth * 18 + 2, cy, 20, mark, { size: 14, color: THEME.accent, bold: true }), ...p.ops] }
      }
      if (b.kind === 'rule') return { h: 9, ops: [seg(key, x + pad, cy + 4, x + w - pad, cy + 4, THEME.border)], hits: [] }
      return paragraph(key, x + pad, cy, w - 2 * pad, b.text, { size: 14, color: THEME.text }, 12)
    }),
    y + pad,
    8,
  )
  const h = body.h + 2 * pad
  return framed ? { h, ops: [rect(key, x, y, w, h, THEME.border), ...body.ops], hits: [] } : body
}

export type MdBlock =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'bullet'; depth: number; text: string }
  | { kind: 'number'; depth: number; n: number; text: string }
  | { kind: 'rule' }
  | { kind: 'text'; text: string }

export function plainMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~(.+?)~~/g, '$1')
}

export function markdownBlocks(md: string): MdBlock[] {
  const blocks: MdBlock[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) blocks.push({ kind: 'text', text: plainMarkdown(para.join(' ')) })
    para = []
  }
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const lineText = raw.replace(/\s+$/, '')
    const depth = Math.floor((lineText.match(/^\s*/)?.[0].length ?? 0) / 2)
    const t = lineText.trim()
    let m: RegExpMatchArray | null
    if (!t) {
      flush()
    } else if ((m = t.match(/^(#{1,6})\s+(.*)$/))) {
      flush()
      blocks.push({ kind: 'heading', level: m[1]!.length, text: plainMarkdown(m[2]!) })
    } else if (/^([-*_])\1{2,}$/.test(t)) {
      flush()
      blocks.push({ kind: 'rule' })
    } else if ((m = t.match(/^[-*+]\s+(.*)$/))) {
      flush()
      blocks.push({ kind: 'bullet', depth, text: plainMarkdown(m[1]!.replace(/^\[[ xX]\]\s*/, '')) })
    } else if ((m = t.match(/^(\d+)[.)]\s+(.*)$/))) {
      flush()
      blocks.push({ kind: 'number', depth, n: Number(m[1]), text: plainMarkdown(m[2]!) })
    } else if (t.startsWith('|')) {
      flush()
      if (!/^\|[\s:|-]+\|?$/.test(t)) blocks.push({ kind: 'text', text: plainMarkdown(t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).join('   ')) })
    } else if (t.startsWith('>')) {
      flush()
      blocks.push({ kind: 'text', text: plainMarkdown(t.replace(/^>\s?/, '')) })
    } else {
      para.push(t)
    }
  }
  flush()
  return blocks
}

const TAG_TONES: Record<string, { fill: PaintColor; text: PaintColor }> = {
  neutral: { fill: 'Light gray', text: 'Black' },
  info: { fill: 'Light turquoise', text: 'Black' },
  success: { fill: 'Lime', text: 'Black' },
  warning: { fill: 'Gold', text: 'Black' },
  danger: { fill: 'Rose', text: 'Black' },
}

const TAG_SIZES: Record<string, { size: TextSize; h: number; pad: number }> = {
  sm: { size: 10, h: 24, pad: 10 },
  md: { size: 12, h: 28, pad: 12 },
  lg: { size: 14, h: 34, pad: 14 },
}

export function tagWidth(text: string, size = 'md'): number {
  const s = TAG_SIZES[size] ?? TAG_SIZES.md!
  return Math.ceil(textWidth(text, s.size, true)) + 2 * s.pad
}

export function tag(text: string, variant: string, size: string, x: number, y: number, key: string, maxW = 400): Drawing {
  const s = TAG_SIZES[size] ?? TAG_SIZES.md!
  const tone = TAG_TONES[variant] ?? TAG_TONES.neutral!
  const w = Math.min(tagWidth(text, size), maxW)
  const ty = y + (s.h - lineHeight(s.size)) / 2
  return {
    h: s.h,
    w,
    ops: [round(key, x, y, w, s.h, undefined, tone.fill), label(key, x + s.pad, ty, w - 2 * s.pad + 4, text, { size: s.size, bold: true, color: tone.text })],
    hits: [],
  }
}

/** Lays out small things in rows, wrapping when a row is full. */
export function flowRow(items: { w: number; draw: (x: number, y: number) => Drawing }[], x: number, y: number, w: number, gap = 8): Drawing {
  const ops: Op[] = []
  const hits: Hit[] = []
  let cx = x
  let cy = y
  let rowH = 0
  for (const item of items) {
    if (cx > x && cx + item.w > x + w) {
      cx = x
      cy += rowH + gap
      rowH = 0
    }
    const d = item.draw(cx, cy)
    ops.push(...d.ops)
    hits.push(...d.hits)
    rowH = Math.max(rowH, d.h)
    cx += Math.min(item.w, w) + gap
  }
  return { h: items.length ? cy - y + rowH : 0, ops, hits }
}

const Tag: Painter = (node, x, y, w, _env, key) => tag(str(node.props.text), str(node.props.variant, 'neutral'), str(node.props.size, 'md'), x, y, key, w)

const TagBlock: Painter = (node, x, y, w, _env, key) => {
  const size = str(node.props.size, 'md')
  const tags = (Array.isArray(node.props.tags) ? node.props.tags : []).map((t) => str(t))
  return flowRow(
    tags.map((t, i) => ({ w: Math.min(tagWidth(t, size), w), draw: (tx: number, ty: number) => tag(t, 'neutral', size, tx, ty, `${key}/${i}`, w) })),
    x,
    y,
    w,
  )
}

/** Icons by their usual names, drawn with Paint's own shapes where Paint has one. */
const ICON_SHAPES: Record<string, PaintShape> = {
  heart: 'Heart',
  star: 'Five-point star',
  sparkles: 'Four-point star',
  sparkle: 'Four-point star',
  zap: 'Lightning',
  bolt: 'Lightning',
  flash: 'Lightning',
  'arrow-right': 'Right arrow',
  'arrow-left': 'Left arrow',
  'arrow-up': 'Up arrow',
  'arrow-down': 'Down arrow',
  'trending-up': 'Up arrow',
  'trending-down': 'Down arrow',
  triangle: 'Triangle',
  'alert-triangle': 'Triangle',
  diamond: 'Diamond',
  hexagon: 'Hexagon',
  pentagon: 'Pentagon',
  cloud: 'Cloud callout',
  'message-circle': 'Oval callout',
  'message-square': 'Rounded rectangular callout',
}

export function icon(name: string, x: number, y: number, size: number, color: PaintColor, key: string): Op[] {
  const n = name.toLowerCase().replace(/^lucide[-:]/, '').replace(/icon$/, '')
  const shape = ICON_SHAPES[n]
  if (shape) return [{ kind: 'shape', key, name: shape, x, y, w: size, h: size, fill: color }]
  if (n === 'check' || n === 'check-circle' || n === 'circle-check')
    return [oval(key, x, y, size, size, undefined, color), seg(key, x + size * 0.25, y + size * 0.52, x + size * 0.44, y + size * 0.7, 'White', 3), seg(key, x + size * 0.44, y + size * 0.7, x + size * 0.76, y + size * 0.32, 'White', 3)]
  if (n === 'x' || n === 'close' || n === 'x-circle')
    return [seg(key, x + 3, y + 3, x + size - 3, y + size - 3, color, 3), seg(key, x + size - 3, y + 3, x + 3, y + size - 3, color, 3)]
  if (n === 'plus') return [seg(key, x + size / 2, y + 2, x + size / 2, y + size - 2, color, 3), seg(key, x + 2, y + size / 2, x + size - 2, y + size / 2, color, 3)]
  if (n === 'minus') return [seg(key, x + 2, y + size / 2, x + size - 2, y + size / 2, color, 3)]
  if (n === 'circle' || n === 'dot') return [oval(key, x, y, size, size, undefined, color)]
  if (n === 'square') return [rect(key, x, y, size, size, undefined, color)]
  // Any other icon: a disc with the name's first letter.
  const letter = (n.replace(/[^a-z0-9]/g, '')[0] ?? '?').toUpperCase()
  const ts: TextSize = size >= 32 ? 16 : size >= 24 ? 12 : 10
  return [oval(key, x, y, size, size, undefined, color), line(key, x, y + (size - lineHeight(ts)) / 2, size, letter, { size: ts, bold: true, color: 'White' }, 'center')]
}

const Icon: Painter = (node, x, y, _w, _env, key) => ({ h: 28, w: 28, ops: icon(str(node.props.name), x, y, 28, THEME.accent, key), hits: [] })

const ICON_TONES: Record<string, PaintColor> = { neutral: 'Gray', info: 'Turquoise', success: 'Green', warning: 'Orange', danger: 'Red', inverted: 'Black', filled: 'Indigo', soft: 'Lavender' }
const ICON_SIZES: Record<string, number> = { xs: 16, s: 20, sm: 20, m: 28, md: 28, l: 36, lg: 36, xl: 44 }

const IconText: Painter = (node, x, y, w, _env, key) => {
  const size = ICON_SIZES[str(node.props.iconSize, 'm')] ?? 28
  const iconNode = isElement(node.props.icon) ? str(node.props.icon.props.name) : str(node.props.icon)
  const tone = ICON_TONES[str(node.props.iconVariant, 'filled')] ?? THEME.accent
  const vertical = node.props.layout === 'vertical'
  const tx = vertical ? x : x + size + 12
  const tw = vertical ? w : w - size - 12
  const text = column(
    [
      (cy) => paragraph(key, tx, cy, tw, str(node.props.title), { size: 14, bold: node.props.bold !== false, color: THEME.text }, 2),
      (cy) => (node.props.subtitle ? paragraph(key, tx, cy, tw, str(node.props.subtitle), { size: 12, color: THEME.muted }, 2) : EMPTY),
    ],
    vertical ? y + size + 8 : y,
    0,
  )
  return { h: Math.max(vertical ? size + 8 + text.h : text.h, size), ops: [...icon(iconNode, x, y, size, tone, key), ...text.ops], hits: [] }
}

/** A picture: the fetched image when there is one, else a little landscape doodle with the alt text under it. */
export function picture(src: string, alt: string, x: number, y: number, w: number, h: number, env: Env, key: string): Drawing {
  const file = env.pictures.get(src)
  if (file) return { h, ops: [{ kind: 'image', key, x, y, w, h, file }], hits: [] }
  const ops: Op[] = [rect(key, x, y, w, h, THEME.border, 'Light turquoise')]
  const sun = Math.min(w, h) * 0.18
  ops.push(oval(key, x + w * 0.72, y + h * 0.14, sun, sun, undefined, 'Gold'))
  const base = y + h - 1
  ops.push(seg(key, x + 1, base - h * 0.18, x + w * 0.32, y + h * 0.42, 'Green', 3))
  ops.push(seg(key, x + w * 0.32, y + h * 0.42, x + w * 0.55, base - h * 0.2, 'Green', 3))
  ops.push(seg(key, x + w * 0.55, base - h * 0.2, x + w * 0.74, y + h * 0.55, 'Green', 3))
  ops.push(seg(key, x + w * 0.74, y + h * 0.55, x + w - 2, base - h * 0.12, 'Green', 3))
  ops.push(bucket(key, x + w * 0.32, base - 4, 'Lime'))
  if (alt) ops.push(label(key, x + 8, base - lineHeight(12) - 4, w - 16, alt, { size: 12, bold: true, color: 'Black' }))
  return { h, ops, hits: [] }
}

const Image: Painter = (node, x, y, w, env, key) => {
  const pw = Math.min(w, 420)
  return picture(str(node.props.src), str(node.props.alt), x, y, pw, Math.round(pw * 0.6), env, key)
}

const ImageBlock: Painter = (node, x, y, w, env, key) => picture(str(node.props.src), str(node.props.alt), x, y, w, Math.round(Math.min(w * 0.56, 320)), env, key)

const ImageGallery: Painter = (node, x, y, w, env, key) => {
  const images = Array.isArray(node.props.images) ? (node.props.images as Record<string, unknown>[]) : []
  const cols = w > 600 ? 3 : 2
  const cw = (w - (cols - 1) * 10) / cols
  const ch = Math.round(cw * 0.66)
  const ops: Op[] = []
  images.slice(0, 9).forEach((img, i) => {
    const d = picture(str(img.src), str(img.alt ?? img.details), x + (i % cols) * (cw + 10), y + Math.floor(i / cols) * (ch + 10), cw, ch, env, `${key}/${i}`)
    ops.push(...d.ops)
  })
  const rows = Math.ceil(Math.min(images.length, 9) / cols)
  return { h: rows ? rows * ch + (rows - 1) * 10 : 0, ops, hits: [] }
}

function textValue(node: ElementNode, x: number, y: number, w: number, key: string, bold: boolean): Drawing {
  const sizes: Record<string, TextSize> = { xs: 12, sm: 14, md: 18, lg: 24 }
  const size = sizes[str(node.props.size, 'md')] ?? 18
  const number = node.props.variant === 'number'
  const subColor: PaintColor = node.props.subtextVariant === 'metric' ? 'Green' : THEME.muted
  return column(
    [
      (cy) => paragraph(key, x, cy, w, str(node.props.value), { size, bold: bold || number, color: THEME.text }, 3),
      (cy) => (node.props.subtext ? paragraph(key, x, cy, w, str(node.props.subtext), { size: 12, color: subColor }, 2) : EMPTY),
    ],
    y,
    2,
  )
}

const Text: Painter = (node, x, y, w, _env, key) => textValue(node, x, y, w, key, false)
const BoldText: Painter = (node, x, y, w, _env, key) => textValue(node, x, y, w, key, true)

function trend(t: unknown, x: number, y: number, key: string): { w: number; ops: Op[] } {
  if (!t || typeof t !== 'object') return { w: 0, ops: [] }
  const { direction, value } = t as { direction?: string; value?: unknown }
  const up = direction !== 'down'
  const color: PaintColor = up ? 'Green' : 'Red'
  const text = `${num(value)}%`
  return {
    w: 26 + textWidth(text, 14, true) + 8,
    ops: [{ kind: 'shape', key, name: up ? 'Up arrow' : 'Down arrow', x, y: y + 4, w: 18, h: 20, fill: color }, line(key, x + 22, y + 2, 80, text, { size: 14, bold: true, color })],
  }
}

const MetricIndicatorInline: Painter = (node, x, y, w, _env, key) => {
  const value = str(node.props.value)
  const vw = textWidth(value, 28, true)
  const t = trend(node.props.trend, x + vw + 16, y + 10, key)
  const ops: Op[] = [line(key, x, y, vw, value, { size: 28, bold: true, color: THEME.text }), ...t.ops]
  let h = lineHeight(28)
  if (node.props.subtext) {
    const sub = paragraph(key, x, y + h, w, str(node.props.subtext), { size: 12, color: THEME.muted }, 2)
    ops.push(...sub.ops)
    h += sub.h
  }
  return { h, ops, hits: [] }
}

const MetricIndicatorWithStrikethrough: Painter = (node, x, y, w, _env, key) => {
  const value = str(node.props.value)
  const prev = str(node.props.previousValue)
  const vw = textWidth(value, 28, true)
  const ops: Op[] = [line(key, x, y, vw, value, { size: 28, bold: true, color: THEME.text })]
  let cx = x + vw + 16
  if (prev) {
    const pw = textWidth(prev, 16)
    ops.push(line(key, cx, y + 12, pw, prev, { size: 16, color: THEME.muted }), seg(key, cx + 2, y + 12 + lineHeight(16) / 2 + 1, cx + pw + 6, y + 12 + lineHeight(16) / 2 + 1, THEME.muted, 1))
    cx += pw + 18
  }
  ops.push(...trend(node.props.trend, cx, y + 10, key).ops)
  let h = lineHeight(28)
  if (node.props.subtext) {
    const sub = paragraph(key, x, y + h, w, str(node.props.subtext), { size: 12, color: THEME.muted }, 2)
    ops.push(...sub.ops)
    h += sub.h
  }
  return { h, ops, hits: [] }
}

const EntityList: Painter = (node, x, y, w, _env, key) => {
  type Row = { left?: unknown; right?: unknown; rightVariant?: string }
  const small = node.props.size === 'small'
  const size: TextSize = small ? 12 : 14
  const rowH = lineHeight(size) + (small ? 10 : 14)
  const rows: (Row & { bold?: boolean })[] = []
  if (node.props.header) rows.push({ ...(node.props.header as Row), bold: true })
  for (const r of Array.isArray(node.props.rows) ? (node.props.rows as Row[]) : []) rows.push(r)
  if (node.props.footer) rows.push({ ...(node.props.footer as Row), bold: true })
  const ops: Op[] = []
  rows.forEach((r, i) => {
    const ry = y + i * rowH
    const right = str(r.right)
    const rw = Math.min(textWidth(right, size, r.bold) + 4, w / 2)
    ops.push(label(key, x, ry + 7, w - rw - 16, str(r.left), { size, bold: r.bold, color: THEME.text }))
    ops.push(label(key, x + w - rw - 4, ry + 7, rw + 4, right, { size, bold: r.bold || r.rightVariant === 'number', color: THEME.text }, 'right'))
    if (i < rows.length - 1) ops.push(seg(key, x, ry + rowH, x + w, ry + rowH, THEME.border))
  })
  return { h: rows.length * rowH, ops, hits: [] }
}

const ListBlock: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const numbered = node.props.variant !== 'image'
  const small = node.props.size === 'small'
  return column(
    items.map((item, i) => (cy: number) => {
      const k = childKey(item, key, i)
      const marker = small ? 24 : 30
      const ops: Op[] = []
      if (numbered) {
        ops.push(oval(k, x, cy + 2, marker, marker, undefined, THEME.soft))
        ops.push(line(k, x, cy + 2 + (marker - lineHeight(12)) / 2, marker, String(i + 1), { size: 12, bold: true, color: THEME.accent }, 'center'))
      } else {
        ops.push(...picture('', '', x, cy, marker + 10, marker + 10, env, k).ops)
      }
      const tx = x + marker + (numbered ? 12 : 22)
      const action = item.props.actionLabel ? str(item.props.actionLabel) : ''
      const aw = action ? textWidth(action, 12, true) + 28 : 0
      const text = column(
        [
          (ty) => paragraph(k, tx, ty, w - (tx - x) - aw - 8, str(item.props.title), { size: small ? 12 : 14, bold: true, color: THEME.text }, 2),
          (ty) => (item.props.subtitle ? paragraph(k, tx, ty, w - (tx - x) - aw - 8, str(item.props.subtitle), { size: 12, color: THEME.muted }, 3) : EMPTY),
        ],
        cy,
        0,
      )
      const hits: Hit[] = []
      if (action) {
        const bx = x + w - aw
        ops.push(round(k, bx, cy, aw, 30, THEME.accent, 'White'), line(k, bx, cy + 3, aw, action, { size: 12, bold: true, color: THEME.accent }, 'center'))
        hits.push({ x: bx, y: cy, w: aw, h: 30, key: k, kind: 'button', label: action, run: () => env.act(action, item.props.action) })
      }
      return { h: Math.max(text.h, marker + 4), ops: [...ops, ...text.ops], hits }
    }),
    y,
    10,
  )
}

const Steps: Painter = (node, x, y, w, _env, key) => {
  const items = children(node.props.items)
  const r = 28
  const parts = items.map((item, i) => (cy: number) => {
    const k = childKey(item, key, i)
    const text = column(
      [
        (ty) => paragraph(k, x + r + 14, ty, w - r - 14, str(item.props.title), { size: 14, bold: true, color: THEME.text }, 2),
        (ty) => (item.props.details ? paragraph(k, x + r + 14, ty, w - r - 14, str(item.props.details), { size: 12, color: THEME.muted }, 4) : EMPTY),
      ],
      cy + 2,
      2,
    )
    return {
      h: Math.max(text.h + 2, r),
      ops: [oval(k, x, cy, r, r, undefined, THEME.accent), line(k, x, cy + (r - lineHeight(12)) / 2, r, String(i + 1), { size: 12, bold: true, color: 'White' }, 'center'), ...text.ops],
      hits: [],
    }
  })
  const d = column(parts, y, 14)
  // The thread joining the numbers, drawn first so the discs sit on it.
  const thread = items.length > 1 ? [seg(key, x + r / 2, y + r, x + r / 2, y + d.h - r, THEME.border, 3)] : []
  return { h: d.h, ops: [...thread, ...d.ops], hits: d.hits }
}

/** A picture beside (or above) a title and a subtitle. */
function imageText(node: ElementNode, x: number, y: number, w: number, env: Env, key: string, large: boolean): Drawing {
  const vertical = large || node.props.layout === 'vertical'
  const size = large ? Math.min(w, 320) : Math.max(32, Math.min(96, num(node.props.imageSize, 48)))
  const pic = picture(str(node.props.src), '', x, y, vertical && large ? w : size, vertical && large ? Math.round(w * 0.5) : size, env, `${key}/img`)
  const tx = vertical ? x : x + size + 12
  const tw = vertical ? w : w - size - 12
  const text = column(
    [
      (cy) => paragraph(key, tx, cy, tw, str(node.props.title), { size: large ? 18 : 14, bold: node.props.bold !== false, color: THEME.text }, 2),
      (cy) => (node.props.subtitle ? paragraph(key, tx, cy, tw, str(node.props.subtitle), { size: 12, color: THEME.muted }, 3) : EMPTY),
    ],
    vertical ? y + pic.h + 8 : y,
    2,
  )
  return { h: vertical ? pic.h + 8 + text.h : Math.max(pic.h, text.h), ops: [...pic.ops, ...text.ops], hits: [] }
}

const ImageText: Painter = (node, x, y, w, env, key) => imageText(node, x, y, w, env, key, false)
const ImageTextLarge: Painter = (node, x, y, w, env, key) => imageText(node, x, y, w, env, key, true)

register({
  ImageText,
  ImageTextLarge,
  StepsItem: (node, x, y, w, env, key) => Steps({ type: 'element', typeName: 'Steps', partial: false, props: { items: [node] } }, x, y, w, env, key),
  ListItem: (node, x, y, w, env, key) => ListBlock({ type: 'element', typeName: 'ListBlock', partial: false, props: { items: [node] } }, x, y, w, env, key),
  TextContent,
  CardHeader,
  InlineHeader,
  Label,
  Separator,
  Callout,
  TextCallout,
  CodeBlock,
  MarkDownRenderer,
  Tag,
  TagBlock,
  Icon,
  IconText,
  Image,
  ImageBlock,
  ImageGallery,
  Text,
  BoldText,
  MetricIndicatorInline,
  MetricIndicatorWithStrikethrough,
  EntityList,
  ListBlock,
  Steps,
})

export { paintNode }
