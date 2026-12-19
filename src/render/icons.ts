import type { Op } from '../paint/ops.js'
import type { PaintColor } from '../paint/palette.js'
import { mark, oval } from './kit.js'

/**
 * Pictograms for common icon names (OpenUI's default library takes Lucide names), drawn the way a person would in
 * Paint: a coloured disc, then a few pencil strokes in white. Points are in a unit square laid over the disc.
 */
type Point = [number, number]
type Glyph = { strokes: Point[][]; dots?: [number, number, number][] }

function ring(cx: number, cy: number, r: number, n = 16): Point[] {
  return Array.from(
    { length: n + 1 },
    (_, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)] as Point,
  )
}

const GLYPHS: Record<string, Glyph> = {
  clock: {
    strokes: [
      ring(0.5, 0.5, 0.3),
      [
        [0.5, 0.32],
        [0.5, 0.5],
        [0.65, 0.6],
      ],
    ],
  },
  thermometer: {
    strokes: [
      [
        [0.5, 0.2],
        [0.5, 0.62],
      ],
    ],
    dots: [[0.5, 0.68, 0.11]],
  },
  flame: {
    strokes: [
      [
        [0.5, 0.18],
        [0.66, 0.42],
        [0.7, 0.6],
        [0.62, 0.74],
        [0.5, 0.8],
        [0.38, 0.74],
        [0.3, 0.6],
        [0.36, 0.44],
        [0.44, 0.52],
        [0.5, 0.18],
      ],
    ],
  },
  calendar: {
    strokes: [
      [
        [0.26, 0.3],
        [0.74, 0.3],
        [0.74, 0.76],
        [0.26, 0.76],
        [0.26, 0.3],
      ],
      [
        [0.26, 0.43],
        [0.74, 0.43],
      ],
      [
        [0.38, 0.2],
        [0.38, 0.34],
      ],
      [
        [0.62, 0.2],
        [0.62, 0.34],
      ],
    ],
  },
  utensils: {
    strokes: [
      [
        [0.3, 0.2],
        [0.3, 0.4],
        [0.38, 0.46],
        [0.46, 0.4],
        [0.46, 0.2],
      ],
      [
        [0.38, 0.46],
        [0.38, 0.8],
      ],
      [
        [0.64, 0.8],
        [0.64, 0.2],
        [0.72, 0.36],
        [0.64, 0.52],
      ],
    ],
  },
  gift: {
    strokes: [
      [
        [0.24, 0.42],
        [0.76, 0.42],
        [0.76, 0.78],
        [0.24, 0.78],
        [0.24, 0.42],
      ],
      [
        [0.5, 0.42],
        [0.5, 0.78],
      ],
      [
        [0.5, 0.42],
        [0.36, 0.26],
        [0.5, 0.34],
        [0.64, 0.26],
        [0.5, 0.42],
      ],
    ],
  },
  info: {
    strokes: [
      [
        [0.5, 0.46],
        [0.5, 0.76],
      ],
    ],
    dots: [[0.5, 0.29, 0.06]],
  },
  alert: {
    strokes: [
      [
        [0.5, 0.2],
        [0.5, 0.58],
      ],
    ],
    dots: [[0.5, 0.72, 0.06]],
  },
  user: {
    strokes: [
      ring(0.5, 0.36, 0.13, 12),
      [
        [0.24, 0.8],
        [0.3, 0.62],
        [0.5, 0.55],
        [0.7, 0.62],
        [0.76, 0.8],
      ],
    ],
  },
  home: {
    strokes: [
      [
        [0.2, 0.52],
        [0.5, 0.24],
        [0.8, 0.52],
      ],
      [
        [0.3, 0.44],
        [0.3, 0.78],
        [0.7, 0.78],
        [0.7, 0.44],
      ],
    ],
  },
  pin: {
    strokes: [
      [
        [0.5, 0.82],
        [0.32, 0.52],
        [0.32, 0.36],
        [0.4, 0.24],
        [0.5, 0.2],
        [0.6, 0.24],
        [0.68, 0.36],
        [0.68, 0.52],
        [0.5, 0.82],
      ],
    ],
    dots: [[0.5, 0.4, 0.07]],
  },
  search: {
    strokes: [
      ring(0.44, 0.44, 0.18, 14),
      [
        [0.57, 0.57],
        [0.78, 0.78],
      ],
    ],
  },
  weight: {
    strokes: [
      [
        [0.28, 0.78],
        [0.36, 0.38],
        [0.64, 0.38],
        [0.72, 0.78],
        [0.28, 0.78],
      ],
      ring(0.5, 0.28, 0.08, 10),
    ],
  },
  snowflake: {
    strokes: [
      [
        [0.5, 0.18],
        [0.5, 0.82],
      ],
      [
        [0.23, 0.34],
        [0.77, 0.66],
      ],
      [
        [0.23, 0.66],
        [0.77, 0.34],
      ],
    ],
  },
  sun: {
    strokes: [
      ring(0.5, 0.5, 0.14, 12),
      [
        [0.5, 0.14],
        [0.5, 0.26],
      ],
      [
        [0.5, 0.74],
        [0.5, 0.86],
      ],
      [
        [0.14, 0.5],
        [0.26, 0.5],
      ],
      [
        [0.74, 0.5],
        [0.86, 0.5],
      ],
    ],
  },
  leaf: {
    strokes: [
      [
        [0.24, 0.78],
        [0.3, 0.46],
        [0.52, 0.28],
        [0.78, 0.22],
        [0.72, 0.5],
        [0.52, 0.7],
        [0.24, 0.78],
      ],
      [
        [0.24, 0.78],
        [0.6, 0.42],
      ],
    ],
  },
  mail: {
    strokes: [
      [
        [0.22, 0.3],
        [0.78, 0.3],
        [0.78, 0.72],
        [0.22, 0.72],
        [0.22, 0.3],
      ],
      [
        [0.22, 0.3],
        [0.5, 0.54],
        [0.78, 0.3],
      ],
    ],
  },
  trophy: {
    strokes: [
      [
        [0.3, 0.22],
        [0.7, 0.22],
        [0.66, 0.46],
        [0.5, 0.56],
        [0.34, 0.46],
        [0.3, 0.22],
      ],
      [
        [0.5, 0.56],
        [0.5, 0.72],
      ],
      [
        [0.34, 0.78],
        [0.66, 0.78],
      ],
    ],
  },
  book: {
    strokes: [
      [
        [0.5, 0.3],
        [0.22, 0.24],
        [0.22, 0.72],
        [0.5, 0.78],
        [0.78, 0.72],
        [0.78, 0.24],
        [0.5, 0.3],
        [0.5, 0.78],
      ],
    ],
  },
  chart: {
    strokes: [
      [
        [0.3, 0.78],
        [0.3, 0.52],
      ],
      [
        [0.5, 0.78],
        [0.5, 0.26],
      ],
      [
        [0.7, 0.78],
        [0.7, 0.42],
      ],
    ],
  },
  bulb: {
    strokes: [
      [
        [0.42, 0.66],
        [0.36, 0.52],
        [0.32, 0.4],
        [0.38, 0.26],
        [0.5, 0.2],
        [0.62, 0.26],
        [0.68, 0.4],
        [0.64, 0.52],
        [0.58, 0.66],
        [0.42, 0.66],
      ],
      [
        [0.42, 0.76],
        [0.58, 0.76],
      ],
    ],
  },
  cart: {
    strokes: [
      [
        [0.18, 0.26],
        [0.3, 0.26],
        [0.38, 0.62],
        [0.72, 0.62],
        [0.78, 0.36],
        [0.33, 0.36],
      ],
    ],
    dots: [
      [0.42, 0.74, 0.06],
      [0.68, 0.74, 0.06],
    ],
  },
  check: {
    strokes: [
      [
        [0.26, 0.52],
        [0.44, 0.7],
        [0.76, 0.32],
      ],
    ],
  },
  x: {
    strokes: [
      [
        [0.3, 0.3],
        [0.7, 0.7],
      ],
      [
        [0.7, 0.3],
        [0.3, 0.7],
      ],
    ],
  },
  plus: {
    strokes: [
      [
        [0.5, 0.24],
        [0.5, 0.76],
      ],
      [
        [0.24, 0.5],
        [0.76, 0.5],
      ],
    ],
  },
  minus: {
    strokes: [
      [
        [0.24, 0.5],
        [0.76, 0.5],
      ],
    ],
  },
}

