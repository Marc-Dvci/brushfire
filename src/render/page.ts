import type { ElementNode } from '@openuidev/lang-core'
import type { Box, Op } from '../paint/ops.js'
import { bounds, lineHeight } from '../paint/ops.js'
import type { Env, Hit } from './env.js'
import { children, THEME } from './env.js'
import { label, seg } from './kit.js'
import { childKey, paintNode } from './registry.js'
import './components/index.js'

export interface Canvas {
  w: number
  h: number
}

/** One top-level part of the answer, placed on a page. */
export interface Part {
  key: string
  /** The statement that makes it, for deciding when it is settled. */
  statement: string | undefined
  box: Box
  ops: Op[]
  hits: Hit[]
}

export interface Page {
  parts: Part[]
}

export interface Layout {
  pages: Page[]
  columns: number
  columnWidth: number
}

export const MARGIN = 28
export const COLUMN_GAP = 40
export const MIN_COLUMN = 560
/** Room kept at the top of the canvas for the question. */
export const HEADER = lineHeight(14) + 18
/** Room kept at the bottom for the page buttons. */
export const FOOTER = 44

/** The answer's top-level parts: a column Stack's children, else the root itself. */
export function topLevel(root: ElementNode | null): ElementNode[] {
  if (!root) return []
  if (root.typeName === 'Stack' && root.props.direction !== 'row') return children(root.props.children)
  return [root]
}

/** Parts that open an answer as its title, and span the page when they come first. */
const TITLES = new Set(['TextContent', 'CardHeader', 'InlineHeader', 'Header', 'Callout', 'TextCallout'])

function isTitle(node: ElementNode): boolean {
  if (!TITLES.has(node.typeName)) return false
  if (node.typeName === 'TextContent') return /^large/.test(String(node.props.size ?? ''))
  return node.typeName === 'CardHeader' || node.typeName === 'InlineHeader' || node.typeName === 'Header'
}

/**
 * Lays the parts out like a masonry wall: a title that opens the answer spans the page, a row of parts spans it below
 * everything before it when it fits there, and any other part goes in the column that ends highest. A stack with no
 * room left is laid out part by part; anything else with no room starts a new page. Each part's place depends only on
 * the parts before it, so a part painted while the answer streams never has to move. The canvas never scrolls.
 */
export function layout(root: ElementNode | null, canvas: Canvas, env: Env): Layout {
  const columns = Math.max(1, Math.min(3, Math.floor((canvas.w - 2 * MARGIN + COLUMN_GAP) / (MIN_COLUMN + COLUMN_GAP))))
  const columnWidth = Math.floor((canvas.w - 2 * MARGIN - COLUMN_GAP * (columns - 1)) / columns)
  const top = MARGIN + HEADER
  const bottom = canvas.h - MARGIN - FOOTER
  const pages: Page[] = [{ parts: [] }]
  // Where each column of the current page has reached.
  let reached = Array.from({ length: columns }, () => top)
  const at = (col: number) => MARGIN + col * (columnWidth + COLUMN_GAP)
  const place = (node: ElementNode, key: string, x: number, y: number, w: number) => {
    const d = paintNode(node, x, y, w, env, key)
    // A part taller than a whole column keeps what fits; what falls off the canvas is not painted.
    // A line of no length would be a dot-sized shape in Paint, which the next line drawn from that point would grab.
    const ops = d.ops.filter((op) => fits(bounds(op), canvas) && !(op.kind === 'line' && op.x1 === op.x2 && op.y1 === op.y2))
    const hits = d.hits.filter((h) => h.y + h.h <= canvas.h - MARGIN)
    pages[pages.length - 1]!.parts.push({ key, statement: node.statementId, box: { x, y, w, h: d.h }, ops, hits })
    return d.h
  }
  const newPage = () => {
    pages.push({ parts: [] })
    reached = reached.map(() => top)
  }
  const put = (node: ElementNode, key: string, first: boolean): void => {
    if (first && columns > 1 && isTitle(node)) {
      const h = place(node, key, MARGIN, top, canvas.w - 2 * MARGIN)
      reached = reached.map(() => top + h + THEME.gap + 6)
      return
    }
    const parts = children(node.props.children)
    const stack = node.typeName === 'Stack' && parts.length > 1
    if (columns > 1 && stack && node.props.direction === 'row') {
      // A row of parts spans the page below everything painted so far, when it fits there.
      const width = canvas.w - 2 * MARGIN
      const y = Math.max(...reached)
      if (y + paintNode(node, 0, 0, width, env, key).h <= bottom) {
        const h = place(node, key, MARGIN, y, width)
        reached = reached.map(() => y + h + THEME.gap + 10)
        return
      }
    }
    const height = paintNode(node, 0, 0, columnWidth, env, key).h
    // The column that ends highest (the leftmost of equals).
    let col = reached.indexOf(Math.min(...reached))
    if (reached[col]! + height > bottom) {
      // A stack that has no room is laid out part by part; anything else starts a new page.
      if (stack) {
        parts.forEach((child, j) => put(child, childKey(child, key, j), false))
        return
      }
      if (reached[col]! !== top) {
        newPage()
        col = 0
      }
    }
    const y = reached[col]!
    reached[col] = y + place(node, key, at(col), y, columnWidth) + THEME.gap + 10
  }
  topLevel(root).forEach((node, i) => put(node, childKey(node, 'root', i), i === 0))
  return { pages, columns, columnWidth }
}

function fits(b: Box, canvas: Canvas): boolean {
  return b.x >= 8 && b.y >= 8 && b.x + b.w <= canvas.w - 4 && b.y + b.h <= canvas.h - 8
}

/** The question, small and grey, across the top of the canvas. */
export function header(question: string, canvas: Canvas): Op[] {
  if (!question.trim()) return []
  return [
    label('header', MARGIN, MARGIN - 6, canvas.w - 2 * MARGIN, question.trim(), { size: 14, bold: true, color: THEME.muted }),
    seg('header', MARGIN, MARGIN + HEADER - 14, canvas.w - MARGIN, MARGIN + HEADER - 14, THEME.border),
  ]
}

/** Page buttons in the bottom-right corner when the answer needs more than one page. */
export function pager(page: number, count: number, canvas: Canvas, go: (page: number) => void): { ops: Op[]; hits: Hit[] } {
  if (count <= 1) return { ops: [], hits: [] }
  const y = canvas.h - MARGIN - 34
  const text = `Page ${page + 1} of ${count}`
  const ops: Op[] = [label('pager', canvas.w - MARGIN - 330, y + 6, 150, text, { size: 14, bold: true, color: THEME.muted }, 'right')]
  const hits: Hit[] = []
  const button = (x: number, title: string, target: number) => {
    ops.push({ kind: 'round', key: `pager/${title}`, x, y, w: 80, h: 34, outline: THEME.accent, stroke: 1, fill: 'White' })
    ops.push(label(`pager/${title}`, x, y + 5, 80, title, { size: 12, bold: true, color: THEME.accent }, 'center'))
    hits.push({ x, y, w: 80, h: 34, key: `pager/${title}`, kind: 'button', label: title, run: () => go(target) })
  }
  if (page > 0) button(canvas.w - MARGIN - 170, 'Back', page - 1)
  if (page < count - 1) button(canvas.w - MARGIN - 80, 'Next', page + 1)
  return { ops, hits }
}
