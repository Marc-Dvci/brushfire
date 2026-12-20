import type { ElementNode } from '@openuidev/lang-core'
import type { Op, TextSize } from '../paint/ops.js'
import type { PaintColor } from '../paint/palette.js'

/** A painted area the user can click, and what a click there does. */
export interface Hit {
  x: number
  y: number
  w: number
  h: number
  key: string
  /** What the hit is, for the session and the tests. */
  kind: HitKind
  label: string
  /** Runs the click. `at` is the canvas point, for sliders. */
  run?: (at: { x: number; y: number }) => void | Promise<void>
  /** A button that asks the model: the message it sends (OpenUI's `@ToAssistant`, or a button with no action). */
  sends?: string
  /** A text field: the session lets the user type in Paint, then calls `set`. */
  input?: { x: number; y: number; w: number; size: TextSize; multiline: boolean; set: (value: string) => void }
}

export type HitKind =
  | 'button'
  | 'checkbox'
  | 'radio'
  | 'switch'
  | 'slider'
  | 'input'
  | 'select'
  | 'option'
  | 'tab'
  | 'accordion'
  | 'chip'
  | 'card'
  | 'carousel'
  | 'close'

/** What one component paints: its height and the ops and hits at their final canvas positions. */
export interface Drawing {
  h: number
  /** Natural width, for components laid out side by side (buttons, tags). */
  w?: number
  ops: Op[]
  hits: Hit[]
}

export interface Field<T> {
  value: T | undefined
  set: (value: T) => void
}

/** Renderer-owned view state: which tab is open, which accordion rows, which dropdown, which slide. */
export interface UiState {
  tabs: Map<string, string>
  accordion: Map<string, Set<string>>
  openSelect: string | null
  carousel: Map<string, number>
}

export function newUiState(): UiState {
  return { tabs: new Map(), accordion: new Map(), openSelect: null, carousel: new Map() }
}

export interface Env {
  ui: UiState
  /** A form field or a `$binding`, read and written through OpenUI's runtime (in this env's form). */
  field<T>(this: Env, name: string, componentType: string, binding: unknown): Field<T>
  /** Runs a Button's action through OpenUI's runtime (with this env's form). */
  act(this: Env, label: string, action: unknown): Promise<void>
  /** Asks for a repaint after a renderer-only change (a tab, an open dropdown). */
  changed(): void
  formName?: string
  streaming: boolean
  /** Pictures fetched for Image components, by src (a file path on this machine). */
  pictures: Map<string, string>
}

export type Painter = (node: ElementNode, x: number, y: number, w: number, env: Env, key: string) => Drawing

export const GAP: Record<string, number> = { none: 0, xs: 4, s: 8, m: 14, l: 20, xl: 28, '2xl': 40 }

export const THEME = {
  text: 'Black' as PaintColor,
  muted: 'Gray' as PaintColor,
  accent: 'Indigo' as PaintColor,
  onAccent: 'White' as PaintColor,
  border: 'Light gray' as PaintColor,
  soft: 'Lavender' as PaintColor,
  danger: 'Red' as PaintColor,
  pad: 18,
  gap: 14,
} as const

export const TONES: Record<string, { fill: PaintColor; accent: PaintColor; text: PaintColor }> = {
  info: { fill: 'Light turquoise', accent: 'Turquoise', text: 'Black' },
  success: { fill: 'Lime', accent: 'Green', text: 'Black' },
  warning: { fill: 'Gold', accent: 'Orange', text: 'Black' },
  error: { fill: 'Rose', accent: 'Red', text: 'Black' },
  danger: { fill: 'Rose', accent: 'Red', text: 'Black' },
  neutral: { fill: 'White', accent: 'Light gray', text: 'Black' },
}

export function isElement(value: unknown): value is ElementNode {
  return typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'element'
}

export function children(value: unknown): ElementNode[] {
  if (Array.isArray(value)) return value.flatMap((v) => (Array.isArray(v) ? children(v) : isElement(v) ? [v] : []))
  return isElement(value) ? [value] : []
}

export function str(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  if (typeof value === 'string') return value
  if (typeof value === 'number') return formatNumber(value)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (isElement(value)) return str(value.props.text ?? value.props.label ?? value.props.title ?? value.props.value, fallback)
  if (Array.isArray(value)) return value.map((v) => str(v)).join(', ')
  return JSON.stringify(value)
}

export function num(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function formatNumber(n: number): string {
  if (Number.isInteger(n)) return n.toLocaleString('en-US')
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}
