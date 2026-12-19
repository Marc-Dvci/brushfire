import type { ElementNode } from '@openuidev/lang-core'
import { textWidth } from '../../layout/text.js'
import type { Op, StrokeSize } from '../../paint/ops.js'
import { lineHeight } from '../../paint/ops.js'
import type { PaintColor } from '../../paint/palette.js'
import { SERIES } from '../../paint/palette.js'
import type { Drawing, Painter } from '../env.js'
import { children, formatNumber, isElement, num, str, THEME } from '../env.js'
import { bucket, EMPTY, label, line, oval, rect, seg } from '../kit.js'
import { register } from '../registry.js'

interface Series {
  name: string
  values: number[]
}

function series(value: unknown): Series[] {
  return children(value).map((s) => ({
    name: str(s.props.category),
    values: (Array.isArray(s.props.values) ? s.props.values : []).map((v) => num(v)),
  }))
}

function labels(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).map((v) => str(v))
}

/** Round axis steps: 1, 2 or 5 times a power of ten, about five gridlines. */
export function niceScale(lo: number, hi: number, ticks = 5): { min: number; max: number; step: number } {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, step: 0.2 }
  if (lo === hi) {
    if (lo === 0) return { min: 0, max: 1, step: 0.2 }
    lo = Math.min(0, lo)
    hi = Math.max(0, hi)
  }
  const raw = (hi - lo) / ticks
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power
  return { min: Math.floor(lo / step) * step, max: Math.ceil(hi / step) * step, step }
}

export function short(n: number): string {
  const a = Math.abs(n)
  if (a >= 1e9) return `${formatNumber(Number((n / 1e9).toFixed(1)))}B`
  if (a >= 1e6) return `${formatNumber(Number((n / 1e6).toFixed(1)))}M`
  if (a >= 1e4) return `${formatNumber(Number((n / 1e3).toFixed(1)))}k`
  return formatNumber(Number(n.toFixed(2)))
}

/** Coloured squares with the series names, in a wrapping row. Returns its height. */
function legend(names: string[], x: number, y: number, w: number, key: string): Drawing {
  if (names.length <= 1 && !names[0]) return EMPTY
  const ops: Op[] = []
  let cx = x
  let cy = y
  const lh = lineHeight(12)
  names.forEach((name, i) => {
    const iw = 18 + textWidth(name, 12) + 22
    if (cx > x && cx + iw > x + w) {
      cx = x
      cy += lh + 6
    }
    ops.push(rect(key, cx, cy + 4, 12, 12, undefined, SERIES[i % SERIES.length]!))
    ops.push(label(key, cx + 18, cy, iw - 18, name, { size: 12, color: THEME.text }))
    cx += iw
  })
  return { h: cy + lh - y, ops, hits: [] }
}

interface Frame {
  plotX: number
  plotY: number
  plotW: number
  plotH: number
  min: number
  max: number
  ops: Op[]
  /** Canvas y of a value. */
  yOf: (v: number) => number
}

/** Axes, gridlines and value labels for vertical charts. */
function axes(x: number, y: number, w: number, h: number, lo: number, hi: number, key: string, yLabel: string): Frame {
  const scale = niceScale(Math.min(0, lo), Math.max(0, hi))
  const tickW = Math.max(...[scale.min, scale.max].map((v) => textWidth(short(v), 12))) + 12
  const plotX = x + tickW + (yLabel ? 4 : 0)
  const plotY = y + 8
  const plotW = w - (plotX - x)
  const plotH = h - 8 - lineHeight(12) - 10
  const yOf = (v: number) => plotY + plotH - ((v - scale.min) / (scale.max - scale.min)) * plotH
  const ops: Op[] = []
  for (let v = scale.min; v <= scale.max + scale.step / 2; v += scale.step) {
    const gy = yOf(v)
    ops.push(seg(key, plotX, gy, plotX + plotW, gy, Math.abs(v) < scale.step / 1e6 ? THEME.muted : THEME.border, 1))
    ops.push(line(key, x, gy - lineHeight(12) / 2, tickW - 8, short(v), { size: 12, color: THEME.muted }, 'right'))
  }
  return { plotX, plotY, plotW, plotH, min: scale.min, max: scale.max, ops, yOf }
}

