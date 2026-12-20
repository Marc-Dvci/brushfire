import type { ElementNode } from '@openuidev/lang-core'
import { textWidth } from '../../layout/text.js'
import type { Op } from '../../paint/ops.js'
import { lineHeight } from '../../paint/ops.js'
import type { Drawing, Env, Hit, Painter } from '../env.js'
import { children, GAP, isElement, str, THEME } from '../env.js'
import { chevron, column, EMPTY, label, line, paragraph, rect, seg } from '../kit.js'
import { childKey, paintNode, register } from '../registry.js'
import { icon, picture, tag } from './content.js'

const CHARTS = new Set([
  'BarChart',
  'LineChart',
  'AreaChart',
  'PieChart',
  'RadarChart',
  'RadialChart',
  'ScatterChart',
  'HorizontalBarChart',
  'SingleStackedBarChart',
])

/** The narrowest width a component reads well at: a table needs room for its columns, a chart for its axes. */
export function readableWidth(node: ElementNode): number {
  let need = 150
  const visit = (value: unknown, depth: number): void => {
    if (depth > 12) return
    if (Array.isArray(value)) {
      for (const v of value) visit(v, depth + 1)
      return
    }
    if (!isElement(value)) return
    if (value.typeName === 'Table') need = Math.max(need, Math.min(600, 40 + 110 * Math.max(2, children(value.props.columns).length)))
    else if (CHARTS.has(value.typeName)) need = Math.max(need, 300)
    for (const v of Object.values(value.props)) visit(v, depth + 1)
  }
  visit(node, 0)
  return need
}

/** Children side by side: equal shares of the width, or their natural width when they declare one. */
export function row(nodes: ElementNode[], x: number, y: number, w: number, gap: number, env: Env, key: string, justify = 'start'): Drawing {
  if (nodes.length === 0) return EMPTY
  // Narrow shares read badly: below what the widest-needing child reads well at (150 px for most, more for a table or a
  // chart), the row wraps into a grid.
  const need = Math.max(...nodes.map(readableWidth))
  const perRow = Math.max(1, Math.min(nodes.length, Math.floor((w + gap) / (need + gap))))
  const ops: Op[] = []
  const hits: Hit[] = []
  let cy = y
  for (let start = 0; start < nodes.length; start += perRow) {
    const slice = nodes.slice(start, start + perRow)
    const cw = (w - gap * (slice.length - 1)) / slice.length
    let rowH = 0
    const drawn = slice.map((n, i) => paintNode(n, x + i * (cw + gap), cy, cw, env, childKey(n, key, start + i)))
    // Natural widths (buttons, tags): pack them at the start, or spread them as asked.
    if (drawn.every((d) => d.w !== undefined)) {
      const total = drawn.reduce((s, d) => s + (d.w ?? 0), 0) + gap * (drawn.length - 1)
      let cx = justify === 'end' ? x + w - total : justify === 'center' ? x + (w - total) / 2 : x
      const spread = justify === 'between' && drawn.length > 1 ? (w - total) / (drawn.length - 1) : 0
      const repacked = slice.map((n, i) => {
        const d = paintNode(n, cx, cy, drawn[i]!.w ?? cw, env, childKey(n, key, start + i))
        cx += (drawn[i]!.w ?? cw) + gap + spread
        return d
      })
      drawn.splice(0, drawn.length, ...repacked)
    }
    for (const d of drawn) {
      ops.push(...d.ops)
      hits.push(...d.hits)
      rowH = Math.max(rowH, d.h)
    }
    cy += rowH + gap
  }
  return { h: cy - gap - y, ops, hits }
}

export function stack(
  nodes: ElementNode[],
  x: number,
  y: number,
  w: number,
  env: Env,
  key: string,
  direction = 'column',
  gapName = 'm',
  justify = 'start',
): Drawing {
  const gap = GAP[gapName] ?? THEME.gap
  if (direction === 'row') return row(nodes, x, y, w, gap, env, key, justify)
  return column(
    nodes.map((n, i) => (cy: number) => paintNode(n, x, cy, w, env, childKey(n, key, i))),
    y,
    gap,
  )
}

const Stack: Painter = (node, x, y, w, env, key) =>
  stack(
    children(node.props.children),
    x,
    y,
    w,
    env,
    key,
    str(node.props.direction, 'column'),
    str(node.props.gap, 'm'),
    str(node.props.justify, 'start'),
  )

