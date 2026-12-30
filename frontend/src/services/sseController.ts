import { createSseClient, type SseState } from '../api/sseClient'
import type { SseNotice } from '../api/sseEvents'
import type { DataConfig, createParkingDataController } from './parkingDataController'
import type { createFeeDataController } from './feeDataController'
import { createRequestCoordinator } from './requestCoordinator'

type Parking = Pick<ReturnType<typeof createParkingDataController>, 'getSnapshot' | 'refresh' | 'manualUpdate' | 'cancel'>
type Fees = Pick<ReturnType<typeof createFeeDataController>, 'getSnapshot' | 'refresh' | 'cancel'>

export function createSharedSseController(config: DataConfig, parking: Parking, fees: Fees,
  createSource?: Parameters<typeof createSseClient>[0]['createSource'], now = () => new Date().toISOString()) {
  const enabled = (config.requested_source === 'mock_api' || config.requested_source === 'remote_api' && config.remoteProxy) && !!config.baseUrl && !config.configurationError
  const listeners = new Set<() => void>()
  const parkingQueue = createRequestCoordinator(() => parking.refresh(true), publish)
  const feeQueue = createRequestCoordinator(fees.refresh, publish)
  let connection: SseState = 'disabled'
  let lastOpen: string | null = null
  let lastEvent: string | null = null
  let eventName: SseNotice['name'] | null = null
  let diagnostic: string | null = null
  let active = false
  let initialParkingGeneration = 0
  let initialFeeGeneration = 0
  let startup: ReturnType<typeof setTimeout> | undefined
  function snapshot() {
    return { connection, source: config.requested_source, lastOpen, lastEvent, eventName, diagnostic,
      parking: { ...parkingQueue.getState(), lastSuccess: parking.getSnapshot().last_success_at },
      fees: { ...feeQueue.getState(), lastSuccess: fees.getSnapshot().last_success_at } }
  }
  let state = snapshot()
  function publish() {
    state = snapshot()
    listeners.forEach(listener => listener())
  }
  function sync() {
    parkingQueue.request()
    feeQueue.request()
  }
  function initialFallback() {
    clearTimeout(startup)
    startup = undefined
    if (parkingQueue.getState().generation === initialParkingGeneration) parkingQueue.request()
    if (feeQueue.getState().generation === initialFeeGeneration) feeQueue.request()
  }
  const client = createSseClient({
    enabled, baseUrl: config.baseUrl, createSource,
    onState(next) {
      if (!active) return
      connection = next
      if (next === 'connected') {
        lastOpen = now()
        diagnostic = null
        clearTimeout(startup)
        startup = undefined
        // A pending request has yet to start and can cover this open boundary.
        sync()
      } else if (next === 'error' || next === 'reconnecting') {
        diagnostic = next === 'error' ? '自動更新連線已終止' : '自動更新連線暫時中斷'
        if (!lastOpen) initialFallback()
      }
      publish()
    },
    onNotice(notice) {
      if (!active) return
      lastEvent = now()
      eventName = notice.name
      if (notice.intent === 'parking') parkingQueue.request()
      if (notice.intent === 'fees') feeQueue.request()
      publish()
    },
    onDiagnostic(reason) {
      if (!active) return
      diagnostic = reason
      publish()
    },
  })
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    start() {
      if (active) return
      active = true
      if (enabled) {
        initialParkingGeneration = parkingQueue.getState().generation
        initialFeeGeneration = feeQueue.getState().generation
        startup = setTimeout(initialFallback, 1000)
        client.start()
      } else {
        void parkingQueue.run(() => parking.refresh(), true)
        void feeQueue.run(fees.refresh, true)
      }
    },
    stop() {
      active = false
      clearTimeout(startup)
      client.stop()
      connection = enabled ? 'disconnected' : 'disabled'
      parkingQueue.cancel()
      feeQueue.cancel()
      parking.cancel()
      fees.cancel()
      publish()
    },
    refreshParking: () => active && parkingQueue.run(() => parking.refresh(), true),
    refreshFees: () => active && feeQueue.run(fees.refresh, true),
    manualUpdate: () => active && parkingQueue.run(parking.manualUpdate, false),
  }
}

export type SharedSseState = ReturnType<ReturnType<typeof createSharedSseController>['getSnapshot']>
