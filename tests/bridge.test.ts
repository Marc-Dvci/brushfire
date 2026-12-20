import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { main } from '../src/cli.js'
import { DriverError, PaintHand, pythonCommand, type DriverEvent } from '../src/driver.js'
import { FIXTURES } from './helpers.js'

const standIn = [process.execPath, join(FIXTURES, 'stand-in-driver.mjs')]

describe('the Paint driver, as a child process', () => {
  it('opens, draws, listens and passes events on', async () => {
    const hand = new PaintHand(standIn)
    const events: DriverEvent[] = []
    hand.onEvent((e) => events.push(e))
    expect(await hand.open({ width: 800 })).toEqual({ width: 800, height: 480 })
    expect(await hand.draw([{ kind: 'fill', key: 'a', x: 1, y: 2, color: 'Gold' }], false)).toEqual({ done: 1, seconds: 0 })
    await hand.listen()
    await hand.type({ x: 1, y: 2, w: 100, size: 14, multiline: false, field: 'name' })
    await hand.snapshot('x.png')
    expect(await hand.where()).toEqual({ x: 178, y: 302, width: 640, height: 480 })
    await hand.userType('Ada')
    await new Promise((r) => setTimeout(r, 50))
    expect(events).toEqual([
      { event: 'click', x: 5, y: 6 },
      { event: 'typed', field: 'name', text: 'Ada' },
    ])
    await hand.close()
  })

  it('turns a refused request into a DriverError that says how far the draw got', async () => {
    const hand = new PaintHand(standIn)
    const failure = await hand
      .draw(
        [
          { kind: 'fill', key: 'a', x: 1, y: 2, color: 'Gold' },
          { kind: 'fill', key: 'pause', x: 1, y: 2, color: 'Gold' },
        ],
        false,
      )
      .catch((e) => e)
    expect(failure).toBeInstanceOf(DriverError)
    expect(failure).toMatchObject({ code: 'user_active', done: 1 })
    await hand.close()
  })

  it('fails every waiting request when the driver stops', async () => {
    const hand = new PaintHand(standIn) as unknown as { call: (cmd: string) => Promise<unknown> }
    const failure = (await hand.call('crash').catch((e: unknown) => e)) as DriverError
    expect(failure).toMatchObject({ code: 'driver_exit' })
    expect(String(failure.message)).toContain('stand-in driver ready')
  })
})

describe('the Python that runs the driver', () => {
  const kept = process.env.BRUSHFIRE_PYTHON
  afterEach(() => {
    if (kept === undefined) delete process.env.BRUSHFIRE_PYTHON
    else process.env.BRUSHFIRE_PYTHON = kept
  })

  it('is BRUSHFIRE_PYTHON when set, else the project venv or the launcher', () => {
    process.env.BRUSHFIRE_PYTHON = 'C:/Python/python.exe'
    expect(pythonCommand()).toEqual(['C:/Python/python.exe'])
    delete process.env.BRUSHFIRE_PYTHON
    expect(pythonCommand()[0]).toMatch(/python|py/i)
  })
})

describe('the command line', () => {
  const log: string[] = []
  const original = console.log
  afterEach(() => {
    console.log = original
    log.length = 0
  })
  const capture = () => {
    console.log = (...args: unknown[]) => void log.push(args.join(' '))
  }

  it('explains itself', async () => {
    capture()
    expect(await main([])).toBe(0)
    expect(log.join('\n')).toContain('brushfire --example turkey')
  })

  it('lists the recorded answers', async () => {
    capture()
    expect(await main(['--list'])).toBe(0)
    expect(log.join('\n')).toMatch(/^turkey\s+I'm roasting a 6 kg turkey/m)
  })

  it('writes the picture Paint would paint, with no Paint', async () => {
    capture()
    const out = join(mkdtempSync(join(tmpdir(), 'brushfire-')), 'turkey.png')
    expect(await main(['--example', 'turkey', '--speed', '0', '--size', '1600x900', '--preview', out])).toBe(0)
    expect(existsSync(out)).toBe(true)
    expect(readFileSync(out).subarray(1, 4).toString()).toBe('PNG')
    expect(log.join('\n')).toMatch(/Wrote .*turkey\.png: \d+ ops/)
  })

  it('asks for a key before calling the model', async () => {
    const env = { ...process.env }
    process.env.THESYS_API_KEY = ''
    process.env.USERPROFILE = process.env.HOME = mkdtempSync(join(tmpdir(), 'brushfire-home-'))
    const errors: string[] = []
    const err = console.error
    console.error = (m: string) => void errors.push(m)
    try {
      expect(await main(['How', 'long?'])).toBe(2)
      expect(errors.join('')).toContain('--example turkey')
    } finally {
      console.error = err
      Object.assign(process.env, env)
    }
  })
})
