import type { ElementNode } from '@openuidev/lang-core'
import { textWidth } from '../../layout/text.js'
import type { Op, TextSize } from '../../paint/ops.js'
import { lineHeight } from '../../paint/ops.js'
import type { PaintColor } from '../../paint/palette.js'
import type { Drawing, Env, Hit, Painter } from '../env.js'
import { children, formatNumber, isElement, num, str, THEME } from '../env.js'
import { chevron, column, EMPTY, label, line, mark, oval, paragraph, rect, round, seg, tick } from '../kit.js'
import { childKey, paintNode, register } from '../registry.js'
import { icon } from './content.js'
import { framed, row } from './layout.js'

// ─── buttons ─────────────────────────────────────────────────────────────────

const BUTTON_SIZES: Record<string, { h: number; size: TextSize; pad: number }> = {
  'extra-small': { h: 28, size: 10, pad: 10 },
  small: { h: 34, size: 12, pad: 14 },
  medium: { h: 42, size: 14, pad: 20 },
  large: { h: 50, size: 16, pad: 24 },
}

export function buttonWidth(node: ElementNode): number {
  const s = BUTTON_SIZES[str(node.props.size, 'medium')] ?? BUTTON_SIZES.medium!
  return Math.ceil(textWidth(str(node.props.label), s.size, true)) + 2 * s.pad
}

export function button(
  text: string,
  variant: string,
  destructive: boolean,
  size: string,
  x: number,
  y: number,
  w: number,
  key: string,
  run: Hit['run'],
  sends?: string,
): Drawing {
  const s = BUTTON_SIZES[size] ?? BUTTON_SIZES.medium!
  const tone: PaintColor = destructive ? THEME.danger : THEME.accent
  const ops: Op[] = []
  const ty = y + (s.h - lineHeight(s.size)) / 2
  if (variant === 'secondary') {
    ops.push(round(key, x, y, w, s.h, tone, 'White'))
    ops.push(label(key, x, ty, w, text, { size: s.size, bold: true, color: tone }, 'center'))
  } else if (variant === 'tertiary') {
    ops.push(label(key, x, ty, w, text, { size: s.size, bold: true, color: tone }, 'center'))
  } else {
    ops.push(round(key, x, y, w, s.h, undefined, tone))
    ops.push(label(key, x, ty, w, text, { size: s.size, bold: true, color: THEME.onAccent }, 'center'))
  }
  return {
    h: s.h,
    w,
    ops,
    hits: [{ x, y, w, h: s.h, key, kind: 'button', label: text, ...(run ? { run } : {}), ...(sends ? { sends } : {}) }],
  }
}

/** The message a button sends to the model: its `@ToAssistant` step, or its label when it has no action at all. */
export function sendsOf(action: unknown, label: string): string | undefined {
  if (action === undefined || action === null) return label
  const steps = (action as { steps?: { type?: string; message?: unknown }[] }).steps
  const step = Array.isArray(steps) ? steps.find((x) => x?.type === 'continue_conversation') : undefined
  return step ? (typeof step.message === 'string' && step.message ? step.message : label) : undefined
}

const Button: Painter = (node, x, y, w, env, key) => {
  const text = str(node.props.label)
  const bw = Math.min(buttonWidth(node), w)
  return button(
    text,
    str(node.props.variant, 'primary'),
    node.props.type === 'destructive',
    str(node.props.size, 'medium'),
    x,
    y,
    bw,
    key,
    () => env.act(text, node.props.action),
    sendsOf(node.props.action, text),
  )
}

const Buttons: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.buttons)
  if (node.props.direction === 'column') {
    return column(
      items.map((b, i) => (cy: number) => paintNode(b, x, cy, w, env, childKey(b, key, i))),
      y,
      10,
    )
  }
  return row(items, x, y, w, 10, env, key)
}

