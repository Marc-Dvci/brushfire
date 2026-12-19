import { generateSystemPrompt } from '@openuidev/lang-core'
import { openuiLibrary, openuiPromptOptions } from '@openuidev/react-ui/genui-lib'

/**
 * The system prompt: OpenUI's own prompt for its default library (`generateSystemPrompt`, with the library's
 * examples and rules), plus a few lines on where the answer will appear.
 */
export const PAINT_RULES = [
  'Your answer is painted live in Microsoft Paint, one part after another, on a wide canvas that never scrolls.',
  'Write the root as a Stack of at most 7 parts, in reading order: a title, then the useful parts. Each part is a statement of its own.',
  'Keep text short: titles under 50 characters, sentences under 120. Prefer numbers, sliders, checkboxes and buttons to long prose.',
  'Use $variables so sliders, selects, checkboxes and buttons change what the answer shows, computed with expressions.',
  'Images have no src unless one is given: describe them in alt text.',
]

/** A tool the answer may call with Query(), as lang-core's prompt describes it. */
export interface PromptTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  outputSchema: Record<string, unknown>
}

export function systemPrompt(extra: string[] = [], tools: PromptTool[] = []): string {
  return generateSystemPrompt({
    library: openuiLibrary.toSpec(),
    promptOptions: {
      ...openuiPromptOptions,
      bindings: true,
      builtinFunctions: true,
      ...(tools.length ? { tools, toolCalls: true } : {}),
      additionalRules: [...(openuiPromptOptions.additionalRules ?? []), ...PAINT_RULES, ...extra],
    },
  })
}
