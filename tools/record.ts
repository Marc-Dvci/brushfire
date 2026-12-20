// Records a model answer as it streams, for `brushfire --example <name>`.
// Usage: npx tsx tools/record.ts <name> "<question>" [model]
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_MODEL, findKey, GATEWAY, stream } from '../src/model/gateway.js'
import { systemPrompt } from '../src/model/prompt.js'
import type { Recording } from '../src/model/recorded.js'

const [name, question, model = DEFAULT_MODEL] = process.argv.slice(2)
if (!name || !question) throw new Error('Usage: record <name> "<question>" [model]')
const key = findKey()
if (!key) throw new Error('No OpenUI Gateway key')
const started = Date.now()
const chunks: [string, number][] = []
for await (const text of stream({ baseUrl: GATEWAY, model, key }, [
  { role: 'system', content: systemPrompt() },
  { role: 'user', content: question },
])) {
  chunks.push([text, Date.now() - started])
}
const recording: Recording = { question, model, recorded: new Date().toISOString().slice(0, 10), chunks }
writeFileSync(join('examples', `${name}.json`), JSON.stringify(recording, null, 1))
console.log(`${name}: ${chunks.length} chunks in ${(Date.now() - started) / 1000} s`)
console.log(chunks.map((c) => c[0]).join(''))