const IconButton: Painter = (node, x, y, _w, env, key) => {
  const s = BUTTON_SIZES[str(node.props.size, 'medium')] ?? BUTTON_SIZES.medium!
  const variant = str(node.props.variant, 'primary')
  const fill: PaintColor | undefined = variant === 'primary' ? THEME.accent : undefined
  const ink: PaintColor = variant === 'primary' ? 'White' : THEME.accent
  const shape =
    node.props.shape === 'circle'
      ? oval(key, x, y, s.h, s.h, variant === 'secondary' ? THEME.accent : undefined, fill)
      : round(key, x, y, s.h, s.h, variant === 'secondary' ? THEME.accent : undefined, fill)
  const name = isElement(node.props.icon) ? str(node.props.icon.props.name) : str(node.props.icon)
  const pad = Math.round(s.h * 0.25)
  const text = str(node.props.name, name)
  return {
    h: s.h,
    w: s.h,
    ops: [shape, ...icon(name, x + pad, y + pad, s.h - 2 * pad, ink, key)],
    hits: [{ x, y, w: s.h, h: s.h, key, kind: 'button', label: text, run: () => env.act(text, node.props.action) }],
  }
}

// ─── form ────────────────────────────────────────────────────────────────────

const Form: Painter = (node, x, y, w, env, key) => {
  const scoped: Env = { ...env, formName: str(node.props.name) }
  const fields = children(node.props.fields)
  const buttons = isElement(node.props.buttons) ? [node.props.buttons] : children(node.props.buttons)
  return column(
    [...fields, ...buttons].map((f, i) => (cy: number) => paintNode(f, x, cy, w, scoped, childKey(f, key, i))),
    y,
    16,
  )
}

/** A unit short enough to follow a slider's value ("kg", ":00", "%"); a longer label only repeats the field's. */
const UNIT = /^\S{1,6}$/

const FormControl: Painter = (node, x, y, w, env, key) => {
  const input = isElement(node.props.input) ? node.props.input : null
  // A slider takes the field's label as its own title, with its short label as the unit after the value: one line.
  if (input?.typeName === 'Slider' && node.props.label) {
    const own = str(input.props.label)
    const slider: ElementNode = { ...input, props: { ...input.props, label: str(node.props.label), unit: UNIT.test(own) ? own : '' } }
    return column(
      [
        (cy) => paintNode(slider, x, cy, w, env, childKey(input, key, 'input')),
        (cy) => (node.props.hint ? paragraph(key, x, cy, w, str(node.props.hint), { size: 12, color: THEME.muted }, 3) : EMPTY),
      ],
      y,
      6,
    )
  }
  return column(
    [
      (cy) => paragraph(key, x, cy, w, str(node.props.label), { size: 12, bold: true, color: THEME.text }, 2),
      (cy) => (input ? paintNode(input, x, cy, w, env, childKey(input, key, 'input')) : EMPTY),
      (cy) => (node.props.hint ? paragraph(key, x, cy, w, str(node.props.hint), { size: 12, color: THEME.muted }, 3) : EMPTY),
    ],
    y,
    6,
  )
}

/** A text box: the value (or the placeholder in grey) inside an outline. Clicking it lets the user type in Paint. */
function textField(node: ElementNode, kind: string, rows: number, x: number, y: number, w: number, env: Env, key: string): Drawing {
  const field = env.field<string>(str(node.props.name), kind, node.props.value)
  const value = field.value === undefined || field.value === null ? '' : str(field.value)
  const size: TextSize = 14
  const lh = lineHeight(size)
  const h = rows * lh + 18
  const shown = node.props.type === 'password' ? '•'.repeat(value.length) : value
  const ops: Op[] = [rect(key, x, y, w, h, THEME.muted)]
  if (shown) ops.push(...paragraph(key, x + 12, y + 9, w - 24, shown, { size, color: THEME.text }, rows).ops)
  else if (node.props.placeholder) ops.push(label(key, x + 12, y + 9, w - 24, str(node.props.placeholder), { size, color: THEME.muted }))
  return {
    h,
    ops,
    hits: [
      {
        x,
        y,
        w,
        h,
        key,
        kind: 'input',
        label: str(node.props.name),
        input: { x: x + 12, y: y + 9, w: w - 24, size, multiline: rows > 1, set: (v) => field.set(v) },
      },
    ],
  }
}

