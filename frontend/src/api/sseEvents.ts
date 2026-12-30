import { z } from 'zod'

export const sseEventNames = ['connected', 'parking_updated', 'fee_updated'] as const
const routes = { parking_updated: '/api/parking', fee_updated: '/api/fees' } as const
const timestamp = z.iso.datetime({ offset: true })
export type SseNotice =
  | { name: 'connected'; intent: null }
  | { name: 'parking_updated'; intent: 'parking' }
  | { name: 'fee_updated'; intent: 'fees' }
export type SseDiagnostic = 'unknown_event' | 'invalid_json' | 'invalid_payload' | 'type_mismatch' | 'unsafe_fetch_url'

export function parseSseEvent(name: string, data: unknown): { notice: SseNotice } | { reason: SseDiagnostic } {
  if (name !== 'connected' && name !== 'parking_updated' && name !== 'fee_updated') return { reason: 'unknown_event' }
  if (typeof data !== 'string') return { reason: 'invalid_payload' }
  let value: unknown
  try { value = JSON.parse(data) } catch { return { reason: 'invalid_json' } }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { reason: 'invalid_payload' }
  const payload = value as Record<string, unknown>
  if ((name !== 'connected' || 'type' in payload) && typeof payload.type !== 'string') return { reason: 'invalid_payload' }
  if ('type' in payload && payload.type !== name) return { reason: 'type_mismatch' }
  if ('message' in payload && typeof payload.message !== 'string' ||
      'timestamp' in payload && !timestamp.safeParse(payload.timestamp).success) return { reason: 'invalid_payload' }
  if ('fetch_url' in payload && (name === 'connected' || payload.fetch_url !== routes[name])) {
    return { reason: 'unsafe_fetch_url' }
  }
  // Unknown JSON fields and optional metadata never enter the refresh interface.
  if (name === 'connected') return { notice: { name, intent: null } }
  if (name === 'parking_updated') return { notice: { name, intent: 'parking' } }
  return { notice: { name, intent: 'fees' } }
}
