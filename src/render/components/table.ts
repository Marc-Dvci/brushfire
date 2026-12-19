import { textWidth } from '../../layout/text.js'
import type { Op } from '../../paint/ops.js'
import { lineHeight } from '../../paint/ops.js'
import type { Hit, Painter } from '../env.js'
import { children, isElement, str, THEME } from '../env.js'
import { EMPTY, label, rect, seg } from '../kit.js'
import { paintNode, register } from '../registry.js'

/** Most rows a table paints; the rest are counted on a last line. */
export const MAX_ROWS = 14

interface Column {
  label: string
  cells: unknown[]
  numeric: boolean
}

/** Column widths from their content, shrunk in proportion when the table is narrower than its text. */
export function columnWidths(columns: { label: string; cells: string[] }[], width: number, pad: number): number[] {
  const natural = columns.map((c) => Math.max(textWidth(c.label, 14, true), ...c.cells.map((t) => textWidth(t, 14))) + 2 * pad)
  const total = natural.reduce((s, n) => s + n, 0)
  if (total <= width) return natural.map((n) => n + (width - total) / natural.length)
  const floor = Math.min(70, width / columns.length)
  const flexible = natural.map((n) => Math.max(0, n - floor))
  const spare = width - floor * columns.length
  const flexTotal = flexible.reduce((s, n) => s + n, 0) || 1
  return flexible.map((f) => floor + (f / flexTotal) * spare)
}

const Table: Painter = (node, x, y, w, env, key) => {
  const cols: Column[] = children(node.props.columns).map((c) => {
    const data = Array.isArray(c.props.data) ? (c.props.data as unknown[]) : c.props.data === undefined ? [] : [c.props.data]
    return {
      label: str(c.props.label),
      cells: data,
      numeric: c.props.type === 'number' || (data.length > 0 && data.every((d) => typeof d === 'number')),
    }
  })
  if (!cols.length) return EMPTY
  const pad = 10
  const rows = Math.max(...cols.map((c) => c.cells.length))
  const shown = Math.min(rows, MAX_ROWS)
  const widths = columnWidths(
    cols.map((c) => ({ label: c.label, cells: c.cells.slice(0, shown).map((v) => (isElement(v) ? '' : str(v))) })),
    w,
    pad,
  )
  const lh = lineHeight(14)
  const headH = lh + 16
  const ops: Op[] = [rect(key, x, y, w, headH, undefined, 'Light gray')]
  const hits: Hit[] = []
  let cx = x
  cols.forEach((c, i) => {
    ops.push(
      label(key, cx + pad, y + 8, widths[i]! - 2 * pad, c.label, { size: 14, bold: true, color: THEME.text }, c.numeric ? 'right' : 'left'),
    )
    cx += widths[i]!
  })
  let ry = y + headH
  for (let r = 0; r < shown; r++) {
    let rowH = lh + 14
    const rowOps: Op[] = []
    cx = x
    cols.forEach((c, i) => {
      const cell = c.cells[r]
      const k = `${key}/r${r}c${i}`
      if (isElement(cell)) {
        const d = paintNode(cell, cx + pad, ry + 6, widths[i]! - 2 * pad, env, k)
        rowOps.push(...d.ops)
        hits.push(...d.hits)
        rowH = Math.max(rowH, d.h + 12)
      } else if (cell !== undefined && cell !== null) {
        rowOps.push(
          label(k, cx + pad, ry + 7, widths[i]! - 2 * pad, str(cell), { size: 14, color: THEME.text }, c.numeric ? 'right' : 'left'),
        )
      }
      cx += widths[i]!
    })
    ops.push(...rowOps, seg(key, x, ry + rowH, x + w, ry + rowH, THEME.border))
    ry += rowH
  }
  if (rows > shown) {
    ops.push(label(key, x + pad, ry + 6, w - 2 * pad, `${rows - shown} more rows`, { size: 12, color: THEME.muted }))
    ry += lineHeight(12) + 12
  }
  ops.push(rect(key, x, y, w, ry - y, THEME.border))
  return { h: ry - y, ops, hits }
}

register({
  Table,
  Col: (n, x, y, w, _e, key) => ({
    h: lineHeight(14),
    ops: [label(key, x, y, w, str(n.props.label), { size: 14, bold: true, color: THEME.text })],
    hits: [],
  }),
})
