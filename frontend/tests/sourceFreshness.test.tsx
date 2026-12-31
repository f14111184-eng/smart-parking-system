import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, test, vi } from 'vitest'
import fixture from '../src/parking_sample.json'
import feeFixture from './fixtures/fees.json'
import { DataStatus } from '../src/components/ParkingData'
import { ParkingList } from '../src/components/ParkingList'
import { FreshnessContext } from '../src/components/Freshness'
import { FeeDataStatus } from '../src/components/FeeDataStatus'
import { SseStatus } from '../src/components/SseStatus'
import { createParkingDataController, resolveDataConfig } from '../src/services/parkingDataController'
import { createFeeDataController } from '../src/services/feeDataController'
import { createSharedSseController } from '../src/services/sseController'
import { snapshotFreshness } from '../src/services/freshness'
import { defaultTimeoutMs } from '../src/api/config'
import type { ParkingSnapshot } from '../src/types/parking'

const anchor='2026-12-30T00:55:00+08:00'
const expired='2026-12-30T00:44:59+08:00'
const now=Date.parse(anchor)
const policy={allowMock:true,allowRemote:true,defaultRemote:true,remoteOrigin:'http://127.0.0.1:5191'}
const config=resolveDataConfig('',policy)
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})
const parking=(source:string)=>({...fixture,generated_at:anchor,availability_source_update_time:source,
  parking_lots:fixture.parking_lots.map(lot=>({...lot,source_update_time:null}))})

afterEach(()=>vi.useRealTimers())

test('official default and explicit development links remain distinct',()=>{
  expect(config).toMatchObject({requested_source:'remote_api',baseUrl:policy.remoteOrigin+'/backend'})
  for(const [query,source] of [
    ['?source=remote','remote_api'],['?source=mock','mock_api'],['?source=sample','local_sample'],
    ['?source=legacy','local_legacy'],['?snapshot=legacy','local_legacy'],
  ]) expect(resolveDataConfig(query,policy).requested_source).toBe(source)
  const unavailable=createParkingDataController(resolveDataConfig('',{...policy,allowRemote:false}))
  expect(unavailable.getSnapshot()).toMatchObject({
    requested_source:'remote_api',actual_source:'local_sample',fallback_reason:'history_after_failure',
    request_status:'error',
  })
})

test.each([404,500])('HTTP %d falls back to non-live history and recovers via the official endpoint',async status=>{
  const fetch=vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response(null,{status}))
    .mockResolvedValueOnce(json(parking(anchor)))
  const controller=createParkingDataController(config,fetch)
  await controller.refresh()
  const state=controller.getSnapshot()
  expect(state).toMatchObject({actual_source:'local_sample',historical:true,last_success_at:null,
    fallback_reason:'history_after_failure',error:{http_status:status}})
  const html=renderToStaticMarkup(<DataStatus state={state}/>)
  expect(html).toContain('歷史快照時間')
  expect(html).toContain('非即時資料')
  await controller.refresh()
  const recovered=controller.getSnapshot()
  expect(recovered).toMatchObject({actual_source:'remote_api',fallback_reason:null,request_status:'success'})
  expect(sweep(recovered.data!,now)).toEqual(Array(6).fill('fresh'))
  expect(fetch.mock.calls.map(([url])=>url)).toEqual(Array(2).fill(config.baseUrl+'/api/parking'))
})

test('request timeout falls back to the bundled snapshot',async()=>{
  vi.useFakeTimers()
  const controller=createParkingDataController(config,()=>new Promise(()=>{}))
  const pending=controller.refresh()
  await vi.advanceTimersByTimeAsync(defaultTimeoutMs)
  await pending
  expect(controller.getSnapshot()).toMatchObject({
    actual_source:'local_sample',fallback_reason:'history_after_failure',error:{code:'timeout'},
  })
})

function sweep(data:ParkingSnapshot,at:number){
  return [...snapshotFreshness(data,'remote_api',at).values()].map(row=>row.freshness_status)
}

test('GET and SSE state cannot change TDX age or substitute for fee validity',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(now)
  const parkingController=createParkingDataController(config,async()=>json(parking(expired)))
  const feeController=createFeeDataController(config,async()=>json(feeFixture))
  const source=Object.assign(new EventTarget(),{readyState:1,close:vi.fn()})
  const sse=createSharedSseController(config,parkingController,feeController,()=>source)
  try{
    sse.start()
    source.dispatchEvent(new Event('open'))
    await vi.advanceTimersByTimeAsync(100)
    const state=parkingController.getSnapshot()
    const freshness=snapshotFreshness(state.data!,'remote_api',now)
    expect(state.request_status).toBe('success')
    expect(sse.getSnapshot().connection).toBe('connected')
    expect(sweep(state.data!,now)).toEqual(Array(6).fill('stale'))
    expect(renderToStaticMarkup(<FreshnessContext.Provider value={freshness}>
      <ParkingList data={state.data!} source="live"/>
    </FreshnessContext.Provider>)).toContain('所有場站的車位資料均已過期')
    expect(renderToStaticMarkup(<FeeDataStatus state={feeController.getSnapshot()}/>)).toContain('費率有效性依停車時段')
    source.readyState=0
    source.dispatchEvent(new Event('error'))
    expect(renderToStaticMarkup(<SseStatus state={sse.getSnapshot()}/>)).toContain('重新連線')
    // At an earlier clock the exact same source time is fresh, even with SSE disconnected.
    expect(sweep(state.data!,Date.parse(expired)+250_000)).toEqual(Array(6).fill('fresh'))
    expect(parkingController.getSnapshot().data).toBe(state.data)
  }finally{sse.stop()}
})
