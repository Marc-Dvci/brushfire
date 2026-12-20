import type { ElementNode } from '@openuidev/lang-core'
import type { ToolProviderInput } from '@openuidev/lang-core/runtime'
import type { DriverEvent, Hand } from './driver.js'
import { DriverError } from './driver.js'
import type { ChatMessage } from './model/gateway.js'
import { stripFence } from './model/gateway.js'
import type { Op } from './paint/ops.js'
import { repaint } from './render/diff.js'
import type { Env, Hit } from './render/env.js'
import { newUiState } from './render/env.js'
import { header, layout, pager, type Canvas, type Layout } from './render/page.js'
import { rootParts, settled, statements } from './render/settle.js'
import { Answer, type OutgoingAction } from './runtime.js'

/** Where the answer's text comes from: the model, or a recording. */
export type Source = (messages: ChatMessage[]) => AsyncIterable<string>

export interface SessionOptions {
  hand: Hand
  source: Source
  system: string
  tools?: ToolProviderInput
  pictures?: Map<string, string>
  /** Stop drawing when the mouse moves too (for runs nobody watches), not only on clicks and keys. */
  strict?: boolean
  log?: (line: string) => void
  /** Waits between retries when the user interrupts the pen. */
  sleep?: (ms: number) => Promise<void>
  /** Told when a part is painted, an answer is finished, a click starts and its repaint ends (for films and logs). */
  events?: (event: SessionEvent) => void
}

export interface SessionEvent {
  kind: 'question' | 'streaming' | 'part' | 'answer' | 'click' | 'repainted' | 'typed'
  /** The question, the part's statement, or the clicked control's label. */
  detail: string
  /** Milliseconds since the epoch. */
  at: number
}

export interface Turn {
  question: string
  program: string
  /** Seconds from the question to the last stroke. */
  seconds: number
  ops: number
}

/**
 * One conversation painted in Paint. The model's answer streams in; each part is painted once it is settled;
 * then the canvas waits for clicks, and a click runs through OpenUI's runtime and repaints only what changed.
 */
export class Session {
  readonly hand: Hand
  canvas: Canvas = { w: 0, h: 0 }
  answer: Answer | null = null
  page = 0
  /** Every op on the canvas now, in the order painted. */
  painted: Op[] = []
  hits: Hit[] = []
  turns: Turn[] = []
  private messages: ChatMessage[] = []
  private ui = newUiState()
  private question = ''
  private busy = false
  private dirty = false
  private pendingSend: OutgoingAction | null = null
  private readonly log: (line: string) => void
  private readonly sleep: (ms: number) => Promise<void>
  private readonly tell: (kind: SessionEvent['kind'], detail: string) => void

  constructor(private readonly options: SessionOptions) {
    this.hand = options.hand
    this.log = options.log ?? (() => {})
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.tell = (kind, detail) => options.events?.({ kind, detail, at: Date.now() })
    this.messages = [{ role: 'system', content: options.system }]
    this.hand.onEvent((event) => void this.onEvent(event))
  }

  async open(size: { width?: number; height?: number; pace?: number } = {}): Promise<Canvas> {
    const opened = await this.hand.open(size)
    this.canvas = { w: opened.width, h: opened.height }
    return this.canvas
  }

  /** What painters read and call. A Form paints its fields with a copy that carries its name: `this` is that copy. */
  env(answer: Answer): Env {
    return {
      ui: this.ui,
      streaming: answer.isStreaming,
      pictures: this.options.pictures ?? new Map(),
      field(name, type, binding) {
        return answer.field(this.formName, type, name, binding)
      },
      act(label, action) {
        return answer.act(label, this.formName, action)
      },
      changed: () => {
        this.dirty = true
      },
    }
  }

  layout(root: ElementNode | null, answer: Answer): Layout {
    return layout(root, this.canvas, this.env(answer))
  }

