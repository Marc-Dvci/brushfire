// Creates .venv with Python 3.12 or later and installs Brushfire's Paint driver in it.
// It uses the first Python 3.12+ it finds: the py launcher, python, python3, then uv (which can fetch one).
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const VENV = '.venv'
const PYTHON = join(VENV, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status === 0

function version(cmd, args) {
  const r = spawnSync(cmd, [...args, '-c', 'import sys; print(sys.version_info[0] * 100 + sys.version_info[1])'], { encoding: 'utf8' })
  return r.status === 0 ? Number(r.stdout.trim()) : 0
}

function makeVenv() {
  if (existsSync(PYTHON) && version(PYTHON, []) >= 312) return true
  for (const [cmd, args] of [
    ['py', ['-3']],
    ['python', []],
    ['python3', []],
  ]) {
    if (version(cmd, args) >= 312) return run(cmd, [...args, '-m', 'venv', VENV])
  }
  return version('uv', ['run', '--no-project', '--python', '3.12', 'python']) >= 312 && run('uv', ['venv', '--python', '3.12', VENV])
}

if (!makeVenv()) {
  console.error("Brushfire's Paint driver needs Python 3.12 or later: https://www.python.org/downloads/")
  process.exit(1)
}
const pip = existsSync(PYTHON) && spawnSync(PYTHON, ['-m', 'pip', '--version'], { stdio: 'ignore' }).status === 0
const ok = pip
  ? run(PYTHON, ['-m', 'pip', 'install', '-q', '-e', './driver'])
  : run('uv', ['pip', 'install', '-q', '--python', PYTHON, '-e', './driver'])
if (!ok) process.exit(1)
console.log(`Paint driver installed in ${VENV}.`)
