import fonts from './fonts.json' with { type: 'json' }
import type { Font, TextSize } from '../paint/ops.js'

type Face = { average: number; widths: Record<string, number> }
const FACES = fonts as Record<string, Face>

/** Paint draws one point as 4/3 px: text is laid out at 96 dpi. */
export const PX_PER_POINT = 4 / 3

function face(font: Font, bold: boolean): Face {
  const name = font === 'Segoe UI' && bold ? 'Segoe UI Semibold' : font
  const found = FACES[name]
  if (!found) throw new Error(`No metrics for ${name}`)
  return found
}

/** Width of a single line of text, in canvas pixels, as Paint will type it. */
export function textWidth(text: string, size: TextSize, bold = false, font: Font = 'Segoe UI'): number {
  const f = face(font, bold)
  let em = 0
  for (const ch of text) em += f.widths[ch] ?? f.average
  return em * size * PX_PER_POINT
}

/** Words onto lines no wider than `width`; a word longer than a line is cut with a hyphen-less break. */
export function wrap(text: string, width: number, size: TextSize, bold = false, font: Font = 'Segoe UI'): string[] {
  const lines: string[] = []
  for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
    const words = paragraph.split(/\s+/).filter((w) => w.length > 0)
    if (words.length === 0) {
      lines.push('')
      continue
    }
    let line = ''
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word
      if (textWidth(candidate, size, bold, font) <= width || !line) {
        line = candidate
        // A single word wider than the line is broken by characters.
        while (textWidth(line, size, bold, font) > width && line.length > 1) {
          let cut = line.length - 1
          while (cut > 1 && textWidth(line.slice(0, cut), size, bold, font) > width) cut--
          lines.push(line.slice(0, cut))
          line = line.slice(cut)
        }
      } else {
        lines.push(line)
        line = word
      }
    }
    lines.push(line)
  }
  return lines
}

/** Cuts text to fit `width`, ending with an ellipsis when something was cut. */
export function fit(text: string, width: number, size: TextSize, bold = false, font: Font = 'Segoe UI'): string {
  if (textWidth(text, size, bold, font) <= width) return text
  let end = text.length
  while (end > 0 && textWidth(text.slice(0, end) + '…', size, bold, font) > width) end--
  return text.slice(0, end).trimEnd() + '…'
}