function chartTitle(xLabel: string, yLabel: string, x: number, y: number, w: number, key: string): Op[] {
  const ops: Op[] = []
  if (yLabel) ops.push(label(key, x, y, w / 2, yLabel, { size: 12, bold: true, color: THEME.muted }))
  if (xLabel) ops.push(label(key, x + w / 2, y, w / 2, xLabel, { size: 12, bold: true, color: THEME.muted }, 'right'))
  return ops
}

function xTicks(names: string[], frame: Frame, key: string, centers: number[]): Op[] {
  const slot = frame.plotW / Math.max(1, names.length)
  // Long label lists keep every second, third... label so they never overlap.
  const every = Math.max(1, Math.ceil(names.length / Math.max(1, Math.floor(frame.plotW / 70))))
  const lw = Math.min(slot * every, frame.plotW)
  return names.flatMap((n, i) => {
    if (i % every !== 0) return []
    // Labels at the ends of a line chart are kept inside the chart's width.
    const lx = Math.max(frame.plotX - lw / 4, Math.min(centers[i]! - lw / 2, frame.plotX + frame.plotW - lw))
    const align = lx < centers[i]! - lw / 2 - 1 ? 'right' : lx > centers[i]! - lw / 2 + 1 ? 'left' : 'center'
    return [
      label(
        key,
        lx,
        frame.plotY + frame.plotH + 6,
        lw,
        n,
        { size: 12, color: THEME.muted },
        align === 'right' ? 'right' : align === 'left' ? 'left' : 'center',
      ),
    ]
  })
}

/**
 * Lines through points, one op per straight run: points in a row on one line make a single line, and a point repeated
 * makes none. Paint's Line tool turns a line of no length into a dot-sized shape that the next line would grab.
 */
export function polyline(key: string, points: [number, number][], color: PaintColor, stroke: StrokeSize): Op[] {
  const round = points.map(([px, py]) => [Math.round(px), Math.round(py)] as [number, number])
  const kept = round.filter((p, i) => i === 0 || p[0] !== round[i - 1]![0] || p[1] !== round[i - 1]![1])
  const corners = kept.filter((p, i) => {
    if (i === 0 || i === kept.length - 1) return true
    const [ax, ay] = kept[i - 1]!
    const [bx, by] = kept[i + 1]!
    return (p[0] - ax) * (by - ay) - (p[1] - ay) * (bx - ax) !== 0
  })
  return corners.slice(1).map((p, i) => seg(key, corners[i]![0], corners[i]![1], p[0], p[1], color, stroke))
}

