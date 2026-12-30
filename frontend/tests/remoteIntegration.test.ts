import { expect, test, vi } from 'vitest'
import snapshot from '../src/parking_sample.json'
import { parseParking } from '../src/adapters/parkingAdapter'
import { snapshotFreshness } from '../src/services/freshness'
import { createParkingDataController,resolveDataConfig } from '../src/services/parkingDataController'
import { createFeeDataController } from '../src/services/feeDataController'

const anchor='2026-12-30T00:55:00+08:00'
function load(batch?:string,individual?:string){
  const parsed=parseParking({...snapshot,availability_source_update_time:batch,
    parking_lots:snapshot.parking_lots.map((lot,index)=>({...lot,source_update_time:index?null:individual}))})
  if(!parsed.success)throw parsed.error
  return parsed.data
}
const now=Date.parse(anchor)
const historical='2026-12-30T00:44:59+08:00'
test('remote timing uses the older confirmed clock, and ages without a new fetch',()=>{
  const snapshot=load(anchor,historical)
  const read=(elapsed:number)=>[...snapshotFreshness(snapshot,'remote_api',now+elapsed).values()]
  expect(read(300000).map(r=>r.freshness_status)).toEqual(['stale',...Array(5).fill('fresh')])
  expect(read(300001)[1].freshness_status).toBe('aging')
  expect(read(600000)[1].freshness_status).toBe('aging')
  expect(read(600001)[1].freshness_status).toBe('stale')
  expect(read(600001)[1].source_timestamp).toBe(anchor)
})
test('legacy, invalid, and future clocks cannot confer freshness',()=>{
  const statuses=(batch?:string,source?:string)=>[...snapshotFreshness(load(batch,source),'remote_api',now).values()]
  expect(statuses()[0].freshness_status).toBe('unknown')
  expect(statuses(anchor,'2026-12-30T00:55:01+08:00')[0].freshness_status).toBe('unknown')
  expect(statuses(anchor,'bad')[0].freshness_status).toBe('unknown')
  expect(statuses(historical,anchor)[0].freshness_status).toBe('stale')
})
test('remote UI uses the fixed same-origin prefix and independently fetches fees',async()=>{
  const config=resolveDataConfig('?source=remote',{allowMock:true,allowRemote:true,remoteOrigin:'http://localhost:5191'})
  const fetch=vi.fn(async()=>new Response('{}',{status:503}))
  const fees=createFeeDataController(config,fetch)
  await fees.refresh()
  expect(config.baseUrl).toBe('http://localhost:5191/backend')
  expect(fetch).toHaveBeenCalledWith(config.baseUrl+'/api/fees',expect.objectContaining({method:'GET'}))
  expect(fees.getSnapshot().fallback_reason).toBe('local_after_failure')
  expect(createParkingDataController(config,fetch).canManuallyUpdate).toBe(false)
})
test('explicit remote manual update sends one POST then validates a separate GET',async()=>{
  const config=resolveDataConfig('?source=remote',{allowMock:true,allowRemote:true,remoteOrigin:'http://localhost:5191',remoteRefresh:true})
  const calls:{path:string;method?:string;marker:string|null}[]=[]
  const fetch:typeof globalThis.fetch=async(path,init)=>{
    calls.push({path:String(path),method:init?.method,marker:new Headers(init?.headers).get('X-Parking-Remote-Refresh')})
    return new Response(JSON.stringify(snapshot),{headers:{'Content-Type':'application/json'}})
  }
  const parking=createParkingDataController(config,fetch)
  await parking.manualUpdate()
  expect(calls).toEqual([
    {path:config.baseUrl+'/api/parking/refresh',method:'POST',marker:'1'},
    {path:config.baseUrl+'/api/parking',method:'GET',marker:null},
  ])
  expect(parking.getSnapshot().manualUpdate?.phase).toBe('success')
})
