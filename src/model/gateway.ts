import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ModelConfig {
  baseUrl: string
  model: string
  key: string
}

export const GATEWAY = 'https://api.thesys.dev/v1'
export const DEFAULT_MODEL = 'google/gemini-3.6-flash-free'

/**
 * The key for OpenUI's Gateway: THESYS_API_KEY, else the one the OpenUI CLI saved
 * (`npx @openuidev/cli generate-api-key` writes ~/.thesys/config.json).
 */
export function findKey(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  if (env.THESYS_API_KEY?.trim()) return env.THESYS_API_KEY.trim()
  try {
    const saved = JSON.parse(readFileSync(join(home, '.thesys', 'config.json'), 'utf8')) as { api_key?: unknown }
    return typeof saved.api_key === 'string' && saved.api_key.trim() ? saved.api_key.trim() : null
  } catch {
    return null
  }
}

export class ModelError extends Error {}

/** Streams a chat completion (OpenAI-compatible SSE) and yields the text as it arrives. */
export async function* stream(
  config: ModelConfig,
  messages: ChatMessage[],
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
): AsyncGenerator<string> {
  const response = await fetcher(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json', 'User-Agent': 'brushfire/1.0' },
    body: JSON.stringify({ model: config.model, messages, stream: true, temperature: 0.4 }),
    ...(signal ? { signal } : {}),
  })
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => '')
    throw new ModelError(
      response.status === 401
        ? 'The OpenUI Gateway refused the key (HTTP 401).'
        : `The model service answered HTTP ${response.status}: ${detail.slice(0, 300)}`,
    )
  }
  const decoder = new TextDecoder()
  let buffer = ''
  const reader = response.body.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut: number
    while ((cut = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, cut).trim()
      buffer = buffer.slice(cut + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      try {
        const chunk = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] }
        const text = chunk.choices?.[0]?.delta?.content
        if (text) yield text
      } catch {
        // A keep-alive or a partial line: skipped.
      }
    }
  }
}

/** OpenUI Lang only: models sometimes wrap the program in a code fence. */
export function stripFence(text: string): string {
  const m = text.match(/^\s*```[a-zA-Z-]*\n([\s\S]*?)(\n```\s*)?$/)
  return m ? m[1]! : text
}