function verticalBars(node: ElementNode, x: number, y: number, w: number, key: string): Drawing {
  const names = labels(node.props.labels)
  const data = series(node.props.series)
  if (!names.length || !data.length) return EMPTY
  const stacked = node.props.variant === 'stacked'
  const lead = legend(
    data.map((s) => s.name),
    x,
    y,
    w,
    key,
  )
  const head = chartTitle(str(node.props.xLabel), str(node.props.yLabel), x, y + lead.h + (lead.h ? 6 : 0), w, key)
  const top = y + lead.h + (lead.h ? 6 : 0) + (head.length ? lineHeight(12) + 4 : 0)
  const h = Math.max(160, Math.min(360, num(node.props.height, 260)))
  const totals = names.map((_, i) => data.reduce((s, d) => s + Math.max(0, d.values[i] ?? 0), 0))
  const negatives = names.map((_, i) => data.reduce((s, d) => s + Math.min(0, d.values[i] ?? 0), 0))
  const all = data.flatMap((d) => d.values)
  const frame = axes(
    x,
    top,
    w,
    h,
    stacked ? Math.min(...negatives) : Math.min(...all),
    stacked ? Math.max(...totals) : Math.max(...all),
    key,
    str(node.props.yLabel),
  )
  const ops: Op[] = [...lead.ops, ...head, ...frame.ops]
  const slot = frame.plotW / names.length
  const groupW = Math.min(slot * 0.72, 90 * (stacked ? 1 : data.length))
  const centers = names.map((_, i) => frame.plotX + slot * (i + 0.5))
  names.forEach((_, i) => {
    let up = 0
    let down = 0
    data.forEach((d, s) => {
      const v = d.values[i] ?? 0
      const color = SERIES[s % SERIES.length]!
      let x0: number
      let bw: number
      let from: number
      let to: number
      if (stacked) {
        bw = groupW
        x0 = centers[i]! - bw / 2
        from = v >= 0 ? up : down
        to = from + v
        if (v >= 0) up = to
        else down = to
      } else {
        bw = groupW / data.length
        x0 = centers[i]! - groupW / 2 + s * bw
        from = 0
        to = v
      }
      const yA = frame.yOf(Math.max(from, to))
      const yB = frame.yOf(Math.min(from, to))
      if (yB - yA >= 1)
        ops.push(rect(`${key}/b${i}.${s}`, x0 + (stacked ? 0 : 1), yA, Math.max(2, bw - (stacked ? 0 : 2)), yB - yA, undefined, color))
    })
  })
  ops.push(...xTicks(names, frame, key, centers))
  return { h: top + h - y, ops, hits: [] }
}

function horizontalBars(node: ElementNode, x: number, y: number, w: number, key: string): Drawing {
  const names = labels(node.props.labels)
  const data = series(node.props.series)
  if (!names.length || !data.length) return EMPTY
  const stacked = node.props.variant === 'stacked'
  const lead = legend(
    data.map((s) => s.name),
    x,
    y,
    w,
    key,
  )
  const top = y + lead.h + (lead.h ? 8 : 0)
  const labelW = Math.min(w * 0.3, Math.max(...names.map((n) => textWidth(n, 12))) + 12)
  const barH = stacked ? 22 : Math.max(10, Math.min(22, 40 / data.length))
  const rowH = (stacked ? barH : barH * data.length) + 12
  const totals = names.map((_, i) => data.reduce((s, d) => s + Math.max(0, d.values[i] ?? 0), 0))
  const hi = stacked ? Math.max(...totals) : Math.max(...data.flatMap((d) => d.values))
  const scale = niceScale(0, Math.max(hi, 0))
  const plotX = x + labelW
  const plotW = w - labelW - 50
  const xOf = (v: number) => plotX + (Math.max(0, v) / (scale.max || 1)) * plotW
  const ops: Op[] = [...lead.ops]
  names.forEach((n, i) => {
    const ry = top + i * rowH
    ops.push(label(key, x, ry + (rowH - 12 - lineHeight(12)) / 2, labelW - 10, n, { size: 12, color: THEME.text }))
    let from = 0
    data.forEach((d, s) => {
      const v = Math.max(0, d.values[i] ?? 0)
      const by = stacked ? ry : ry + s * barH
      const x0 = stacked ? xOf(from) : plotX
      const x1 = stacked ? xOf(from + v) : xOf(v)
      if (x1 - x0 >= 1) ops.push(rect(`${key}/b${i}.${s}`, x0, by, x1 - x0, barH - 2, undefined, SERIES[s % SERIES.length]!))
      if (!stacked) ops.push(line(key, x1 + 6, by + (barH - 2 - lineHeight(10)) / 2, 60, short(v), { size: 10, color: THEME.muted }))
      from += v
    })
    if (stacked) ops.push(line(key, xOf(from) + 6, ry + (barH - lineHeight(10)) / 2, 60, short(from), { size: 10, color: THEME.muted }))
  })
  ops.push(seg(key, plotX, top - 4, plotX, top + names.length * rowH - 8, THEME.muted, 1))
  return { h: top + names.length * rowH - y, ops, hits: [] }
}

