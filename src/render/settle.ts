/**
 * When is a part of a streaming answer ready to paint?
 *
 * Paint has no undo budget to spare: a part is painted once, when nothing it shows can still change. OpenUI Lang
 * names every statement, and lang-core reports the names still unresolved. A part is settled when its statement
 * is complete (its line has ended) and no statement it reaches is unresolved or still being written.
 */

const STATEMENT = /^(\$?[A-Za-z_][\w]*)\s*=(?!=)/

export interface Statements {
  /** Statement name → its source text. */
  body: Map<string, string>
  /** The statement still being written, when the text does not end with a line break. */
  open: string | null
}

export function statements(text: string): Statements {
  const body = new Map<string, string>()
  let current: string | null = null
  let depth = 0
  let inString: string | null = null
  const lines = text.split('\n')
  lines.forEach((raw) => {
    const m = depth === 0 && !inString ? raw.match(STATEMENT) : null
    if (m) {
      current = m[1]!
      body.set(current, raw.slice(m[0].length))
    } else if (current) {
      body.set(current, body.get(current)! + '\n' + raw)
    }
    // Track brackets outside strings, so a statement spanning lines stays one statement.
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]!
      if (inString) {
        if (ch === '\\') i++
        else if (ch === inString) inString = null
      } else if (ch === '"' || ch === "'" || ch === '`') inString = ch
      else if (ch === '(' || ch === '[' || ch === '{') depth++
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1)
    }
  })
  const ended = text.endsWith('\n') && depth === 0 && !inString
  return { body, open: ended ? null : current }
}

/** Names a statement uses: strings, object keys and member names are left out. */
export function references(source: string): Set<string> {
  const code = source.replace(/"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?/g, ' ')
  return new Set(code.match(/(?<![.\w$@])\$?[A-Za-z_]\w*\b(?!\s*:)/g) ?? [])
}

/** Everything a statement reaches, itself included. */
export function reach(name: string, s: Statements): Set<string> {
  const seen = new Set<string>()
  const stack = [name]
  while (stack.length) {
    const n = stack.pop()!
    if (seen.has(n)) continue
    seen.add(n)
    const src = s.body.get(n)
    if (src === undefined) continue
    for (const ref of references(src)) if (!seen.has(ref)) stack.push(ref)
  }
  return seen
}

/**
 * True when the part made by statement `name` will not change any more.
 * `unresolved` is lang-core's list of names used but not defined yet.
 */
export function settled(name: string | undefined, s: Statements, unresolved: readonly string[], streaming: boolean): boolean {
  if (!streaming) return true
  if (!name) return false
  const reached = reach(name, s)
  if (s.open && reached.has(s.open)) return false
  for (const u of unresolved) if (reached.has(u)) return false
  return true
}

/**
 * The names in the root's list of parts, in order: `root = Stack([title, kpis, banner])` gives title, kpis, banner.
 * A part whose element carries no statement name (it comes out of an expression, `banner = ok ? A() : B()`) is named
 * by its place in that list.
 */
export function rootParts(s: Statements): string[] {
  const root = s.body.get('root')
  const list = root?.match(/\[([^\]]*)\]/)?.[1]
  if (!list) return []
  return list.split(',').map((n) => n.trim())
}
