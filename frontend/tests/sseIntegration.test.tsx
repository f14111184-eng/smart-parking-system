import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRequestCoordinator } from '../src/services/requestCoordinator'
import { createSharedSseController } from '../src/services/sseController'
import { createParkingDataController } from '../src/services/parkingDataController'
import { createFeeDataController } from '../src/services/feeDataController'
import { SseStatus } from '../src/components/SseStatus'

class Source extends EventTarget {
  readyState = 0
  close = vi.fn()
  emit(name: string, data = '{}') { this.dispatchEvent(new MessageEvent(name, { data })) }
  park() { this.emit('parking_updated', '{"type":"parking_updated"}') }
  fees() { this.emit('fee_updated', '{"type":"fee_updated"}') }
}

function setup(sourceMode: 'mock_api' | 'local_sample' = 'mock_api') {
  vi.useFakeTimers()
  const config = { requested_source: sourceMode, baseUrl: sourceMode === 'mock_api' ? 'http://127.0.0.1:8001' : undefined }
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(new Response('failure', { status: 503 }))
  const parking = createParkingDataController(config, fetch)
  const fees = createFeeDataController(config, fetch)
  const source = new Source()
  const factory = vi.fn(() => source)
  const controller = createSharedSseController(config, parking, fees, factory)
  return { source, factory, controller, fetch }
}

afterEach(() => vi.useRealTimers())

it('offline mode has no stream or network calls', async () => {
  const { controller, factory, fetch } = setup('local_sample')
  controller.start()
  await vi.advanceTimersByTimeAsync(2000)
  expect(factory).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
  expect(renderToStaticMarkup(<SseStatus state={controller.getSnapshot()}/>)).toContain('本地資料模式')
  controller.stop()
})

it('first open synchronizes both resources once, and connected is metadata only', async () => {
  const { controller, factory, source, fetch } = setup()
  controller.start()
  controller.start()
  expect(factory).toHaveBeenCalledTimes(1)
  expect(fetch).not.toHaveBeenCalled()
  source.emit('open')
  source.emit('connected')
  await vi.advanceTimersByTimeAsync(100)
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['http://127.0.0.1:8001/api/parking','http://127.0.0.1:8001/api/fees'])
  expect(controller.getSnapshot()).toMatchObject({ connection:'connected',eventName:'connected' })
  expect(renderToStaticMarkup(<SseStatus state={controller.getSnapshot()}/>)).toContain('自動更新已連線')
  controller.stop()
})

it('a slow opening stream allows initial HTTP fallback and synchronizes again after open', async () => {
  const { controller, source, fetch } = setup()
  controller.start()
  await vi.advanceTimersByTimeAsync(1050)
  expect(fetch).toHaveBeenCalledTimes(2)
  source.emit('open')
  await vi.advanceTimersByTimeAsync(100)
  expect(fetch).toHaveBeenCalledTimes(4)
  controller.stop()
})

it('maps independent events, resynchronizes on reconnect, and ignores old events after stop', async () => {
  const { controller, source, fetch } = setup()
  controller.start()
  source.emit('open')
  await vi.advanceTimersByTimeAsync(100)
  fetch.mockClear()
  source.park()
  source.park()
  source.fees()
  source.emit('fee_updated','{"type":"fee_updated","fetch_url":"/api/parking"}')
  await vi.advanceTimersByTimeAsync(100)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(controller.getSnapshot().parking.coalesced).toBe(1)
  expect(controller.getSnapshot().diagnostic).toBe('unsafe_fetch_url')
  source.emit('error')
  expect(controller.getSnapshot().connection).toBe('reconnecting')
  source.emit('open')
  await vi.advanceTimersByTimeAsync(100)
  expect(fetch).toHaveBeenCalledTimes(4)
  source.park()
  controller.stop()
  source.fees()
  await vi.advanceTimersByTimeAsync(1500)
  expect(fetch).toHaveBeenCalledTimes(4)
  expect(source.close).toHaveBeenCalledTimes(1)
})

it('one pending GET follows an active GET, then old completions cannot restart after cancellation', async () => {
  vi.useFakeTimers()
  let finish!: () => void
  const get = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
  const queue = createRequestCoordinator(get,()=>{})
  queue.request()
  await vi.advanceTimersByTimeAsync(40)
  queue.request()
  queue.request()
  expect(get).toHaveBeenCalledTimes(1)
  finish()
  await vi.advanceTimersByTimeAsync(40)
  expect(get).toHaveBeenCalledTimes(2)
  expect(queue.getState().followUps).toBe(1)
  queue.request()
  queue.cancel()
  finish()
  await vi.advanceTimersByTimeAsync(100)
  expect(get).toHaveBeenCalledTimes(2)
})

it('POST follow-on GET consumes only events preceding its start', async () => {
  vi.useFakeTimers()
  const get = vi.fn(async()=>{})
  const queue = createRequestCoordinator(get,()=>{})
  let consume!:()=>void
  let finish!:()=>void
  const manual=queue.run(beforeGet=>{
    consume=beforeGet
    return new Promise(resolve=>{ finish=resolve })
  },false)
  queue.request()
  consume()
  expect(queue.getState().pending).toBe(false)
  queue.request()
  finish()
  await manual
  await vi.advanceTimersByTimeAsync(40)
  expect(get).toHaveBeenCalledTimes(1)
})
