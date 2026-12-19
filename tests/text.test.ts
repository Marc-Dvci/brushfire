import { describe, expect, it } from 'vitest'
import { fit, textWidth, wrap, PX_PER_POINT } from '../src/layout/text.js'
import { lineHeight, TEXT_SIZES } from '../src/paint/ops.js'

describe('text metrics', () => {
  it('draws a point as 4/3 px, as Paint does at 96 dpi', () => {
    expect(PX_PER_POINT).toBeCloseTo(1.3333, 4)
  })

  // Widths measured in Paint 11.2609 at 100 % zoom (ink extent, Segoe UI), within the side bearings.
  it.each([
    ['Hamburgefonstiv 0123456789', 14, false, 245],
    ['Hamburgefonstiv 0123456789', 28, false, 492],
    ['Hamburgefonstiv 0123456789', 36, false, 632],
    ['Oven time: 4 h 00 min', 28, true, 371],
  ])('matches Paint for %j at %i pt (bold %s)', (text, size, bold, measured) => {
    const w = textWidth(text, size as 14, bold)
    expect(Math.abs(w - measured) / measured).toBeLessThan(0.04)
  })

  it('makes bold text wider than regular', () => {
    expect(textWidth('Roast', 14, true)).toBeGreaterThan(textWidth('Roast', 14, false))
  })

  it('gives an unknown character the average width', () => {
    expect(textWidth('\u4e2d', 14)).toBeGreaterThan(0)
  })

  it('has a line height for every size Paint offers, growing with the size', () => {
    const heights = TEXT_SIZES.map(lineHeight)
    expect(heights).toEqual([...heights].sort((a, b) => a - b))
    expect(lineHeight(14)).toBe(26)
  })
})

describe('wrap', () => {
  it('keeps every line within the width', () => {
    const lines = wrap('Remove the turkey from the fridge one hour before it goes in the oven, so it roasts evenly.', 200, 14)
    expect(lines.length).toBeGreaterThan(2)
    for (const l of lines) expect(textWidth(l, 14)).toBeLessThanOrEqual(200)
    expect(lines.join(' ')).toBe('Remove the turkey from the fridge one hour before it goes in the oven, so it roasts evenly.')
  })

  it('breaks a word longer than a line by characters', () => {
    const lines = wrap('Supercalifragilisticexpialidocious', 80, 14)
    expect(lines.length).toBeGreaterThan(1)
    for (const l of lines) expect(textWidth(l, 14)).toBeLessThanOrEqual(80)
    expect(lines.join('')).toBe('Supercalifragilisticexpialidocious')
  })

  it('keeps line breaks and empty lines', () => {
    expect(wrap('a\n\nb', 500, 14)).toEqual(['a', '', 'b'])
  })
})

describe('fit', () => {
  it('leaves text that fits alone', () => {
    expect(fit('Roast', 200, 14)).toBe('Roast')
  })

  it('cuts text that does not fit, with an ellipsis', () => {
    const cut = fit('Last 1 hour of turkey roast', 120, 14)
    expect(cut.endsWith('…')).toBe(true)
    expect(textWidth(cut, 14)).toBeLessThanOrEqual(120)
  })
})
