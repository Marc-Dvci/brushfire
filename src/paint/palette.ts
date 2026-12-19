/** Paint's 20 swatches, by the names Paint gives them. Every colour Brushfire paints is one of these. */
export const PALETTE = {
  Black: [0, 0, 0],
  Gray: [127, 127, 127],
  'Dark red': [136, 0, 21],
  Red: [237, 28, 36],
  Orange: [255, 127, 39],
  Yellow: [255, 242, 0],
  Green: [34, 177, 76],
  Turquoise: [0, 162, 232],
  Indigo: [63, 72, 204],
  Purple: [163, 73, 164],
  White: [255, 255, 255],
  'Light gray': [195, 195, 195],
  Brown: [185, 122, 87],
  Rose: [255, 174, 201],
  Gold: [255, 201, 14],
  'Light yellow': [239, 228, 176],
  Lime: [181, 230, 29],
  'Light turquoise': [153, 217, 234],
  'Blue-gray': [112, 146, 190],
  Lavender: [200, 191, 231],
} as const satisfies Record<string, readonly [number, number, number]>

export type PaintColor = keyof typeof PALETTE

export const COLORS = Object.keys(PALETTE) as PaintColor[]

export function hex(color: PaintColor): string {
  return '#' + PALETTE[color].map((c) => c.toString(16).padStart(2, '0')).join('')
}

/** Series colours for charts, in order, chosen to stay apart on Paint's palette. */
export const SERIES: PaintColor[] = [
  'Indigo',
  'Orange',
  'Green',
  'Turquoise',
  'Purple',
  'Red',
  'Gold',
  'Brown',
  'Blue-gray',
  'Rose',
]