/** A card is its content with a frame drawn around it; the frame comes last, so it never covers the content. */
export function framed(
  inner: (x: number, y: number, w: number) => Drawing,
  x: number,
  y: number,
  w: number,
  key: string,
  variant = 'card',
  pad: number = THEME.pad,
): Drawing {
  if (variant === 'clear') return inner(x, y, w)
  const body = inner(x + pad, y + pad, w - 2 * pad)
  const h = body.h + 2 * pad
  const frame = variant === 'sunk' ? [rect(key, x, y, w, h, 'Blue-gray')] : [rect(key, x, y, w, h, THEME.border)]
  return { h, ops: [...body.ops, ...frame], hits: body.hits }
}

const Card: Painter = (node, x, y, w, env, key) =>
  framed(
    (ix, iy, iw) =>
      stack(
        children(node.props.children),
        ix,
        iy,
        iw,
        env,
        key,
        str(node.props.direction, 'column'),
        str(node.props.gap, 'm'),
        str(node.props.justify, 'start'),
      ),
    x,
    y,
    w,
    key,
    str(node.props.variant, 'card'),
  )

const Tabs: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  if (items.length === 0) return EMPTY
  const active = env.ui.tabs.get(key) ?? str(items[0]!.props.value)
  const ops: Op[] = []
  const hits: Hit[] = []
  const lh = lineHeight(14)
  let cx = x
  for (const [i, item] of items.entries()) {
    const value = str(item.props.value)
    const trigger = str(item.props.trigger, value)
    const tw = Math.min(textWidth(trigger, 14, true) + 28, w / Math.min(items.length, 3))
    const on = value === active
    ops.push(label(`${key}/tab${i}`, cx + 14, y + 6, tw - 20, trigger, { size: 14, bold: true, color: on ? THEME.accent : THEME.muted }))
    if (on) ops.push(seg(`${key}/tab${i}`, cx + 6, y + lh + 14, cx + tw - 6, y + lh + 14, THEME.accent, 3))
    hits.push({
      x: cx,
      y,
      w: tw,
      h: lh + 16,
      key: `${key}/tab${i}`,
      kind: 'tab',
      label: trigger,
      run: () => {
        env.ui.tabs.set(key, value)
        env.changed()
      },
    })
    cx += tw
    if (cx > x + w - 40) break
  }
  const top = y + lh + 18
  ops.push(seg(key, x, top, x + w, top, THEME.border))
  const current = items.find((it) => str(it.props.value) === active) ?? items[0]!
  const body = stack(children(current.props.content), x, top + 14, w, env, `${childKey(current, key, active)}`)
  return { h: top + 14 + body.h - y, ops: [...ops, ...body.ops], hits: [...hits, ...body.hits] }
}

const Accordion: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const open = env.ui.accordion.get(key) ?? new Set(items.length ? [str(items[0]!.props.value)] : [])
  const rowH = lineHeight(14) + 20
  return column(
    items.map((item, i) => (cy: number) => {
      const value = str(item.props.value)
      const k = childKey(item, key, i)
      const isOpen = open.has(value)
      const ops: Op[] = [
        label(k, x + 4, cy + 10, w - 40, str(item.props.trigger, value), { size: 14, bold: true, color: THEME.text }),
        ...chevron(k, x + w - 16, cy + rowH / 2, THEME.muted, isOpen ? 'up' : 'down'),
      ]
      const hits: Hit[] = [
        {
          x,
          y: cy,
          w,
          h: rowH,
          key: k,
          kind: 'accordion',
          label: str(item.props.trigger, value),
          run: () => {
            const next = new Set(open)
            if (next.has(value)) next.delete(value)
            else next.add(value)
            env.ui.accordion.set(key, next)
            env.changed()
          },
        },
      ]
      let h = rowH
      if (isOpen) {
        const body = stack(children(item.props.content), x + 4, cy + rowH + 4, w - 8, env, k)
        ops.push(...body.ops)
        hits.push(...body.hits)
        h += body.h + 12
      }
      ops.push(seg(k, x, cy + h, x + w, cy + h, THEME.border))
      return { h: h + 1, ops, hits }
    }),
    y,
    0,
  )
}

