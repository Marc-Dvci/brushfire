// Speaks the Paint driver's protocol (JSON lines on stdin and stdout) with no Paint behind it, for the tests.
import { createInterface } from 'node:readline'

const send = (message) => process.stdout.write(JSON.stringify(message) + '\n')
process.stderr.write('stand-in driver ready\n')
process.stdout.write('not json, skipped\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, cmd, ...body } = JSON.parse(line)
  switch (cmd) {
    case 'open':
      return send({ id, ok: true, result: { width: body.width ?? 640, height: body.height ?? 480 } })
    case 'draw': {
      const stop = (body.ops ?? []).findIndex((op) => op.key === 'pause')
      if (stop >= 0) return send({ id, ok: false, error: { code: 'user_active', message: 'The user moved the mouse', done: stop } })
      return send({ id, ok: true, result: { done: body.ops.length, seconds: 0 } })
    }
    case 'listen':
      send({ id, ok: true, result: { listening: true } })
      return send({ event: 'click', x: 5, y: 6 })
    case 'type':
      send({ id, ok: true, result: { typing: true } })
      return send({ event: 'typed', field: body.field, text: 'Ada' })
    case 'user_type':
      return send({ id, ok: true, result: { typed: true } })
    case 'where':
      return send({ id, ok: true, result: { x: 178, y: 302, width: 640, height: 480 } })
    case 'snapshot':
      return send({ id, ok: true, result: { path: body.path } })
    case 'quit':
      send({ id, ok: true, result: { bye: true } })
      return process.exit(0)
    case 'crash':
      return process.exit(3)
    default:
      return send({ id, ok: false, error: { code: 'unknown_command', message: `No command ${cmd}` } })
  }
})