function lines(node: ElementNode, x: number, y: number, w: number, key: string, area: boolean): Drawing {
  const names = labels(node.props.labels)
  const data = series(node.props.series)
  if (!names.length || !data.length) return EMPTY
  const lead = legend(
    data.map((s) => s.name),
    x,
    y,
    w,
    key,
  )
  const head = chartTitle(str(node.props.xLabel), str(node.props.yLabel), x, y + lead.h + (lead.h ? 6 : 0), w, key)
  const top = y + lead.h + (lead.h ? 6 : 0) + (head.length ? lineHeight(12) + 4 : 0)
  const h = Math.max(160, Math.min(360, num(node.props.height, 240)))
  const all = data.flatMap((d) => d.values)
  const frame = axes(x, top, w, h, Math.min(...all), Math.max(...all), key, str(node.props.yLabel))
  // An area is poured with the bucket, so its outline is closed first and the gridlines come after it.
  const ops: Op[] = [...lead.ops, ...head, ...(area ? [] : frame.ops)]
  const step = names.length > 1 ? frame.plotW / (names.length - 1) : 0
  const centers = names.map((_, i) => (names.length > 1 ? frame.plotX + i * step : frame.plotX + frame.plotW / 2))
  const stepped = node.props.variant === 'step'
  data.forEach((d, s) => {
    const color = SERIES[s % SERIES.length]!
    const pts = names.map((_, i) => [centers[i]!, frame.yOf(d.values[i] ?? 0)] as const)
    // A step line holds each value until the next point, then rises or falls to it.
    const path: [number, number][] = stepped
      ? pts.flatMap(([px, py], i) =>
          i === 0
            ? [[px, py]]
            : [
                [px, pts[i - 1]![1]],
                [px, py],
              ],
        )
      : pts.map(([px, py]) => [px, py])
    ops.push(...polyline(`${key}/s${s}`, path, color, 3))
    if (area && s === 0 && pts.length > 1) {
      // The first series is filled down to zero with Paint's bucket, inside the shape its line, its two ends and
      // the zero line close. The pour starts under the highest point, half way down.
      const zero = frame.yOf(Math.max(frame.min, Math.min(frame.max, 0)))
      const first = pts[0]!
      const last = pts[pts.length - 1]!
      ops.push(
        seg(`${key}/s0`, first[0], first[1], first[0], zero, color, 3),
        seg(`${key}/s0`, last[0], last[1], last[0], zero, color, 3),
        seg(`${key}/s0`, first[0], zero, last[0], zero, color, 3),
      )
      const peak = stepped ? pts.slice(0, -1).reduce((a, b) => (b[1] < a[1] ? b : a)) : pts.reduce((a, b) => (b[1] < a[1] ? b : a))
      const next = pts[pts.indexOf(peak) + 1]
      const px = stepped && next ? (peak[0] + next[0]) / 2 : peak[0] + (peak === last ? -6 : 6)
      if (zero - peak[1] > 12) ops.push(bucket(`${key}/s0`, px, (peak[1] + zero) / 2 + 4, SOFT[color] ?? 'Lavender'))
    }
    if (pts.length <= 24) for (const [px, py] of pts) ops.push(oval(`${key}/s${s}`, px - 5, py - 5, 10, 10, color, 'White', 3))
  })
  if (area) ops.push(...frame.ops)
  ops.push(...xTicks(names, frame, key, centers))
  return { h: top + h - y, ops, hits: [] }
}

const SOFT: Partial<Record<PaintColor, PaintColor>> = {
  Indigo: 'Lavender',
  Orange: 'Gold',
  Green: 'Lime',
  Turquoise: 'Light turquoise',
  Purple: 'Lavender',
  Red: 'Rose',
}

