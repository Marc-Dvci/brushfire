import type { ElementNode, ParseResult } from '@openuidev/lang-core'
import { resolveStateField } from '@openuidev/lang-core'
import { createRendererRuntime, type RendererRuntime, type RendererView, type ToolProviderInput } from '@openuidev/lang-core/runtime'
import { openuiLibrary } from '@openuidev/react-ui/genui-lib'
import type { Field } from './render/env.js'

/** What the answer asked for that leaves the canvas: a new message to the model, or a link. */
export interface OutgoingAction {
  type: string
  message?: string
  url?: string
}

/**
 * One answer, run by OpenUI's own renderer runtime (`@openuidev/lang-core/runtime`) with OpenUI's default
 * component library. Brushfire never evaluates OpenUI Lang itself: the runtime parses, evaluates, keeps state, runs
 * queries and actions; Brushfire reads the evaluated tree and paints it.
 */
export class Answer {
  readonly runtime: RendererRuntime
  private text = ''
  private streaming = true
  private view: RendererView | null = null
  private listeners = new Set<() => void>()
  readonly outgoing: OutgoingAction[] = []

  constructor(tools: ToolProviderInput = null, private readonly onOutgoing: (action: OutgoingAction) => void = () => {}) {
    this.runtime = createRendererRuntime({
      library: openuiLibrary,
      toolProvider: () => tools,
      callbacks: () => ({
        onAction: (event) => {
          const action: OutgoingAction = {
            type: event.type,
            ...(event.humanFriendlyMessage ? { message: event.humanFriendlyMessage } : {}),
            ...(typeof event.params?.url === 'string' ? { url: event.params.url } : {}),
          }
          this.outgoing.push(action)
          this.onOutgoing(action)
        },
        onError: () => {},
      }),
    })
    this.runtime.subscribe(() => this.listeners.forEach((l) => l()))
  }

  /** Called when state, queries or the answer change. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Feeds the answer so far (`done` once the model has finished). Returns the evaluated tree. */
  update(text: string, done: boolean): ElementNode | null {
    this.text = text
    this.streaming = !done
    const first = this.view === null
    this.view = this.runtime.render(text, !done).view
    if (first) this.runtime.mount()
    // The commit applies the answer's $state defaults; the tree read after it shows them.
    this.runtime.commit()
    return this.tree()
  }

  /** The evaluated tree as it is now (after a click, a query, a timer). */
  tree(): ElementNode | null {
    const { view, tree } = this.runtime.render(this.text, this.streaming)
    this.view = view
    this.runtime.commit()
    return tree.root
  }

  get isStreaming(): boolean {
    return this.streaming
  }

  parse(): ParseResult | null {
    return this.runtime.getParseResult()
  }

  source(): string {
    return this.text
  }

  /** A form field or `$binding`, read and written as OpenUI's React components do. */
  field<T>(formName: string | undefined, componentType: string, name: string, binding: unknown): Field<T> {
    const view = this.view
    if (!view) return { value: undefined, set: () => {} }
    const resolved = resolveStateField(
      name,
      binding,
      view.store,
      view.evaluationContext,
      (n: string) => view.getFieldValue(formName, n),
      (n: string, value: unknown) => view.setFieldValue(formName, componentType, n, value, true),
    )
    return { value: resolved.value as T | undefined, set: (value: T) => resolved.setValue(value) }
  }

  /** Runs a Button's action: OpenUI's steps (Set, Reset, Run, ToAssistant, OpenUrl), or a message with its label. */
  async act(label: string, formName: string | undefined, action: unknown): Promise<void> {
    if (!this.view) return
    await this.view.triggerAction(label, formName, action as Parameters<RendererView['triggerAction']>[2])
  }

  /** The current state: `$variables` and form fields. */
  state(): Record<string, unknown> {
    return this.view ? (this.view.store.getSnapshot() as Record<string, unknown>) : {}
  }

  dispose(): void {
    this.runtime.unmount()
  }
}
