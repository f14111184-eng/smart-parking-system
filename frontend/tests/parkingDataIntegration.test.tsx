import {expect,test,vi} from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import {DataStatus} from '../src/components/ParkingData'
import {createParkingDataController,resolveDataConfig} from '../src/services/parkingDataController'
import fixture from '../src/parking_sample.json'

const config=resolveDataConfig('?source=mock',{allowMock:true,allowRemote:false})
const response=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})

test('INT-01 shared state starts empty and publishes validated mock data',async()=>{
  const controller=createParkingDataController(config,async()=>response(fixture))
  const listener=vi.fn()
  const unsubscribe=controller.subscribe(listener)
  expect(controller.getSnapshot().data).toBeNull()
  const pending=controller.refresh()
  expect(controller.getSnapshot().request_status).toBe('loading')
  await pending
  const state=controller.getSnapshot()
  expect(state).toMatchObject({requested_source:'mock_api',actual_source:'mock_api',request_status:'success',
    source_timestamp:fixture.generated_at,data_freshness:'not_assessed',data:{parking_count:6}})
  expect(state.last_success_at).toBe(state.fetched_at)
  expect(renderToStaticMarkup(<DataStatus state={state}/>)).toContain('模擬資料')
  expect(listener).toHaveBeenCalledTimes(2)
  unsubscribe()
})
test('INT-08 first failure exposes historical fallback and error',async()=>{
  const c=createParkingDataController(config,async()=>{throw new TypeError('offline')})
  await c.refresh()
  const state=c.getSnapshot()
  expect(state).toMatchObject({requested_source:'mock_api',actual_source:'local_sample',last_success_at:null,
    request_status:'error',error:{code:'network'},fallback_reason:'history_after_failure'})
  expect(renderToStaticMarkup(<DataStatus state={state}/>)).toContain('歷史資料備援')
})
test('INT-09 to 11 after valid API data: failure, schema rejection, recovery',async()=>{
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(response(fixture))
    .mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(response({schema_version:'wrong'}))
    .mockResolvedValueOnce(response({...fixture,parking_count:0,parking_lots:[]}))
  const c=createParkingDataController(config,fetchImpl)
  await c.refresh()
  const valid=c.getSnapshot()
  await c.refresh()
  expect(c.getSnapshot()).toMatchObject({request_status:'error',actual_source:'mock_api',
    last_success_at:valid.last_success_at,fallback_reason:'retained_after_failure'})
  await c.refresh()
  expect(c.getSnapshot().error?.code).toBe('schema_validation')
  expect(c.getSnapshot().data).toBe(valid.data)
  await c.refresh()
  expect(c.getSnapshot()).toMatchObject({request_status:'success',error:null,fallback_reason:null,data:{parking_count:0}})
})
test('INT-12 duplicate submits, cancellation and stale completion',async()=>{
  let resolve!: (r:Response)=>void
  const fetchImpl=vi.fn<typeof fetch>().mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
    .mockResolvedValueOnce(response({...fixture,parking_count:0,parking_lots:[]}))
  const c=createParkingDataController(config,fetchImpl)
  const pending=c.refresh()
  await c.refresh()
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  c.cancel()
  await c.refresh()
  resolve(response(fixture))
  await pending
  expect(c.getSnapshot().data?.parking_count).toBe(0)
})
test('INT-13 defaults and explicit source selection',()=>{
  const policy={allowMock:false,allowRemote:false}
  expect(resolveDataConfig('',policy).requested_source).toBe('local_sample')
  expect(resolveDataConfig('?snapshot=legacy',policy).requested_source).toBe('local_legacy')
  expect(resolveDataConfig('?source=mock',policy).baseUrl).toBeUndefined()
  expect(resolveDataConfig('?source=remote',policy).baseUrl).toBeUndefined()
  expect(resolveDataConfig('?source=remote',{...policy,allowRemote:true}).baseUrl).toBeUndefined()
  expect(resolveDataConfig('?source=remote',{...policy,allowRemote:true,baseUrl:'https://example.test'}).baseUrl)
    .toBe('https://example.test')
  expect(resolveDataConfig('?source=mock',{...policy,allowMock:true,baseUrl:'https://example.test'}).configurationError)
    .toContain('本機')
})
