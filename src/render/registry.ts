import type { ElementNode } from '@openuidev/lang-core'
import { textWidth } from '../layout/text.js'
import type { Drawing, Env, Painter } from './env.js'
import { str, THEME } from './env.js'
import { label, rect } from './kit.js'

const PAINTERS = new Map<string, Painter>()

export function register(painters: Record<string, Painter>): void {
  for (const [name, painter] of Object.entries(painters)) PAINTERS.set(name, painter)
}

export function painted(): string[] {
  return [...PAINTERS.keys()].sort()
}

/** A child's key: its statement name when it has one (stable while the answer streams), else its path. */
export function childKey(node: ElementNode, parentKey: string, index: number | string): string {
  return node.statementId ? `#${node.statementId}` : `${parentKey}/${index}`
}

/** Paints any element. A component without a painter is drawn as a labelled box, never left out. */
export function paintNode(node: ElementNode, x: number, y: number, w: number, env: Env, key: string): Drawing {
  const painter = PAINTERS.get(node.typeName)
  if (painter) return painter(node, x, y, w, env, key)
  return unknown(node, x, y, w, key)
}

function unknown(node: ElementNode, x: number, y: number, w: number, key: string): Drawing {
  const text = Object.values(node.props)
    .filter((v) => typeof v === 'string' || typeof v === 'number')
    .map((v) => str(v))
    .join(' · ')
  const h = 44
  return {
    h,
    ops: [rect(key, x, y, w, h, THEME.border), label(key, x + 12, y + 9, w - 24, `${node.typeName}${text ? ': ' + text : ''}`, { size: 14, color: THEME.muted })],
    hits: [],
  }
}

/** Natural width of a short text, for things laid out side by side. */
export function natural(text: string, size: 10 | 11 | 12 | 14 | 16 | 18, bold = false): number {
  return Math.ceil(textWidth(text, size, bold))
}