const Input: Painter = (node, x, y, w, env, key) => textField(node, 'Input', 1, x, y, w, env, key)
const TextArea: Painter = (node, x, y, w, env, key) =>
  textField(node, 'TextArea', Math.max(2, Math.min(8, num(node.props.rows, 3))), x, y, w, env, key)

const DatePicker: Painter = (node, x, y, w, env, key) => {
  const field = env.field<unknown>(str(node.props.name), 'DatePicker', node.props.value)
  const v = field.value
  const text = Array.isArray(v)
    ? v.map((d) => str(d)).join(' – ')
    : v && typeof v === 'object'
      ? Object.values(v as object)
          .map((d) => str(d))
          .join(' – ')
      : str(v)
  const h = 42
  const ops: Op[] = [rect(key, x, y, w, h, THEME.muted)]
  ops.push(
    label(
      key,
      x + 12,
      y + 8,
      w - 60,
      text || (node.props.mode === 'range' ? 'Pick dates (YYYY-MM-DD – YYYY-MM-DD)' : 'Pick a date (YYYY-MM-DD)'),
      { size: 14, color: text ? THEME.text : THEME.muted },
    ),
  )
  // A small calendar: a box with a bar across its top.
  ops.push(rect(key, x + w - 36, y + 11, 22, 20, THEME.accent), rect(key, x + w - 36, y + 11, 22, 6, undefined, THEME.accent))
  return {
    h,
    ops,
    hits: [
      {
        x,
        y,
        w,
        h,
        key,
        kind: 'input',
        label: str(node.props.name),
        input: {
          x: x + 12,
          y: y + 8,
          w: w - 60,
          size: 14,
          multiline: false,
          set: (s) => {
            const parts = s
              .split(/\s*(?:–|-{1,2}|to)\s*(?=\d{4}-)/)
              .map((p) => p.trim())
              .filter(Boolean)
            field.set(node.props.mode === 'range' ? { from: parts[0], to: parts[1] ?? parts[0] } : s.trim())
          },
        },
      },
    ],
  }
}

const Select: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const field = env.field<string>(str(node.props.name), 'Select', node.props.value)
  const chosen = items.find((it) => str(it.props.value) === str(field.value))
  const h = node.props.size === 'small' ? 36 : node.props.size === 'large' ? 48 : 42
  const ops: Op[] = [rect(key, x, y, w, h, THEME.muted)]
  const ty = y + (h - lineHeight(14)) / 2
  ops.push(
    label(key, x + 12, ty, w - 50, chosen ? str(chosen.props.label) : str(node.props.placeholder, 'Choose…'), {
      size: 14,
      color: chosen ? THEME.text : THEME.muted,
    }),
  )
  const isOpen = env.ui.openSelect === key
  ops.push(...chevron(key, x + w - 22, y + h / 2, THEME.muted, isOpen ? 'up' : 'down'))
  const hits: Hit[] = [
    {
      x,
      y,
      w,
      h,
      key,
      kind: 'select',
      label: str(node.props.name),
      run: () => {
        env.ui.openSelect = isOpen ? null : key
        env.changed()
      },
    },
  ]
  if (!isOpen) return { h, ops, hits }
  // The open list is painted under the box, one row per item.
  const rowH = lineHeight(14) + 14
  const listY = y + h + 4
  const listOps: Op[] = []
  items.forEach((it, i) => {
    const ry = listY + i * rowH
    const k = `${key}/opt${i}`
    const on = it === chosen
    if (on) listOps.push(rect(k, x + 1, ry, w - 2, rowH, undefined, THEME.soft))
    listOps.push(label(k, x + 14, ry + 7, w - 28, str(it.props.label), { size: 14, bold: on, color: THEME.text }))
    hits.push({
      x,
      y: ry,
      w,
      h: rowH,
      key: k,
      kind: 'option',
      label: str(it.props.label),
      run: () => {
        env.ui.openSelect = null
        field.set(str(it.props.value))
      },
    })
  })
  const listH = items.length * rowH
  return { h: h + 4 + listH, ops: [...ops, ...listOps, rect(key, x, listY, w, listH, THEME.accent)], hits }
}