/** Lucide names, and the words in them, mapped to a glyph. */
const NAMES: Record<string, string> = {
  clock: 'clock',
  timer: 'clock',
  alarm: 'clock',
  hourglass: 'clock',
  time: 'clock',
  watch: 'clock',
  history: 'clock',
  thermometer: 'thermometer',
  temperature: 'thermometer',
  flame: 'flame',
  fire: 'flame',
  hot: 'flame',
  calendar: 'calendar',
  date: 'calendar',
  schedule: 'calendar',
  utensils: 'utensils',
  fork: 'utensils',
  knife: 'utensils',
  chef: 'utensils',
  cooking: 'utensils',
  soup: 'utensils',
  salad: 'utensils',
  food: 'utensils',
  pizza: 'utensils',
  drumstick: 'utensils',
  gift: 'gift',
  present: 'gift',
  info: 'info',
  help: 'info',
  alert: 'alert',
  warning: 'alert',
  triangle: 'alert',
  octagon: 'alert',
  siren: 'alert',
  user: 'user',
  users: 'user',
  person: 'user',
  contact: 'user',
  baby: 'user',
  home: 'home',
  house: 'home',
  building: 'home',
  pin: 'pin',
  map: 'pin',
  location: 'pin',
  navigation: 'pin',
  search: 'search',
  magnifier: 'search',
  zoom: 'search',
  scale: 'weight',
  weight: 'weight',
  dumbbell: 'weight',
  snowflake: 'snowflake',
  snow: 'snowflake',
  winter: 'snowflake',
  sun: 'sun',
  sunny: 'sun',
  leaf: 'leaf',
  sprout: 'leaf',
  plant: 'leaf',
  vegan: 'leaf',
  carrot: 'leaf',
  apple: 'leaf',
  mail: 'mail',
  email: 'mail',
  envelope: 'mail',
  inbox: 'mail',
  trophy: 'trophy',
  award: 'trophy',
  medal: 'trophy',
  crown: 'trophy',
  book: 'book',
  library: 'book',
  notebook: 'book',
  chart: 'chart',
  bar: 'chart',
  analytics: 'chart',
  activity: 'chart',
  gauge: 'chart',
  lightbulb: 'bulb',
  bulb: 'bulb',
  idea: 'bulb',
  lamp: 'bulb',
  cart: 'cart',
  shopping: 'cart',
  basket: 'cart',
  store: 'cart',
  check: 'check',
  done: 'check',
  success: 'check',
  x: 'x',
  close: 'x',
  cancel: 'x',
  plus: 'plus',
  add: 'plus',
  minus: 'minus',
  remove: 'minus',
}