/** A pie in Paint's way: a circle, its spokes, then the bucket poured into each slice. */
function pie(names: string[], values: number[], x: number, y: number, w: number, key: string, donut: boolean, semi: boolean): Drawing {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0)
  if (!names.length || total <= 0) return EMPTY
  const d = Math.min(240, w * 0.45)
  const r = d / 2
  const cx = x + r + 4
  const cy = y + r + 4
  const ops: Op[] = [oval(key, cx - r, cy - r, d, d, 'Black', undefined, 3)]
  let angle = semi ? Math.PI : -Math.PI / 2
  const sweep = semi ? Math.PI : 2 * Math.PI
  const slices: { mid: number; share: number; color: PaintColor }[] = []
  values.forEach((v, i) => {
    const share = Math.max(0, v) / total
    const a0 = angle
    angle += share * sweep
    if (values.length > 1) ops.push(seg(key, cx, cy, cx + r * Math.cos(a0), cy + r * Math.sin(a0), 'Black', 3))
    slices.push({ mid: (a0 + angle) / 2, share, color: SERIES[i % SERIES.length]! })
  })
  if (semi) {
    ops.push(seg(key, cx - r, cy, cx + r, cy, 'Black', 3))
    // The lower half is covered: a semicircular chart shows only the top.
    ops.push(rect(key, cx - r - 2, cy + 2, d + 4, r + 4, undefined, 'White'))
  }
  for (const s of slices) {
    // A slice too thin for the bucket keeps its outline only.
    if (s.share * sweep * r < 10) continue
    const rr = donut ? r * 0.78 : r * 0.62
    ops.push(bucket(key, cx + rr * Math.cos(s.mid), cy + rr * Math.sin(s.mid), s.color))
  }
  if (donut) ops.push(oval(key, cx - r * 0.55, cy - r * 0.55, r * 1.1, r * 1.1, 'Black', 'White', 3))
  // Legend with shares, beside the pie.
  const lx = x + d + 28
  const lh = lineHeight(12) + 6
  names.forEach((n, i) => {
    const share = Math.max(0, values[i] ?? 0) / total
    ops.push(rect(key, lx, y + 8 + i * lh + 3, 12, 12, undefined, SERIES[i % SERIES.length]!))
    ops.push(
      label(key, lx + 18, y + 8 + i * lh, w - (lx - x) - 18, `${n}  ${formatNumber(Number((share * 100).toFixed(1)))}%`, {
        size: 12,
        color: THEME.text,
      }),
    )
  })
  return { h: Math.max(semi ? r + 12 : d + 8, 8 + names.length * lh), ops, hits: [] }
}

function sliceData(node: ElementNode): { names: string[]; values: number[] } {
  // PieChart takes labels and values; Slice elements are accepted too.
  const slices = children(node.props.labels).filter((c) => c.typeName === 'Slice')
  if (slices.length) return { names: slices.map((s) => str(s.props.category)), values: slices.map((s) => num(s.props.value)) }
  return {
    names: labels(node.props.labels),
    values: (Array.isArray(node.props.values) ? node.props.values : []).map((v) => (isElement(v) ? num(v.props.value) : num(v))),
  }
}

const PieChart: Painter = (node, x, y, w, _env, key) => {
  const { names, values } = sliceData(node)
  return pie(names, values, x, y, w, key, node.props.variant === 'donut', node.props.appearance === 'semiCircular')
}

/** One bar split into shares, with the legend under it. */
const SingleStackedBarChart: Painter = (node, x, y, w, _env, key) => {
  const { names, values } = sliceData(node)
  const total = values.reduce((s, v) => s + Math.max(0, v), 0)
  if (!names.length || total <= 0) return EMPTY
  const ops: Op[] = []
  let cx = x
  values.forEach((v, i) => {
    const bw = (Math.max(0, v) / total) * w
    if (bw >= 1) ops.push(rect(`${key}/b${i}`, cx, y, bw, 28, undefined, SERIES[i % SERIES.length]!))
    cx += bw
  })
  const lead = legend(
    names.map((n, i) => `${n} ${formatNumber(Number(((Math.max(0, values[i] ?? 0) / total) * 100).toFixed(1)))}%`),
    x,
    y + 38,
    w,
    key,
  )
  return { h: 38 + lead.h, ops: [...ops, ...lead.ops], hits: [] }
}

