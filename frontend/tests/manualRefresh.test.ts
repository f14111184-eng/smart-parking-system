import {test,expect,vi} from 'vitest'
import {createParkingDataController,resolveDataConfig} from '../src/services/parkingDataController'
import {createParkingApiClient} from '../src/api/client'
import fixture from '../src/parking_sample.json'
import {recommend} from '../src/recommendation/engine'
import {candidatesFromSnapshot} from '../src/recommendation/candidates'
import {distances} from '../src/services/distance'

const config=resolveDataConfig('?source=mock',{allowMock:true,allowRemote:false})
const body=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}})
const ack=()=>body({mode:'mock_api',status:'accepted'})
const calls=(fetchImpl:ReturnType<typeof vi.fn<typeof fetch>>)=>fetchImpl.mock.calls.map(([url,options])=>
  [options?.method,new URL(String(url)).pathname])
const sequence=[['GET','/api/parking'],['POST','/api/parking/refresh'],['GET','/api/parking']]

test.each([false,true])('REF-01/02/03 POST then GET, changed=%s',async changed=>{
  const next=structuredClone(fixture)
  if(changed) next.parking_lots[0].available_spaces=0
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(body(fixture)).mockResolvedValueOnce(ack()).mockResolvedValueOnce(body(next))
  const c=createParkingDataController(config,fetchImpl)
  await c.refresh()
  const phases:string[]=[]
  c.subscribe(()=>{const phase=c.getSnapshot().manualUpdate?.phase;if(phase)phases.push(phase)})
  await c.manualUpdate()
  expect(phases).toEqual(['posting','fetching','success'])
  expect(calls(fetchImpl)).toEqual(sequence)
  expect(fetchImpl.mock.calls[1][1]?.body).toBeUndefined()
  const {data,request_status,data_freshness}=c.getSnapshot()
  expect(request_status).toBe('success')
  expect(data_freshness).toBe('not_assessed')
  if(!changed) expect(data?.parking_lots[0].available_spaces).toBe(fixture.parking_lots[0].available_spaces)
  const result=recommend(candidatesFromSnapshot(data!,distances(data!),new Map()),{data_source:'sample',generated_at:data!.generated_at})
  expect(result.ranked_results[0].parking_uid).toBe(fixture.parking_lots[changed?1:0].parking_uid)
})
test.each([400,429,500,503])('REF-04 POST HTTP %i preserves data and skips GET',async status=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(body(fixture)).mockResolvedValueOnce(body({},status))
  const c=createParkingDataController(config,f)
  await c.refresh()
  const first=c.getSnapshot()
  await c.manualUpdate()
  expect(f).toHaveBeenCalledTimes(2)
  expect(c.getSnapshot().data).toBe(first.data)
  expect(c.getSnapshot().last_success_at).toBe(first.last_success_at)
  expect(c.getSnapshot().manualUpdate).toMatchObject({phase:'post_error',error:{http_status:status}})
})
test('REF-05 POST timeout independent of GET timeout, no retry or follow-up',async()=>{
  vi.useFakeTimers()
  try{
    const f=vi.fn<typeof fetch>().mockImplementation(()=>new Promise<Response>(()=>{}))
    const c=createParkingDataController(config,f,30_000)
    const request=c.manualUpdate()
    await vi.advanceTimersByTimeAsync(10001)
    expect(c.getSnapshot().manualUpdate?.phase).toBe('posting')
    await vi.advanceTimersByTimeAsync(19999)
    await request
    expect(c.getSnapshot().manualUpdate).toMatchObject({phase:'unknown',error:{code:'timeout'}})
    expect(f).toHaveBeenCalledTimes(1)
  }finally{vi.useRealTimers()}
})
test.each([false,true])('REF-06/07 POST accepted but follow-up GET fails, schema=%s',async schema=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(body(fixture)).mockResolvedValueOnce(ack())
    .mockResolvedValueOnce(schema?body({schema_version:'bad'}):body({},503))
  const c=createParkingDataController(config,f)
  await c.refresh()
  const before=c.getSnapshot()
  await c.manualUpdate()
  expect(c.getSnapshot()).toMatchObject({data:before.data,last_success_at:before.last_success_at,
    request_status:'error',fallback_reason:'retained_after_failure',manualUpdate:{phase:'get_error'}})
  expect(calls(f)).toEqual(sequence)
})
test('REF-08/09 single flight in both directions',async()=>{
  let finishGet!:(value:Response)=>void
  let finishPost!:(value:Response)=>void
  const f=vi.fn<typeof fetch>()
    .mockImplementationOnce(()=>new Promise(resolve=>{finishGet=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{finishPost=resolve}))
    .mockResolvedValueOnce(body(fixture))
  const c=createParkingDataController(config,f)
  const get=c.refresh()
  await c.manualUpdate()
  expect(f).toHaveBeenCalledTimes(1)
  finishGet(body(fixture))
  await get
  const request=c.manualUpdate()
  await Promise.all([c.manualUpdate(),c.refresh()])
  expect(f).toHaveBeenCalledTimes(2)
  finishPost(ack())
  await request
  expect(calls(f)).toEqual(sequence)
})
test.each(['POST','GET'])('REF-10 cancel during %s then ignore the response',async stage=>{
  let complete!:(value:Response)=>void
  const stalled=()=>new Promise<Response>(resolve=>{complete=resolve})
  const f=vi.fn<typeof fetch>()
  if(stage==='GET')f.mockResolvedValueOnce(ack())
  f.mockImplementationOnce(stalled)
  const c=createParkingDataController(config,f)
  const p=c.manualUpdate()
  await vi.waitFor(()=>expect(f.mock.calls.at(-1)?.[1]?.method).toBe(stage))
  c.cancel()
  complete(stage==='POST'?ack():body(fixture))
  await p
  expect(c.getSnapshot().data).toBeNull()
  expect(c.getSnapshot().manualUpdate).toBeUndefined()
  expect(f).toHaveBeenCalledTimes(stage==='POST'?1:2)
})
test.each(['local_sample','local_legacy','remote_api'] as const)('REF-11/14 no POST in %s',async requested_source=>{
  const f=vi.fn<typeof fetch>()
  const c=createParkingDataController({requested_source,baseUrl:requested_source==='remote_api'?'http://127.0.0.1:8001':undefined},f)
  expect(c.canManuallyUpdate).toBe(false)
  await c.manualUpdate()
  expect(f).not.toHaveBeenCalled()
  expect(createParkingApiClient({baseUrl:'https://parking.example',mockRefresh:true,fetchImpl:f}).refreshParking).toBeUndefined()
})
test('REF-12 failed command recovers on a user retry; unrecognized ack triggers no GET',async()=>{
  const f=vi.fn<typeof fetch>().mockResolvedValueOnce(body({status:'other'})).mockResolvedValueOnce(ack()).mockResolvedValueOnce(body(fixture))
  const c=createParkingDataController(config,f)
  await c.manualUpdate()
  expect(c.getSnapshot().manualUpdate?.phase).toBe('unknown')
  expect(f).toHaveBeenCalledTimes(1)
  await c.manualUpdate()
  expect(c.getSnapshot()).toMatchObject({actual_source:'mock_api',error:null,manualUpdate:{phase:'success'}})
  expect(f.mock.calls.map(([,init])=>init?.method)).toEqual(['POST','POST','GET'])
})