const Carousel: Painter = (node, x, y, w, env, key) => {
  const slides = Array.isArray(node.props.children) ? (node.props.children as unknown[]) : []
  if (slides.length === 0) return EMPTY
  const index = Math.min(env.ui.carousel.get(key) ?? 0, slides.length - 1)
  const slide = children(slides[index])
  const body = framed(
    (ix, iy, iw) => stack(slide, ix, iy, iw, env, `${key}/s${index}`),
    x,
    y,
    w,
    key,
    node.props.variant === 'sunk' ? 'sunk' : 'card',
  )
  const cy = y + body.h + 10
  const ops: Op[] = [...body.ops]
  const hits: Hit[] = [...body.hits]
  const counter = `${index + 1} / ${slides.length}`
  ops.push(line(key, x + w / 2 - 60, cy, 120, counter, { size: 12, bold: true, color: THEME.muted }, 'center'))
  const move = (delta: number) => () => {
    env.ui.carousel.set(key, (index + delta + slides.length) % slides.length)
    env.changed()
  }
  ops.push(
    ...chevron(`${key}/prev`, x + w / 2 - 90, cy + 11, THEME.accent, 'left', 7),
    ...chevron(`${key}/next`, x + w / 2 + 90, cy + 11, THEME.accent, 'right', 7),
  )
  hits.push({ x: x + w / 2 - 110, y: cy - 6, w: 40, h: 34, key: `${key}/prev`, kind: 'carousel', label: 'Previous', run: move(-1) })
  hits.push({ x: x + w / 2 + 70, y: cy - 6, w: 40, h: 34, key: `${key}/next`, kind: 'carousel', label: 'Next', run: move(1) })
  return { h: body.h + 10 + lineHeight(12), ops, hits }
}

/** A modal is painted in place as a dialog with a heavy frame and a close cross, while its `open` is true. */
const Modal: Painter = (node, x, y, w, env, key) => {
  const open = env.field<boolean>('open', 'Modal', node.props.open)
  if (open.value === false || (open.value === undefined && node.props.open !== undefined)) return EMPTY
  const pad = 20
  const title = paragraph(key, x + pad, y + pad, w - 2 * pad - 40, str(node.props.title), { size: 20, bold: true, color: THEME.text }, 2)
  const body = stack(children(node.props.children), x + pad, y + pad + title.h + 12, w - 2 * pad, env, key)
  const h = pad + title.h + 12 + body.h + pad
  const ops: Op[] = [...title.ops, ...body.ops, rect(key, x, y, w, h, 'Black', undefined, 3)]
  ops.push(...icon('x', x + w - pad - 20, y + pad + 2, 20, THEME.text, `${key}/close`))
  const hits: Hit[] = [
    ...body.hits,
    { x: x + w - pad - 30, y: y + pad - 8, w: 40, h: 40, key: `${key}/close`, kind: 'close', label: 'Close', run: () => open.set(false) },
  ]
  return { h, ops, hits }
}

/** The card blocks (snippet, overview, context, composite, visual) share one grid. */
function cardGrid(
  node: ElementNode,
  x: number,
  y: number,
  w: number,
  env: Env,
  key: string,
  drawItem: (item: ElementNode, ix: number, iy: number, iw: number, k: string) => Drawing,
): Drawing {
  const items = children(node.props.items)
  const cols = Math.max(1, Math.min(items.length, Math.floor(w / 230)))
  const gap = 12
  const cw = (w - gap * (cols - 1)) / cols
  const ops: Op[] = []
  const hits: Hit[] = []
  let cy = y
  for (let start = 0; start < items.length; start += cols) {
    let rowH = 0
    items.slice(start, start + cols).forEach((item, j) => {
      const k = childKey(item, key, start + j)
      const d = framed((ix, iy, iw) => drawItem(item, ix, iy, iw, k), x + j * (cw + gap), cy, cw, k, 'card', 14)
      ops.push(...d.ops)
      hits.push(...d.hits)
      if (node.props.action)
        hits.push({
          x: x + j * (cw + gap),
          y: cy,
          w: cw,
          h: d.h,
          key: k,
          kind: 'card',
          label: str(item.props.id, k),
          run: () => env.act(str(item.props.id, ''), node.props.action),
        })
      rowH = Math.max(rowH, d.h)
    })
    cy += rowH + gap
  }
  return { h: items.length ? cy - gap - y : 0, ops, hits }
}

const node = (value: unknown): ElementNode[] => (isElement(value) ? [value] : children(value))