/** Radial bars read as rings in the browser; in Paint they are bars of a full circle's share, one per row. */
const RadialChart: Painter = (node, x, y, w, _env, key) => {
  const { names, values } = sliceData(node)
  const hi = Math.max(...values, 0)
  if (!names.length || hi <= 0) return EMPTY
  const labelW = Math.min(w * 0.3, Math.max(...names.map((n) => textWidth(n, 12))) + 12)
  const rowH = 30
  const ops: Op[] = []
  names.forEach((n, i) => {
    const ry = y + i * rowH
    const bw = (Math.max(0, values[i] ?? 0) / hi) * (w - labelW - 60)
    ops.push(label(key, x, ry + 4, labelW - 8, n, { size: 12, color: THEME.text }))
    ops.push(round(key, x + labelW, ry + 4, w - labelW - 60, 18, undefined, THEME.border))
    if (bw > 18) ops.push(round(`${key}/b${i}`, x + labelW, ry + 4, bw, 18, undefined, SERIES[i % SERIES.length]!))
    ops.push(line(key, x + w - 54, ry + 2, 54, short(values[i] ?? 0), { size: 12, color: THEME.muted }, 'right'))
  })
  return { h: names.length * rowH, ops, hits: [] }
}

function round(key: string, x: number, y: number, w: number, h: number, outline?: PaintColor, fill?: PaintColor): Op {
  return {
    kind: 'round',
    key,
    x: Math.round(x),
    y: Math.round(y),
    w: Math.round(w),
    h: Math.round(h),
    ...(outline ? { outline, stroke: 1 as const } : {}),
    ...(fill ? { fill } : {}),
  }
}

const RadarChart: Painter = (node, x, y, w, _env, key) => {
  const names = labels(node.props.labels)
  const data = series(node.props.series)
  if (names.length < 3 || !data.length) return EMPTY
  const lead = legend(
    data.map((s) => s.name),
    x,
    y,
    w,
    key,
  )
  const top = y + lead.h + (lead.h ? 8 : 0)
  const r = Math.min(130, w * 0.3)
  const cx = x + w / 2
  const cy = top + r + 24
  const hi = niceScale(0, Math.max(...data.flatMap((d) => d.values), 0)).max || 1
  const angle = (i: number) => -Math.PI / 2 + (i / names.length) * 2 * Math.PI
  const ops: Op[] = [...lead.ops]
  for (const ring of [0.5, 1]) {
    for (let i = 0; i < names.length; i++) {
      const a = angle(i)
      const b = angle(i + 1)
      ops.push(
        seg(
          key,
          cx + ring * r * Math.cos(a),
          cy + ring * r * Math.sin(a),
          cx + ring * r * Math.cos(b),
          cy + ring * r * Math.sin(b),
          THEME.border,
          1,
        ),
      )
    }
  }
  names.forEach((n, i) => {
    const a = angle(i)
    ops.push(seg(key, cx, cy, cx + r * Math.cos(a), cy + r * Math.sin(a), THEME.border, 1))
    const lx = cx + (r + 14) * Math.cos(a)
    const ly = cy + (r + 14) * Math.sin(a)
    const lw = textWidth(n, 12) + 8
    ops.push(
      label(key, Math.cos(a) < -0.2 ? lx - lw : Math.cos(a) > 0.2 ? lx : lx - lw / 2, ly - lineHeight(12) / 2, lw, n, {
        size: 12,
        color: THEME.muted,
      }),
    )
  })
  data.forEach((d, s) => {
    const color = SERIES[s % SERIES.length]!
    const pts = names.map((_, i) => {
      const k = Math.max(0, d.values[i] ?? 0) / hi
      return [cx + k * r * Math.cos(angle(i)), cy + k * r * Math.sin(angle(i))] as const
    })
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!
      ops.push(seg(`${key}/s${s}`, p[0], p[1], q[0], q[1], color, 3))
    })
  })
  return { h: cy + r + 24 - y, ops, hits: [] }
}

