import { normalizeBaseUrl } from './config'
import { parseSseEvent, sseEventNames, type SseDiagnostic, type SseNotice } from './sseEvents'

export const sseEndpoint = '/api/parking/events'
export type SseState = 'disabled' | 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error'
type Transport = {
  readonly readyState: number
  addEventListener(name: string, listener: EventListener): void
  removeEventListener(name: string, listener: EventListener): void
  close(): void
}
type Options = {
  enabled?: boolean
  baseUrl?: string
  createSource?: (url: string) => Transport
  onState?: (state: SseState) => void
  onNotice?: (notice: SseNotice) => void
  onDiagnostic?: (reason: SseDiagnostic, eventName: string) => void
  onReconnect?: () => void
}

export function createSseClient(options: Options) {
  const create = options.createSource ?? (url => new EventSource(url))
  let state: SseState = 'disabled'
  let dispose: (() => void) | undefined

  function publish(next: SseState) {
    if (state === next) return
    state = next
    options.onState?.(state)
  }

  return {
    getState: () => state,
    start() {
      if (!options.enabled || dispose) return
      let source: Transport
      try {
        source = create(normalizeBaseUrl(options.baseUrl) + sseEndpoint)
      } catch {
        publish('error')
        return
      }
      const listeners = new Map<string, EventListener>()
      function cleanup() {
        if (dispose !== cleanup) return
        dispose = undefined
        for (const [name, listener] of listeners) source.removeEventListener(name, listener)
        source.close()
      }
      dispose = cleanup
      function listen(name: string, callback: EventListener) {
        const listener: EventListener = event => {
          if (dispose === cleanup) callback(event)
        }
        listeners.set(name, listener)
        source.addEventListener(name, listener)
      }
      listen('open', () => {
        const reconnected = state === 'reconnecting'
        publish('connected')
        if (reconnected && dispose === cleanup) options.onReconnect?.()
      })
      listen('error', () => {
        // Native readyState CLOSED is 2. The error event does not carry an HTTP status.
        if (source.readyState === 2) {
          cleanup()
          publish('error')
        } else {
          publish('reconnecting')
        }
      })
      for (const name of [...sseEventNames, 'message']) {
        listen(name, event => {
          const parsed = parseSseEvent(name, (event as MessageEvent<unknown>).data)
          if ('notice' in parsed) options.onNotice?.(parsed.notice)
          else options.onDiagnostic?.(parsed.reason, name)
        })
      }
      publish('connecting')
    },
    stop() {
      dispose?.()
      if (state !== 'disabled') publish('disconnected')
    },
  }
}