// ─── slider ──────────────────────────────────────────────────────────────────

function decimals(step: number): number {
  const s = String(step)
  return s.includes('.') ? s.length - s.indexOf('.') - 1 : 0
}

export function snap(v: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, v))
  const snapped = step > 0 ? min + Math.round((clamped - min) / step) * step : clamped
  return Number(Math.min(max, snapped).toFixed(decimals(step)))
}

const Slider: Painter = (node, x, y, w, env, key) => {
  const min = num(node.props.min, 0)
  const max = Math.max(num(node.props.max, 100), min + 1e-9)
  const step = num(node.props.step, node.props.variant === 'discrete' ? 1 : (max - min) / 100)
  const field = env.field<number[]>(str(node.props.name), 'Slider', node.props.value)
  const fallback = Array.isArray(node.props.defaultValue) ? (node.props.defaultValue as unknown[]).map((v) => num(v, min)) : [min]
  const values = (Array.isArray(field.value) ? field.value : typeof field.value === 'number' ? [field.value] : fallback).map((v) =>
    num(v, min),
  )
  const unit = str(node.props.unit)
  const suffix = unit ? (/^[A-Za-z]/.test(unit) ? ` ${unit}` : unit) : ''
  const shown = values.map((v) => formatNumber(snap(v, min, max, step)) + suffix).join(' – ')
  const ops: Op[] = []
  let top = y
  const title = str(node.props.label)
  const lh = lineHeight(14)
  const vw = textWidth(shown, 14, true) + 8
  if (title) ops.push(label(key, x, top, w - vw - 12, title, { size: 14, color: THEME.text }))
  ops.push(line(key, x + w - vw, top, vw, shown, { size: 14, bold: true, color: THEME.accent }, 'right'))
  top += lh + 10
  const thumb = 24
  const x0 = x + thumb / 2
  const x1 = x + w - thumb / 2
  const cy = top + thumb / 2
  const at = (v: number) => x0 + ((snap(v, min, max, step) - min) / (max - min)) * (x1 - x0)
  ops.push(seg(key, x0, cy, x1, cy, THEME.border, 5))
  const fillFrom = values.length > 1 ? at(Math.min(...values)) : x0
  const fillTo = at(Math.max(...values))
  if (fillTo > fillFrom + 1) ops.push(seg(key, fillFrom, cy, fillTo, cy, THEME.accent, 5))
  const steps = (max - min) / step
  if (node.props.variant === 'discrete' && steps <= 20) {
    for (let i = 0; i <= steps; i++) {
      const tx = x0 + (i / steps) * (x1 - x0)
      ops.push(
        mark(
          key,
          [
            [tx, cy + thumb / 2 + 2],
            [tx, cy + thumb / 2 + 8],
          ],
          THEME.muted,
        ),
      )
    }
  }
  for (const v of values) ops.push(oval(key, at(v) - thumb / 2, cy - thumb / 2, thumb, thumb, THEME.accent, 'White', 3))
  const lo = formatNumber(min)
  const hi = formatNumber(max)
  const below = cy + thumb / 2 + 10
  ops.push(
    line(key, x, below, 80, lo, { size: 12, color: THEME.muted }),
    line(key, x + w - 100, below, 100, hi, { size: 12, color: THEME.muted }, 'right'),
  )
  const h = below + lineHeight(12) - y
  return {
    h,
    ops,
    hits: [
      {
        x,
        y: top - 4,
        w,
        h: thumb + 12,
        key,
        kind: 'slider',
        label: title || str(node.props.name),
        run: ({ x: px }) => {
          const v = snap(min + ((px - x0) / (x1 - x0)) * (max - min), min, max, step)
          if (values.length < 2) return field.set([v])
          // A range moves the thumb nearest the click.
          const next = [...values]
          const nearest = Math.abs(v - next[0]!) <= Math.abs(v - next[next.length - 1]!) ? 0 : next.length - 1
          next[nearest] = v
          field.set(next.sort((a, b) => a - b))
        },
      },
    ],
  }
}