  /** Asks the model and paints the answer as it streams. */
  async ask(question: string): Promise<Turn> {
    const started = Date.now()
    this.question = question
    this.messages.push({ role: 'user', content: question })
    this.answer?.dispose()
    const answer = new Answer(this.options.tools ?? null, (action) => this.onOutgoing(action))
    this.answer = answer
    this.ui = newUiState()
    this.page = 0
    await this.clearCanvas()
    this.tell('question', question)
    await this.draw(header(question, this.canvas))
    let text = ''
    let paintedParts = 0
    let opsCount = 0
    for await (const chunk of this.options.source(this.messages)) {
      if (!text) this.tell('streaming', question)
      text += chunk
      const program = stripFence(text)
      const root = answer.update(program, false)
      const parse = answer.parse()
      const s = statements(program)
      const unresolved = parse?.meta.unresolved ?? []
      const lay = this.layout(root, answer)
      const parts = lay.pages[0]?.parts ?? []
      // Parts are painted in reading order, each once it is settled.
      const names = rootParts(s)
      while (paintedParts < parts.length) {
        const part = parts[paintedParts]!
        const place = part.key.match(/^root\/(\d+)$/)
        const statement = part.statement ?? (place ? names[Number(place[1])] : undefined)
        if (!settled(statement, s, unresolved, true)) break
        if (parts.length === paintedParts + 1 && !s.body.has(statement ?? '')) break
        await this.draw(part.ops)
        this.tell('part', statement ?? part.key)
        this.hits.push(...part.hits)
        opsCount += part.ops.length
        paintedParts++
      }
    }
    const program = stripFence(text)
    answer.update(program, true)
    this.messages.push({ role: 'assistant', content: program })
    opsCount += await this.refresh()
    const turn: Turn = { question, program, seconds: (Date.now() - started) / 1000, ops: opsCount }
    this.turns.push(turn)
    this.log(`Painted in ${turn.seconds.toFixed(1)} s, ${opsCount} ops`)
    this.tell('answer', question)
    return turn
  }

  /** Lays the answer out again and paints only the difference. Returns how many ops were painted. */
  async refresh(): Promise<number> {
    const answer = this.answer
    if (!answer) return 0
    this.dirty = false
    const lay = this.layout(answer.tree(), answer)
    this.page = Math.min(this.page, lay.pages.length - 1)
    const page = lay.pages[this.page] ?? { parts: [] }
    const pages = pager(this.page, lay.pages.length, this.canvas, (p) => {
      this.page = p
      this.dirty = true
    })
    const next = [...header(this.question, this.canvas), ...page.parts.flatMap((p) => p.ops), ...pages.ops]
    const change = repaint(this.painted, next, this.canvas)
    const erase: Op[] = change.erase.map((b, i) => ({ kind: 'rect', key: `erase/${i}`, x: b.x, y: b.y, w: b.w, h: b.h, fill: 'White' }))
    if (erase.length || change.ops.length) {
      await this.drawRaw([...erase, ...change.ops])
    }
    this.painted = next
    this.hits = [...page.parts.flatMap((p) => p.hits), ...pages.hits]
    return change.ops.length + erase.length
  }

  /** Paints ops and keeps them as the canvas content. */
  private async draw(ops: Op[]): Promise<void> {
    if (!ops.length) return
    await this.drawRaw(ops)
    this.painted.push(...ops)
  }

  /**
   * Paints ops. When the user takes the computer, waits for as long as they use it (the driver brings Paint back only
   * once mouse and keyboard have been still for a moment), then goes on from the op that was not painted.
   */
  private async drawRaw(ops: Op[]): Promise<void> {
    let rest = ops
    let paused = false
    while (rest.length) {
      try {
        await this.hand.draw(rest, this.options.strict ?? false)
        if (paused) this.log('Going on.')
        return
      } catch (error) {
        if (!(error instanceof DriverError) || error.code !== 'user_active') throw error
        if (!paused) this.log('Paused: the user is using the mouse or keyboard.')
        paused = true
        rest = rest.slice(error.done)
        await this.sleep(1500)
      }
    }
  }

