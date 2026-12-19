import { writeFileSync } from 'node:fs'
import type { DriverEvent, Hand } from './driver.js'
import type { Op } from './paint/ops.js'
import { preview } from './paint/preview.js'

/**
 * A canvas in memory: it keeps every op it is given and can write the picture Paint would show. Used by
 * `--preview` (no Paint at hand) and by the tests, which can also click it.
 */
export class MemoryHand implements Hand {
  ops: Op[] = []
  draws: Op[][] = []
  listening = 0
  typed: { x: number; y: number; w: number; field: string }[] = []
  private listeners: ((event: DriverEvent) => void)[] = []

  constructor(private readonly size = { width: 2200, height: 940 }) {}

  async open(size: { width?: number; height?: number } = {}) {
    return { width: size.width ?? this.size.width, height: size.height ?? this.size.height }
  }

  async draw(ops: Op[]) {
    this.ops.push(...ops)
    this.draws.push(ops)
    return { done: ops.length, seconds: 0 }
  }

  async listen() {
    this.listening++
  }

  async type(at: { x: number; y: number; w: number; size: number; multiline: boolean; field: string }) {
    this.typed.push(at)
  }

  async snapshot(path: string) {
    writeFileSync(path, await this.png())
  }

  async png(): Promise<Buffer> {
    return preview(this.ops, this.size.width, this.size.height)
  }

  onEvent(listener: (event: DriverEvent) => void) {
    this.listeners.push(listener)
  }

  /** Sends an event as the driver would (a click, or text the user typed). */
  emit(event: DriverEvent) {
    for (const l of this.listeners) l(event)
  }

  async close() {}
}