// ─── choices ─────────────────────────────────────────────────────────────────

function choiceRow(mark: Op[], title: string, description: string, x: number, y: number, w: number, key: string): Drawing {
  const text = column(
    [
      (cy) => paragraph(key, x + 34, cy, w - 34, title, { size: 14, bold: true, color: THEME.text }, 2),
      (cy) => (description ? paragraph(key, x + 34, cy, w - 34, description, { size: 12, color: THEME.muted }, 3) : EMPTY),
    ],
    y,
    0,
  )
  return { h: Math.max(text.h, 24), ops: [...mark, ...text.ops], hits: [] }
}

function checkbox(on: boolean, x: number, y: number, key: string): Op[] {
  return on
    ? [rect(key, x, y + 2, 22, 22, undefined, THEME.accent), ...tick(key, x, y + 2, 22, 'White')]
    : [rect(key, x, y + 2, 22, 22, THEME.muted)]
}

function radio(on: boolean, x: number, y: number, key: string): Op[] {
  return on
    ? [oval(key, x, y + 2, 22, 22, THEME.accent, 'White', 3), oval(key, x + 6, y + 8, 10, 10, undefined, THEME.accent)]
    : [oval(key, x, y + 2, 22, 22, THEME.muted)]
}

function switchMark(on: boolean, x: number, y: number, key: string): Op[] {
  return [
    round(key, x, y + 3, 40, 22, undefined, on ? THEME.accent : THEME.border),
    oval(key, on ? x + 21 : x + 3, y + 6, 16, 16, undefined, 'White'),
  ]
}

function booleanGroup(
  node: ElementNode,
  kind: 'CheckBoxGroup' | 'SwitchGroup',
  x: number,
  y: number,
  w: number,
  env: Env,
  key: string,
): Drawing {
  const items = children(node.props.items)
  const field = env.field<Record<string, boolean>>(str(node.props.name), kind, node.props.value)
  const defaults = Object.fromEntries(items.map((it) => [str(it.props.name), it.props.defaultChecked === true]))
  const current: Record<string, boolean> = { ...defaults, ...(field.value && typeof field.value === 'object' ? field.value : {}) }
  const body = column(
    items.map((it, i) => (cy: number) => {
      const name = str(it.props.name)
      const k = childKey(it, key, i)
      const on = current[name] === true
      const mark = kind === 'CheckBoxGroup' ? checkbox(on, x, cy, k) : switchMark(on, x + w - 40, cy, k)
      const d =
        kind === 'CheckBoxGroup'
          ? choiceRow(mark, str(it.props.label), str(it.props.description), x, cy, w, k)
          : switchRow(mark, str(it.props.label, name), str(it.props.description), x, cy, w, k)
      d.hits.push({
        x,
        y: cy,
        w,
        h: d.h,
        key: k,
        kind: kind === 'CheckBoxGroup' ? 'checkbox' : 'switch',
        label: str(it.props.label, name),
        run: () => field.set({ ...current, [name]: !on }),
      })
      return d
    }),
    y,
    12,
  )
  return body
}

function switchRow(mark: Op[], title: string, description: string, x: number, y: number, w: number, key: string): Drawing {
  const text = column(
    [
      (cy) => paragraph(key, x, cy, w - 56, title, { size: 14, bold: true, color: THEME.text }, 2),
      (cy) => (description ? paragraph(key, x, cy, w - 56, description, { size: 12, color: THEME.muted }, 3) : EMPTY),
    ],
    y,
    0,
  )
  return { h: Math.max(text.h, 28), ops: [...mark, ...text.ops], hits: [] }
}

const CheckBoxGroup: Painter = (node, x, y, w, env, key) => booleanGroup(node, 'CheckBoxGroup', x, y, w, env, key)

const SwitchGroup: Painter = (node, x, y, w, env, key) =>
  framed(
    (ix, iy, iw) => booleanGroup(node, 'SwitchGroup', ix, iy, iw, env, key),
    x,
    y,
    w,
    key,
    node.props.variant === 'card' || node.props.variant === 'sunk' ? str(node.props.variant) : 'clear',
    14,
  )