  private async clearCanvas(): Promise<void> {
    if (this.painted.length === 0) return
    await this.drawRaw([{ kind: 'rect', key: 'erase/all', x: 8, y: 8, w: this.canvas.w - 16, h: this.canvas.h - 16, fill: 'White' }])
    this.painted = []
    this.hits = []
  }

  /** The topmost hit at a canvas point. */
  hitAt(x: number, y: number): Hit | undefined {
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i]!
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h
    }
    return undefined
  }

  /** A click that came while Paint was busy: it runs as soon as Paint is free (the latest one wins). */
  private queued: { x: number; y: number } | null = null
  /** Clicks run so far, painted and all. */
  clicks = 0
  /** Texts typed into fields so far, painted and all. */
  typings = 0

  /** Nothing being painted and no click waiting. */
  get idle(): boolean {
    return !this.busy && !this.queued
  }

  /** Runs a click as the painted app would, then repaints what changed. */
  async click(x: number, y: number): Promise<Hit | undefined> {
    if (this.busy || !this.answer || this.answer.isStreaming) {
      this.queued = { x, y }
      return undefined
    }
    const hit = this.hitAt(x, y)
    if (!hit) return undefined
    this.busy = true
    try {
      this.log(`Click: ${hit.kind} "${hit.label}"`)
      this.tell('click', hit.label)
      if (hit.input) {
        const field = hit.input
        // Paint's text box opens on an empty field: the placeholder (or the old value) is painted over in white first,
        // so it never shows under the user's typing. The blank is kept as a part of the painting of its own, so the
        // repaint after typing erases what Paint printed there and draws the field again whole.
        const right = Math.min(hit.x + hit.w - 2, field.x + field.w + 6)
        const blank: Op = {
          kind: 'rect',
          key: `typing/${hit.key}`,
          x: hit.x + 2,
          y: hit.y + 2,
          w: right - hit.x - 2,
          h: hit.h - 4,
          fill: 'White',
        }
        await this.drawRaw([blank])
        this.painted.push(blank)
        await this.hand.type({ x: field.x, y: field.y, w: field.w, size: field.size, multiline: field.multiline, field: hit.key })
        this.typing = field.set
        return hit
      }
      await hit.run?.({ x, y })
      await this.settle()
      this.tell('repainted', hit.label)
    } finally {
      this.busy = false
      this.clicks++
    }
    return hit
  }

  private typing: ((value: string) => void) | null = null

  /** After a click: a message for the model starts a new turn, anything else repaints. */
  async settle(): Promise<void> {
    if (this.pendingSend) {
      const action = this.pendingSend
      this.pendingSend = null
      if (action.type === 'continue_conversation' && action.message) {
        await this.ask(action.message)
        return
      }
    }
    await this.refresh()
    // A tab or a page button asks for another pass.
    if (this.dirty) await this.refresh()
  }

  private onOutgoing(action: OutgoingAction): void {
    if (action.type === 'continue_conversation') this.pendingSend = action
    if (action.type === 'open_url' && action.url) this.log(`Link: ${action.url}`)
  }

  /** Runs the click that waited while Paint was busy, if any. */
  async drain(): Promise<Hit | undefined> {
    const next = this.queued
    this.queued = null
    return next ? this.click(next.x, next.y) : undefined
  }

  private async onEvent(event: DriverEvent): Promise<void> {
    if (event.event === 'click' && event.x !== undefined && event.y !== undefined) {
      if (this.busy) {
        this.queued = { x: event.x, y: event.y }
        return
      }
      let hit = await this.click(event.x, event.y)
      while (this.queued && !hit?.input) hit = await this.drain()
      if (!hit?.input) await this.hand.listen()
    } else if (event.event === 'typed') {
      const set = this.typing
      this.typing = null
      if (set) set(event.text ?? '')
      this.busy = true
      try {
        // The typed text is already on the canvas, as Paint printed it: the painting now records it too.
        await this.refresh()
        this.tell('typed', event.text ?? '')
      } finally {
        this.busy = false
        this.typings++
      }
      await this.hand.listen()
    }
  }
}
