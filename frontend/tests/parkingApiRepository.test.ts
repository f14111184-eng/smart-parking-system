import { expect,test,vi } from 'vitest'
import fixture from '../src/parking_sample.json'
import { createParkingApiClient } from '../src/api/client'
import { createParkingApiRepository } from '../src/services/parkingApiRepository'
import { candidatesFromSnapshot } from '../src/recommendation/candidates'
import { recommend } from '../src/recommendation/engine'
import { distances } from '../src/services/distance'

const baseUrl='http://127.0.0.1:8001'
const response=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}})
const network=()=>Promise.reject(new TypeError('Offline'))
function repository(fetchImpl:typeof fetch,historyFallback=true) {
  return createParkingApiRepository({source:'mock_api',client:createParkingApiClient({baseUrl,fetchImpl}),historyFallback})
}
test('API-07 validation failure retains accepted data',async()=>{
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(response(fixture)).mockResolvedValueOnce(response({...fixture,schema_version:'wrong'}))
  const repo=repository(fetchImpl)
  const {state:first}=await repo.load()
  const {state:bad}=await repo.load()
  expect(bad.data).toBe(first.data)
  expect(bad).toMatchObject({source:'mock_api',request_status:'error',data_freshness:'not_assessed',
    fallback_reason:'retained_after_failure',fetched_at:first.fetched_at,last_success_at:first.last_success_at,
    source_timestamp:fixture.generated_at,error:{code:'schema_validation',issues:[{path:'schema_version'}]}})
})

test('API-08 empty response is valid and replaces the previous data',async()=>{
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(response(fixture)).mockResolvedValueOnce(response({...fixture,parking_count:0,parking_lots:[]}))
  const repo=repository(fetchImpl)
  await repo.load()
  const {state}=await repo.load()
  expect(state).toMatchObject({source:'mock_api',request_status:'success',data:{parking_count:0,parking_lots:[]}})
})
test('API-09 availability changes update recommendation without mutating fixture',async()=>{
  const before=structuredClone(fixture)
  const changed=structuredClone(fixture)
  changed.parking_lots[0].available_spaces=0
  const repo=repository(vi.fn<typeof fetch>().mockResolvedValueOnce(response(fixture)).mockResolvedValueOnce(response(changed)))
  const rank=async()=>{
    const {state}=await repo.load()
    const snapshot=state.data!
    return recommend(candidatesFromSnapshot(snapshot,distances(snapshot),new Map()),
      {data_source:'sample',generated_at:snapshot.generated_at})
  }
  expect((await rank()).ranked_results[0].parking_uid).toBe(fixture.parking_lots[0].parking_uid)
  const updated=await rank()
  expect(updated.ranked_results[0].parking_uid).toBe(fixture.parking_lots[1].parking_uid)
  expect(updated.excluded_results[0].exclusion_reasons).toContain('full')
  expect(fixture).toEqual(before)
})
test('API-10 preserves latest API data on HTTP failure',async()=>{
  const repo=repository(vi.fn<typeof fetch>().mockResolvedValueOnce(response(fixture)).mockResolvedValueOnce(new Response('',{status:503})))
  const {state:before}=await repo.load()
  const {state:after}=await repo.load()
  expect(after.data).toBe(before.data)
  expect(after).toMatchObject({source:'mock_api',request_status:'error',fallback_reason:'retained_after_failure',error:{code:'http_5xx'}})
})
test('API-11 historical fallback is explicit and can be disabled',async()=>{
  const {state}=await repository(network).load()
  expect(state).toMatchObject({source:'local_sample',historical:true,request_status:'error',
    fetched_at:null,last_success_at:null,data_freshness:'not_assessed',fallback_reason:'history_after_failure',error:{code:'network'}})
  expect((await repository(network,false).load()).state.data).toBeNull()
})
test.each([false,true])('API-12 latest initiated request wins even when it fails %s',async fail=>{
  let resolveOlder!:(value:Response)=>void
  const older=new Promise<Response>(resolve=>{resolveOlder=resolve})
  const fetchImpl=vi.fn<typeof fetch>().mockReturnValueOnce(older).mockResolvedValueOnce(
    fail ? new Response('',{status:503}) : response({...fixture,parking_count:0,parking_lots:[]}))
  const repo=repository(fetchImpl)
  const pending=repo.load()
  const newest=await repo.load()
  resolveOlder(response(fixture))
  expect(await pending).toEqual({outcome:'superseded',state:newest.state})
  expect(repo.getState()).toBe(newest.state)
  expect(newest.state.source).toBe(fail?'local_sample':'mock_api')
})
test('API-13 cancellation does not replace state or trigger fallback',async()=>{
  const repo=repository(()=>new Promise<Response>(()=>{}))
  const abort=new AbortController()
  const before=repo.getState()
  const pending=repo.load(abort.signal)
  abort.abort()
  expect(await pending).toEqual({outcome:'cancelled',state:before})
  expect(repo.getState()).toBe(before)
})
test.each(['local_sample','local_legacy'] as const)('preserves %s mode',async source=>{
  const {state}=await createParkingApiRepository({source}).load()
  expect(state).toMatchObject({source,historical:true,request_status:'local',fetched_at:null})
})
test('source is set by configuration rather than response body',async()=>{
  const repo=createParkingApiRepository({source:'remote_api',client:createParkingApiClient({baseUrl,
    fetchImpl:async()=>response({...fixture,source:'mock_api'})})})
  expect((await repo.load()).state).toMatchObject({source:'remote_api',data_freshness:'not_assessed'})
})
