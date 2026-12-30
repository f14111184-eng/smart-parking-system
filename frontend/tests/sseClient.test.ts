import { describe, expect, it, vi } from 'vitest'
import { parseSseEvent } from '../src/api/sseEvents'
import { createSseClient } from '../src/api/sseClient'

const sampleData = '{"type":"parking_updated","message":"停車資料已更新","fetch_url":"/api/parking","timestamp":"2026-12-25T05:03:44.094274+08:00"}'

describe('SSE Event Adapter', () => {
  it('accepts the supplied sample and only exposes fixed intent', () => {
    expect(parseSseEvent('parking_updated', sampleData)).toEqual({ notice: { name: 'parking_updated', intent: 'parking' } })
  })
  it.each([
    ['connected', '{}', null],
    ['parking_updated', '{"type":"parking_updated","future_field":true}', 'parking'],
    ['fee_updated', '{"type":"fee_updated","fetch_url":"/api/fees"}', 'fees'],
  ])('accepts %s without requiring unspecified metadata', (name, body, intent) => {
    expect(parseSseEvent(name, body)).toEqual({ notice: { name, intent } })
  })
  it.each([
    ['parking_updated', '{', 'invalid_json'],
    ['parking_updated', 'null', 'invalid_payload'],
    ['parking_updated', '{}', 'invalid_payload'],
    ['parking_updated', '{"type":42}', 'invalid_payload'],
    ['parking_updated', '{"type":"fee_updated"}', 'type_mismatch'],
    ['unknown', '{}', 'unknown_event'],
    ['parking_updated', '{"type":"parking_updated","message":0}', 'invalid_payload'],
    ['parking_updated', '{"type":"parking_updated","timestamp":"2026-12-25T05:03:44"}', 'invalid_payload'],
    ['connected', '{"type":"parking_updated"}', 'type_mismatch'],
  ])('rejects %s %s', (name, body, reason) => {
    expect(parseSseEvent(name, body)).toEqual({ reason })
  })
  it.each(['https://example.test/api/parking', '//example.test', '/api/parking?again=1',
    '/api/parking/refresh', '/api/fees', '/%61pi/parking', ' /api/parking'])('rejects path %s', fetch_url => {
    expect(parseSseEvent('parking_updated', JSON.stringify({ type: 'parking_updated', fetch_url })))
      .toEqual({ reason: 'unsafe_fetch_url' })
  })
})

class FakeSource extends EventTarget {
  readyState = 0
  close = vi.fn(() => { this.readyState = 2 })
  emit(name: string, data = '') { this.dispatchEvent(new MessageEvent(name, { data })) }
}

describe('SSE Client', () => {
  function setup() {
    const source = new FakeSource()
    const createSource = vi.fn(() => source)
    const onState = vi.fn(), onNotice = vi.fn(), onDiagnostic = vi.fn(), onReconnect = vi.fn()
    const options = { enabled: true, baseUrl: 'http://localhost:8001/prefix/', createSource, onState, onNotice, onDiagnostic, onReconnect }
    return { ...options, source, options, client: createSseClient(options) }
  }

  it('is disabled by default and rejects invalid Base URL before connecting', () => {
    const { options, createSource } = setup()
    const disabled = createSseClient({ ...options, enabled: undefined })
    disabled.start()
    expect(disabled.getState()).toBe('disabled')
    const invalid = createSseClient({ ...options, baseUrl: 'file:///no' })
    invalid.start()
    expect(invalid.getState()).toBe('error')
    expect(createSource).not.toHaveBeenCalled()
  })

  it('starts once, separates transport open from connected notice, and diagnoses invalid payload', () => {
    const { client, createSource, source, onNotice, onDiagnostic } = setup()
    client.start()
    client.start()
    expect(createSource.mock.calls).toEqual([['http://localhost:8001/prefix/api/parking/events']])
    source.emit('connected', '{}')
    expect(onNotice).toHaveBeenCalledWith({ name: 'connected', intent: null })
    expect(client.getState()).toBe('connecting')
    source.emit('open')
    expect(client.getState()).toBe('connected')
    source.emit('parking_updated', '{')
    expect(onDiagnostic).toHaveBeenCalledWith('invalid_json', 'parking_updated')
    source.emit('parking_updated', sampleData)
    expect(onNotice).toHaveBeenLastCalledWith({ name: 'parking_updated', intent: 'parking' })
  })

  it('leaves reconnection to the native instance and notifies after a successful reconnect', () => {
    const { client, source, createSource, onReconnect, onState } = setup()
    client.start()
    source.emit('error')
    expect(client.getState()).toBe('reconnecting')
    source.emit('open')
    source.emit('error')
    source.emit('open')
    expect(onReconnect).toHaveBeenCalledTimes(2)
    expect(createSource).toHaveBeenCalledTimes(1)
    expect(onState.mock.calls.flat()).toEqual(['connecting', 'reconnecting', 'connected', 'reconnecting', 'connected'])
  })

  it('closes and removes every listener, dropping callbacks captured from the old transport', () => {
    const { options, client, source, onNotice } = setup()
    const add = vi.spyOn(source, 'addEventListener')
    const remove = vi.spyOn(source, 'removeEventListener')
    client.start()
    client.stop()
    client.stop()
    expect(remove.mock.calls).toEqual(add.mock.calls)
    expect(source.close).toHaveBeenCalledTimes(1)
    expect(client.getState()).toBe('disconnected')
    const next = createSseClient({ ...options, baseUrl: 'http://localhost:8002', createSource: () => new FakeSource() })
    next.start()
    source.emit('open')
    source.emit('parking_updated', sampleData)
    const old = add.mock.calls.find(([name]) => name === 'parking_updated')![1] as EventListener
    old(new MessageEvent('parking_updated', { data: sampleData }))
    expect(onNotice).not.toHaveBeenCalled()
    expect(next.getState()).toBe('connecting')
  })

  it('reports terminal error and cleans up when native readyState is CLOSED', () => {
    const { client, source, onReconnect } = setup()
    client.start()
    source.readyState = 2
    source.emit('error')
    source.emit('open')
    expect(client.getState()).toBe('error')
    expect(source.close).toHaveBeenCalledTimes(1)
    expect(onReconnect).not.toHaveBeenCalled()
  })
})