const RadioGroup: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const field = env.field<string>(str(node.props.name), 'RadioGroup', node.props.value)
  const current = field.value ?? (node.props.defaultValue === undefined ? undefined : str(node.props.defaultValue))
  return column(
    items.map((it, i) => (cy: number) => {
      const value = str(it.props.value)
      const k = childKey(it, key, i)
      const d = choiceRow(radio(value === current, x, cy, k), str(it.props.label), str(it.props.description), x, cy, w, k)
      d.hits.push({ x, y: cy, w, h: d.h, key: k, kind: 'radio', label: str(it.props.label), run: () => field.set(value) })
      return d
    }),
    y,
    12,
  )
}

function selected(value: unknown, fallback: unknown): string[] {
  const v = value ?? fallback
  if (Array.isArray(v)) return v.map((x) => str(x))
  return v === undefined || v === null || v === '' ? [] : [str(v)]
}

const Chips: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const multiple = node.props.type === 'multiple'
  const field = env.field<string | string[]>(str(node.props.name), 'Chips', node.props.value)
  const chosen = selected(field.value, node.props.defaultValue)
  const ops: Op[] = []
  const hits: Hit[] = []
  let cx = x
  let cy = y
  const h = 34
  items.forEach((it, i) => {
    const value = str(it.props.value)
    const text = str(it.props.label, value)
    const cw = Math.min(textWidth(text, 12, true) + 30, w)
    if (cx > x && cx + cw > x + w) {
      cx = x
      cy += h + 8
    }
    const k = childKey(it, key, i)
    const on = chosen.includes(value)
    ops.push(round(k, cx, cy, cw, h, on ? undefined : THEME.muted, on ? THEME.accent : 'White'))
    ops.push(
      label(
        k,
        cx,
        cy + (h - lineHeight(12)) / 2,
        cw,
        text,
        { size: 12, bold: true, color: on ? 'White' : it.props.disabled ? THEME.border : THEME.text },
        'center',
      ),
    )
    if (!it.props.disabled) {
      hits.push({
        x: cx,
        y: cy,
        w: cw,
        h,
        key: k,
        kind: 'chip',
        label: text,
        run: () => field.set(multiple ? (on ? chosen.filter((c) => c !== value) : [...chosen, value]) : value),
      })
    }
    cx += cw + 8
  })
  return { h: items.length ? cy + h - y : 0, ops, hits }
}

const OptionCards: Painter = (node, x, y, w, env, key) => {
  const items = children(node.props.items)
  const multiple = node.props.type === 'multiple'
  const field = env.field<string | string[]>(str(node.props.name), 'OptionCards', node.props.value)
  const chosen = selected(field.value, node.props.defaultValue)
  const cols = Math.max(1, Math.min(items.length, Math.floor(w / 200)))
  const gap = 12
  const cw = (w - gap * (cols - 1)) / cols
  const ops: Op[] = []
  const hits: Hit[] = []
  let cy = y
  for (let start = 0; start < items.length; start += cols) {
    let rowH = 0
    items.slice(start, start + cols).forEach((it, j) => {
      const value = str(it.props.value)
      const k = childKey(it, key, start + j)
      const on = chosen.includes(value)
      const cx = x + j * (cw + gap)
      const text = column(
        [
          (ty) => (isElement(it.props.topContent) ? paintNode(it.props.topContent, cx + 14, ty, cw - 28, env, `${k}/top`) : EMPTY),
          (ty) => paragraph(k, cx + 14, ty, cw - 28, str(it.props.title), { size: 14, bold: true, color: THEME.text }, 2),
          (ty) =>
            it.props.subtitle ? paragraph(k, cx + 14, ty, cw - 28, str(it.props.subtitle), { size: 12, color: THEME.muted }, 3) : EMPTY,
        ],
        cy + 14,
        6,
      )
      const h = text.h + 28
      ops.push(...text.ops, rect(k, cx, cy, cw, h, on ? THEME.accent : THEME.border, undefined, on ? 3 : 1))
      if (!it.props.disabled) {
        hits.push({
          x: cx,
          y: cy,
          w: cw,
          h,
          key: k,
          kind: 'chip',
          label: str(it.props.title),
          run: () => field.set(multiple ? (on ? chosen.filter((c) => c !== value) : [...chosen, value]) : value),
        })
      }
      rowH = Math.max(rowH, h)
    })
    cy += rowH + gap
  }
  return { h: items.length ? cy - gap - y : 0, ops, hits }
}