/** The glyph for an icon name: the whole name, else the first of its words that has one. */
export function glyphFor(name: string): string | undefined {
  const n = name
    .toLowerCase()
    .replace(/^lucide[-:]/, '')
    .replace(/icon$/, '')
  if (NAMES[n]) return NAMES[n]
  for (const word of n.split(/[^a-z]+/)) if (NAMES[word]) return NAMES[word]
  return undefined
}

/** A disc of `color` with the glyph in white pencil strokes, or null when the name has no glyph. */
export function pictogram(name: string, x: number, y: number, size: number, color: PaintColor, key: string): Op[] | null {
  const id = glyphFor(name)
  const glyph = id ? GLYPHS[id] : undefined
  if (!glyph) return null
  const stroke = size >= 34 ? 3 : 2
  const at = ([u, v]: Point): Point => [x + u * size, y + v * size]
  const ops: Op[] = [oval(key, x, y, size, size, undefined, color)]
  for (const s of glyph.strokes) ops.push(mark(key, s.map(at), 'White', stroke))
  // A dot is a short, thick pencil stroke: a shape that small would be too short a drag for Paint.
  for (const [u, v, r] of glyph.dots ?? []) {
    const [cx, cy] = at([u, v])
    ops.push(
      mark(
        key,
        [
          [cx - 1, cy],
          [cx + 1, cy],
        ],
        'White',
        Math.max(3, Math.round(2 * r * size)),
      ),
    )
  }
  return ops
}