const ScatterChart: Painter = (node, x, y, w, _env, key) => {
  const sets = children(node.props.datasets).map((d) => ({
    name: str(d.props.name),
    points: children(d.props.points).map((p) => [num(p.props.x), num(p.props.y)] as const),
  }))
  const all = sets.flatMap((s) => s.points)
  if (!all.length) return EMPTY
  const lead = legend(
    sets.map((s) => s.name),
    x,
    y,
    w,
    key,
  )
  const head = chartTitle(str(node.props.xLabel), str(node.props.yLabel), x, y + lead.h + (lead.h ? 6 : 0), w, key)
  const top = y + lead.h + (lead.h ? 6 : 0) + (head.length ? lineHeight(12) + 4 : 0)
  const h = 260
  const frame = axes(x, top, w, h, Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1])), key, str(node.props.yLabel))
  const xs = niceScale(Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])))
  const xOf = (v: number) => frame.plotX + ((v - xs.min) / (xs.max - xs.min || 1)) * frame.plotW
  const ops: Op[] = [...lead.ops, ...head, ...frame.ops]
  for (let v = xs.min; v <= xs.max + xs.step / 2; v += xs.step) {
    ops.push(label(key, xOf(v) - 40, frame.plotY + frame.plotH + 6, 80, short(v), { size: 12, color: THEME.muted }, 'center'))
  }
  sets.forEach((s, i) => {
    const color = SERIES[i % SERIES.length]!
    for (const [px, py] of s.points.slice(0, 60)) ops.push(oval(`${key}/s${i}`, xOf(px) - 6, frame.yOf(py) - 6, 12, 12, undefined, color))
  })
  return { h: top + h - y, ops, hits: [] }
}

register({
  BarChart: (n, x, y, w, _e, key) => verticalBars(n, x, y, w, key),
  HorizontalBarChart: (n, x, y, w, _e, key) => horizontalBars(n, x, y, w, key),
  LineChart: (n, x, y, w, _e, key) => lines(n, x, y, w, key, false),
  AreaChart: (n, x, y, w, _e, key) => lines(n, x, y, w, key, true),
  PieChart,
  SingleStackedBarChart,
  RadialChart,
  RadarChart,
  ScatterChart,
  // Data items painted on their own show their numbers.
  Series: (n, x, y, w, _e, key) => ({
    h: lineHeight(14),
    ops: [
      label(
        key,
        x,
        y,
        w,
        `${str(n.props.category)}: ${(Array.isArray(n.props.values) ? n.props.values : []).map((v) => short(num(v))).join(', ')}`,
        { size: 14, color: THEME.text },
      ),
    ],
    hits: [],
  }),
  Slice: (n, x, y, w, _e, key) => ({
    h: lineHeight(14),
    ops: [label(key, x, y, w, `${str(n.props.category)}: ${short(num(n.props.value))}`, { size: 14, color: THEME.text })],
    hits: [],
  }),
  ScatterSeries: (n, x, y, w, _e, key) => ({
    h: lineHeight(14),
    ops: [label(key, x, y, w, `${str(n.props.name)}: ${children(n.props.points).length} points`, { size: 14, color: THEME.text })],
    hits: [],
  }),
  Point: (n, x, y, w, _e, key) => ({
    h: lineHeight(14),
    ops: [label(key, x, y, w, `(${short(num(n.props.x))}, ${short(num(n.props.y))})`, { size: 14, color: THEME.text })],
    hits: [],
  }),
})