const EditableTable: Painter = (node, x, y, w, env, key) => {
  type ColSpec = { key?: string; header?: string }
  type RowSpec = { id?: string; values?: unknown[] }
  const cols = Array.isArray(node.props.columns) ? (node.props.columns as ColSpec[]) : []
  const rows = Array.isArray(node.props.data) ? (node.props.data as RowSpec[]) : []
  const field = env.field<RowSpec[]>(str(node.props.name, 'table'), 'EditableTable', undefined)
  const data = Array.isArray(field.value) ? field.value : rows
  const n = Math.max(1, cols.length)
  const cw = w / n
  const rowH = lineHeight(14) + 16
  const ops: Op[] = [rect(key, x, y, w, rowH, undefined, 'Light gray')]
  const hits: Hit[] = []
  cols.forEach((c, i) =>
    ops.push(label(key, x + i * cw + 10, y + 8, cw - 20, str(c.header ?? c.key), { size: 14, bold: true, color: THEME.text })),
  )
  data.forEach((r, ri) => {
    const ry = y + (ri + 1) * rowH
    ;(r.values ?? []).slice(0, n).forEach((v, ci) => {
      const k = `${key}/r${ri}c${ci}`
      ops.push(label(k, x + ci * cw + 10, ry + 8, cw - 20, str(v), { size: 14, color: THEME.text }))
      hits.push({
        x: x + ci * cw,
        y: ry,
        w: cw,
        h: rowH,
        key: k,
        kind: 'input',
        label: `${str(cols[ci]?.header)} ${ri + 1}`,
        input: {
          x: x + ci * cw + 10,
          y: ry + 8,
          w: cw - 20,
          size: 14,
          multiline: false,
          set: (value) =>
            field.set(
              data.map((row, j) => (j === ri ? { ...row, values: (row.values ?? []).map((old, k2) => (k2 === ci ? value : old)) } : row)),
            ),
        },
      })
    })
    ops.push(seg(key, x, ry + rowH, x + w, ry + rowH, THEME.border))
  })
  const h = (data.length + 1) * rowH
  ops.push(rect(key, x, y, w, h, THEME.border))
  return { h, ops, hits }
}

register({
  Button,
  Buttons,
  IconButton,
  Form,
  FormControl,
  Input,
  TextArea,
  DatePicker,
  Select,
  Slider,
  CheckBoxGroup,
  SwitchGroup,
  RadioGroup,
  Chips,
  OptionCards,
  EditableTable,
  // Items painted on their own (outside their group) still show their label.
  SelectItem: (n, x, y, w, _e, key) => paragraph(key, x, y, w, str(n.props.label), { size: 14, color: THEME.text }, 2),
  CheckBoxItem: (n, x, y, w, _e, key) =>
    choiceRow(checkbox(n.props.defaultChecked === true, x, y, key), str(n.props.label), str(n.props.description), x, y, w, key),
  RadioItem: (n, x, y, w, _e, key) => choiceRow(radio(false, x, y, key), str(n.props.label), str(n.props.description), x, y, w, key),
  SwitchItem: (n, x, y, w, _e, key) =>
    switchRow(
      switchMark(n.props.defaultChecked === true, x + w - 40, y, key),
      str(n.props.label, str(n.props.name)),
      str(n.props.description),
      x,
      y,
      w,
      key,
    ),
  ChipItem: (n, x, y, w, _e, key) => paragraph(key, x, y, w, str(n.props.label), { size: 12, bold: true, color: THEME.text }, 1),
  OptionCard: (n, x, y, w, _e, key) => paragraph(key, x, y, w, str(n.props.title), { size: 14, bold: true, color: THEME.text }, 2),
})
