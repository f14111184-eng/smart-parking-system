import { test,expect,vi } from 'vitest'
import { assessFreshness,snapshotFreshness,subscribeFreshnessClock } from '../src/services/freshness'
import { loadParking } from '../src/services/parkingRepository'
import { recommend } from '../src/recommendation/engine'
import { candidatesFromSnapshot } from '../src/recommendation/candidates'
import { distances } from '../src/services/distance'
import { createParkingDataController } from '../src/services/parkingDataController'
import fixture from '../src/parking_sample.json'

const at='2026-12-25T04:51:55+08:00'
const epoch=Date.parse(at)
const fresh=(seconds:number,source:string|null|undefined=at)=>assessFreshness(source,epoch+seconds*1000,'mock_api')
test.each([
  [0,'fresh'],[10,'fresh'],[300,'fresh'],[300.001,'aging'],[350,'aging'],
  [600,'aging'],[600.001,'stale'],[-0.001,'unknown'],
])('FRE-01–05/08 at %s seconds is %s',(seconds,expected)=>{
  expect(fresh(Number(seconds)).freshness_status).toBe(expected)
})
test.each([null,undefined])('FRE-06 missing source %s is unknown',value=>{
  expect(assessFreshness(value,epoch,'remote_api')).toMatchObject({freshness_status:'unknown',age_seconds:null,reason:'missing_source'})
})
test.each(['2026-02-30T00:00:00+08:00','2026-12-25T04:51:55','not a date'])('FRE-07 invalid or ambiguous %s',value=>{
  expect(fresh(10,value)).toMatchObject({freshness_status:'unknown',age_seconds:null,reason:'invalid_timestamp'})
})
test('FRE-09 equivalent zone and adjusted clocks',()=>{
  expect(fresh(12,'2026-12-24T20:51:55Z').age_seconds).toBe(12)
  expect(fresh(12,'2026-12-24T15:51:55-05:00').age_seconds).toBe(12)
  expect(fresh(-1).reason).toBe('future_timestamp')
  expect(assessFreshness(at,NaN,'mock_api').reason).toBe('invalid_clock')
  expect(fresh(10).source_timestamp).toBe(at)
})

const loaded=loadParking()
if(!loaded.success) throw loaded.error
const data=loaded.data
function rank(snapshot:typeof data,source:'mock_api'|'remote_api'|'local_sample',now:number){
  const statuses=new Map([...snapshotFreshness(snapshot,source,now)].map(([uid,r])=>[uid,r.freshness_status]))
  return recommend(candidatesFromSnapshot(snapshot,distances(snapshot),new Map(),statuses),
    {data_source:source==='local_sample'?'sample':'live',generated_at:snapshot.generated_at})
}
test('FRE-10 individually assessed Mock; real contract conservatively unknown',()=>{
  const updated={...data,parking_lots:data.parking_lots.map((l,i)=>({...l,
    data_collect_time:i===0?at:i===1?null:new Date(epoch-601000).toISOString(),
  }))}
  const report=rank(updated,'mock_api',epoch)
  expect(report.eligible_count).toBe(1)
  expect(report.excluded_results.find(r=>r.parking_uid===updated.parking_lots[1].parking_uid)?.exclusion_reasons).toContain('availability_freshness_unknown')
  expect(report.excluded_results.filter(r=>r.exclusion_reasons.includes('availability_stale'))).toHaveLength(4)
  expect(rank(updated,'remote_api',epoch).eligible_count).toBe(0)
})
test('FRE-16/17 all stale, historical unchanged',()=>{
  expect(rank(data,'mock_api',epoch+601000).ranked_results).toEqual([])
  expect(rank(data,'local_sample',epoch+601000).ranked_results.map(r=>r.parking_uid))
    .toEqual(data.parking_lots.map(l=>l.parking_uid))
  expect([...snapshotFreshness(data,'local_sample',epoch).values()].every(r=>r.freshness_status==='historical')).toBe(true)
})
test('FRE-18 single timer, resume, clock changes and cleanup',()=>{
  vi.useFakeTimers()
  try {
    const visibility=new EventTarget()
    let now=epoch
    const publish=vi.fn()
    const cleanup=subscribeFreshnessClock(publish,visibility,()=>now)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersByTime(1000)
    expect(publish).toHaveBeenCalledTimes(2)
    now+=601000
    visibility.dispatchEvent(new Event('visibilitychange'))
    expect(publish).toHaveBeenLastCalledWith(now)
    now=epoch-100
    visibility.dispatchEvent(new Event('visibilitychange'))
    expect(fresh((publish.mock.lastCall![0]-epoch)/1000).reason).toBe('future_timestamp')
    cleanup()
    expect(vi.getTimerCount()).toBe(0)
    visibility.dispatchEvent(new Event('visibilitychange'))
    expect(publish).toHaveBeenCalledTimes(4)
  }finally{vi.useRealTimers()}
})
test('FRE-11/12/13/14/15/20 repository retention and source time changes',async()=>{
  const reply=(v:unknown)=>new Response(JSON.stringify(v),{headers:{'Content-Type':'application/json'}})
  const replacement={...fixture,parking_lots:fixture.parking_lots.map(l=>({...l,data_collect_time:new Date(epoch+610000).toISOString()}))}
  const get=vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(reply(fixture))
    .mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(reply(fixture))
    .mockResolvedValueOnce(reply({mode:'mock_api',status:'accepted'})).mockResolvedValueOnce(reply(replacement))
  const controller=createParkingDataController({requested_source:'mock_api',baseUrl:'http://127.0.0.1:8001'},get)
  await controller.refresh()
  expect(controller.getSnapshot().actual_source).toBe('local_sample')
  await controller.refresh()
  await controller.refresh()
  const retained=controller.getSnapshot()
  expect(retained.fallback_reason).toBe('retained_after_failure')
  expect(retained.error?.code).toBe('network')
  for(const [ms,status,count] of [[1000,'fresh',6],[301000,'aging',6],[601000,'stale',0]] as const){
    expect(snapshotFreshness(retained.data!,'mock_api',epoch+ms).values().next().value?.freshness_status).toBe(status)
    expect(rank(retained.data!,'mock_api',epoch+ms).eligible_count).toBe(count)
  }
  await controller.refresh()
  expect(rank(controller.getSnapshot().data!,'mock_api',epoch+601000).eligible_count).toBe(0)
  await controller.manualUpdate()
  expect(controller.getSnapshot().manualUpdate?.phase).toBe('success')
  expect(rank(controller.getSnapshot().data!,'mock_api',epoch+610000).eligible_count).toBe(6)
})