const SnippetCardBlock: Painter = (n, x, y, w, env, key) =>
  cardGrid(n, x, y, w, env, key, (item, ix, iy, iw, k) => {
    const rhs = node(item.props.rhs)
    const rw = rhs.length ? Math.min(120, iw / 3) : 0
    const left = stack(node(item.props.lhs), ix, iy, iw - rw - 8, env, k)
    const right = rhs.length ? stack(rhs, ix + iw - rw, iy, rw, env, `${k}/r`) : EMPTY
    return { h: Math.max(left.h, right.h), ops: [...left.ops, ...right.ops], hits: [...left.hits, ...right.hits] }
  })

const OverviewCardBlock: Painter = (n, x, y, w, env, key) =>
  cardGrid(n, x, y, w, env, key, (item, ix, iy, iw, k) =>
    stack([...node(item.props.top), ...node(item.props.bottom)], ix, iy, iw, env, k, 'column', 's'),
  )

const ContextCardBlock: Painter = (n, x, y, w, env, key) =>
  cardGrid(n, x, y, w, env, key, (item, ix, iy, iw, k) =>
    column(
      [
        (cy) =>
          isElement(item.props.title)
            ? paintNode(item.props.title, ix, cy, iw, env, `${k}/t`)
            : paragraph(k, ix, cy, iw, str(item.props.title), { size: 14, bold: true, color: THEME.text }, 2),
        (cy) => (item.props.body ? paragraph(k, ix, cy, iw, str(item.props.body), { size: 12, color: THEME.muted }, 5) : EMPTY),
      ],
      iy,
      6,
    ),
  )

const CompositeCardBlock: Painter = (n, x, y, w, env, key) =>
  cardGrid(n, x, y, w, env, key, (item, ix, iy, iw, k) => {
    const footer = (item.props.footer ?? {}) as Record<string, unknown>
    const extra = Object.values(footer).flatMap((v) => node(v))
    return stack([...node(item.props.header), ...children(item.props.body), ...extra], ix, iy, iw, env, k, 'column', 's')
  })

const VisualCardBlock: Painter = (n, x, y, w, env, key) =>
  cardGrid(n, x, y, w, env, key, (item, ix, iy, iw, k) => {
    const pic = picture(str(item.props.bgImageSrc), '', ix, iy, iw, Math.round(iw * 0.5), env, `${k}/img`)
    const t = isElement(item.props.tag)
      ? tag(str(item.props.tag.props.text), str(item.props.tag.props.variant, 'neutral'), 'sm', ix + 8, iy + 8, `${k}/tag`, iw - 16)
      : EMPTY
    const body = stack(node(item.props.body), ix, iy + pic.h + 8, iw, env, k)
    return { h: pic.h + 8 + body.h, ops: [...pic.ops, ...t.ops, ...body.ops], hits: body.hits }
  })

/** Items of the blocks above when they appear on their own. */
const itemAsStack =
  (...props: string[]): Painter =>
  (n, x, y, w, env, key) =>
    stack(
      props.flatMap((p) => node(n.props[p])),
      x,
      y,
      w,
      env,
      key,
      'column',
      's',
    )

register({
  Stack,
  Card,
  Tabs,
  Accordion,
  Carousel,
  Modal,
  SnippetCardBlock,
  OverviewCardBlock,
  ContextCardBlock,
  CompositeCardBlock,
  VisualCardBlock,
  SnippetCardItem: itemAsStack('lhs', 'rhs'),
  OverviewCardItem: itemAsStack('top', 'bottom'),
  CompositeCardItem: itemAsStack('header', 'body'),
  VisualCardItem: itemAsStack('tag', 'body'),
  ContextCardItem: (n, x, y, w, _env, key) =>
    paragraph(key, x, y, w, `${str(n.props.title)}${n.props.body ? ': ' + str(n.props.body) : ''}`, { size: 14, color: THEME.text }, 4),
  // An item given on its own paints as a one-item Tabs or Accordion, its title included.
  TabItem: (n, x, y, w, env, key) => Tabs({ type: 'element', typeName: 'Tabs', partial: false, props: { items: [n] } }, x, y, w, env, key),
  AccordionItem: (n, x, y, w, env, key) =>
    Accordion({ type: 'element', typeName: 'Accordion', partial: false, props: { items: [n] } }, x, y, w, env, key),
})
