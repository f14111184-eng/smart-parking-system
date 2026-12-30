import { expect,test,vi } from 'vitest'
import draft from '../FeeData.draft.json'
import { parseFeeSnapshot,feeSnapshotVersion } from '../src/adapters/feeSnapshotAdapter'
import { createFeeApiClient } from '../src/api/feeClient'
import { createFeeApiRepository } from '../src/services/feeApiRepository'

const envelope={schema_version:feeSnapshotVersion,generated_at:'2026-12-25T12:00:00+08:00',fees:draft}
const json=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json'}})
const client=(fetchImpl:typeof fetch,timeoutMs=1000)=>createFeeApiClient({baseUrl:'http://127.0.0.1:8001/',fetchImpl,timeoutMs})
test.each([{fees:draft},{fees:[]}])('F01/02 validates snapshot %#',({fees})=>
  expect(parseFeeSnapshot({...envelope,fees})).toMatchObject({ok:true,data:{fees}}))
test.each([
  [{...envelope,fees:[...draft,draft[0]]},'schema_validation'],
  [{...envelope,fees:[{...draft[0],plan:undefined}]},'schema_validation'],
  [{...envelope,generated_at:'2026-12-25T12:00:00'},'schema_validation'],
  [draft,'schema_validation'],
  [{...envelope,schema_version:'fee-snapshot-99'},'unsupported_version'],
])('F05–07 rejects whole snapshot %#',(input,code)=>expect(parseFeeSnapshot(input)).toMatchObject({ok:false,error:{code}}))
test('uses the dedicated GET path and preserves request timing',async()=>{
  const f=vi.fn<typeof fetch>().mockResolvedValue(json(envelope))
  expect(await client(f).getFees()).toMatchObject({ok:true,timing:{started_at:expect.any(String),completed_at:expect.any(String)}})
  expect(f).toHaveBeenCalledWith('http://127.0.0.1:8001/api/fees',expect.objectContaining({method:'GET'}))
})
test.each([
  [()=>new Response('{',{headers:{'Content-Type':'application/json'}}),'invalid_json'],
  [()=>json({},404),'http_4xx'],[()=>json({},500),'http_5xx'],
  [()=>new Response('HTML'),'non_json'],
])('F08–10 HTTP errors %#',async(make,code)=>expect(await client(async()=>(make as ()=>Response)()).getFees()).toMatchObject({error:{code}}))
test('F11 timeout and cancellation remain distinguishable',async()=>{
  const f=()=>new Promise<Response>(()=>{})
  expect(await client(f,5).getFees()).toMatchObject({error:{code:'timeout'}})
  const ctrl=new AbortController()
  const pending=client(f).getFees(ctrl.signal)
  ctrl.abort()
  expect(await pending).toMatchObject({error:{code:'cancelled'}})
})
test.each([false,true])('F12 last initiated request wins, newer fails=%s',async fail=>{
  let finish!:(r:Response)=>void
  const f=vi.fn<typeof fetch>().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    .mockResolvedValueOnce(fail?json({},500):json({...envelope,fees:[]}))
  const repo=createFeeApiRepository({source:'mock_api',client:client(f)})
  const old=repo.load()
  const next=await repo.load()
  finish(json(envelope))
  expect(await old).toEqual({outcome:'superseded',state:next.state})
  expect(repo.getState().actual_source).toBe(fail?'local_draft':'mock_api')
})
test('F15 initial fallback then recovery to an empty snapshot, retain empty on error',async()=>{
  const f=vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(json({...envelope,fees:[]})).mockRejectedValueOnce(new TypeError('offline'))
  const repo=createFeeApiRepository({source:'mock_api',client:client(f)})
  expect((await repo.load()).state).toMatchObject({requested_source:'mock_api',actual_source:'local_draft',last_success_at:null,
    last_valid_snapshot:{generated_at:null},fallback_reason:'local_after_failure',error:{code:'network'}})
  const accepted=(await repo.load()).state
  expect(accepted).toMatchObject({actual_source:'mock_api',request_status:'success',last_valid_snapshot:{fees:[]}})
  expect((await repo.load()).state).toMatchObject({last_valid_snapshot:accepted.last_valid_snapshot,last_success_at:accepted.last_success_at,
    fallback_reason:'retained_after_failure',request_status:'error'})
})
test('local draft load and pre-cancel require no network; cancellation does not fallback',async()=>{
  expect((await createFeeApiRepository({source:'local_draft'}).load()).state.actual_source).toBe('local_draft')
  const f=vi.fn<typeof fetch>().mockImplementation(()=>new Promise(()=>{}))
  const repo=createFeeApiRepository({source:'remote_api',client:client(f)})
  const ctrl=new AbortController()
  const pending=repo.load(ctrl.signal)
  ctrl.abort()
  expect((await pending).outcome).toBe('cancelled')
  expect(repo.getState().request_status).toBe('idle')
  expect((await repo.load(ctrl.signal)).outcome).toBe('cancelled')
  expect(f).not.toHaveBeenCalled()
})
