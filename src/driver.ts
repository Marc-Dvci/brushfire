import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Op } from './paint/ops.js'

export interface DriverEvent {
  event: 'click' | 'typing' | 'typed'
  x?: number
  y?: number
  field?: string
  text?: string
}

export class DriverError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly done = 0,
  ) {
    super(message)
  }
}

/** What Brushfire needs from a canvas: the real Paint (through the Python driver) or a recorder in the tests. */
export interface Hand {
  open(size?: { width?: number; height?: number; pace?: number }): Promise<{ width: number; height: number }>
  draw(ops: Op[], strict: boolean): Promise<{ done: number; seconds: number }>
  listen(): Promise<void>
  type(at: { x: number; y: number; w: number; size: number; multiline: boolean; field: string }): Promise<void>
  snapshot(path: string): Promise<void>
  onEvent(listener: (event: DriverEvent) => void): void
  close(): Promise<void>
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The Python that runs the driver: BRUSHFIRE_PYTHON, the project's .venv, or `py`/`python` on the PATH. */
export function pythonCommand(): string[] {
  if (process.env.BRUSHFIRE_PYTHON) return [process.env.BRUSHFIRE_PYTHON]
  const venv = join(ROOT, '.venv', 'Scripts', 'python.exe')
  if (existsSync(venv)) return [venv]
  return process.platform === 'win32' ? ['py', '-3.12'] : ['python3']
}

/** The Python driver as a child process, spoken to in JSON lines. */
export class PaintHand implements Hand {
  private child: ChildProcessWithoutNullStreams
  private next = 1
  private waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private listeners: ((event: DriverEvent) => void)[] = []
  private stderr = ''

  constructor(command = pythonCommand()) {
    const [exe, ...args] = command
    this.child = spawn(exe!, [...args, '-m', 'brushfire_paint'], { cwd: join(ROOT, 'driver'), stdio: 'pipe', windowsHide: true })
    this.child.stderr.on('data', (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-4000)))
    createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line))
    this.child.on('exit', (code) => {
      for (const { reject } of this.waiting.values())
        reject(new DriverError('driver_exit', `The Paint driver stopped (code ${code}). ${this.stderr.trim()}`))
      this.waiting.clear()
    })
  }

  private receive(line: string): void {
    let message: { id?: number; ok?: boolean; result?: unknown; error?: { code: string; message: string; done?: number }; event?: string }
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.event) {
      for (const l of this.listeners) l(message as DriverEvent)
      return
    }
    const pending = message.id === undefined ? undefined : this.waiting.get(message.id)
    if (!pending) return
    this.waiting.delete(message.id!)
    if (message.ok) pending.resolve(message.result)
    else
      pending.reject(
        new DriverError(message.error?.code ?? 'driver_error', message.error?.message ?? 'The driver failed', message.error?.done ?? 0),
      )
  }

  private call<T>(cmd: string, body: Record<string, unknown> = {}): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject })
      this.child.stdin.write(JSON.stringify({ id, cmd, ...body }) + '\n')
    })
  }

  open(size: { width?: number; height?: number; pace?: number } = {}) {
    return this.call<{ width: number; height: number }>('open', size)
  }

  draw(ops: Op[], strict: boolean) {
    return this.call<{ done: number; seconds: number }>('draw', { ops, strict })
  }

  async listen() {
    await this.call('listen')
  }

  async type(at: { x: number; y: number; w: number; size: number; multiline: boolean; field: string }) {
    await this.call('type', at)
  }

  async snapshot(path: string) {
    await this.call('snapshot', { path })
  }

  /** Types text as the user would, in the text box Paint has open. */
  async userType(text: string) {
    await this.call('user_type', { text })
  }

  /** Where Paint shows the canvas on the screen, in physical pixels. */
  where() {
    return this.call<{ x: number; y: number; width: number; height: number }>('where')
  }

  /** Moves the real mouse to a canvas point, gliding, and clicks there as the user would. */
  async userClick(x: number, y: number, glide = 0.6) {
    await this.call('user_click', { x, y, glide })
  }

  onEvent(listener: (event: DriverEvent) => void) {
    this.listeners.push(listener)
  }

  async close() {
    try {
      await this.call('quit')
    } finally {
      this.child.kill()
    }
  }
}
