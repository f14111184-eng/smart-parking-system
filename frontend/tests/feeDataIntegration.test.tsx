import { expect,test,vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import draft from '../FeeData.draft.json'
import { createFeeDataController } from '../src/services/feeDataController'
import { FeeDataStatus } from '../src/components/FeeDataStatus'
import { ParkingList } from '../src/components/ParkingList'
import { loadParking } from '../src/services/parkingRepository'
import { preview,initialPlan } from '../src/services/feePreview'

const mock={requested_source:'mock_api' as const,baseUrl:'http://127.0.0.1:8001'}
const payload={schema_version:'fee-snapshot-0.1-draft',generated_at:'2026-12-25T05:00:00+08:00',fees:draft}
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}})
const fixture=loadParking()
if(!fixture.success)throw fixture.error
const data=fixture.data

test('one coalesced fee request, valid empty clears previous data',async()=>{
  let finish!:(r:Response)=>void
  const fetchImpl=vi.fn<typeof fetch>().mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
    .mockResolvedValueOnce(json({...payload,fees:[]}))
  const c=createFeeDataController(mock,fetchImpl)
  const pending=c.refresh()
  await c.refresh()
  expect(c.getSnapshot().loading).toBe(true)
  expect(fetchImpl).toHaveBeenCalledTimes(1)
  finish(json(payload))
  await pending
  expect(c.getSnapshot().last_valid_snapshot?.fees).toHaveLength(12)
  await c.refresh()
  expect(c.getSnapshot().last_valid_snapshot?.fees).toEqual([])
  expect(renderToStaticMarkup(<DataStatusView state={c.getSnapshot()}/>)).toContain('無費率資料')
})
function DataStatusView({state}:{state:ReturnType<ReturnType<typeof createFeeDataController>['getSnapshot']>}){
  return <FeeDataStatus state={state}/>
}
test('initial fallback, valid load, invalid snapshot retain same reference',async()=>{
  const fetchImpl=vi.fn<typeof fetch>().mockResolvedValueOnce(json({},500)).mockResolvedValueOnce(json(payload))
    .mockResolvedValueOnce(json({...payload,fees:[...draft,draft[0]]}))
  const c=createFeeDataController(mock,fetchImpl)
  await c.refresh()
  expect(c.getSnapshot().fallback_reason).toBe('local_after_failure')
  await c.refresh()
  const good=c.getSnapshot()
  await c.refresh()
  expect(c.getSnapshot().last_valid_snapshot).toBe(good.last_valid_snapshot)
  expect(c.getSnapshot().last_success_at).toBe(good.last_success_at)
  expect(c.getSnapshot().fallback_reason).toBe('retained_after_failure')
})
test('source disposal cancels without fallback; local source never fetches',async()=>{
  let resolve!:(r:Response)=>void
  const fetchImpl=vi.fn<typeof fetch>().mockImplementation(()=>new Promise(r=>{resolve=r}))
  const c=createFeeDataController(mock,fetchImpl)
  const p=c.refresh()
  await Promise.resolve()
  c.cancel()
  const local=createFeeDataController({requested_source:'local_sample'},fetchImpl)
  await local.refresh()
  resolve(json(payload))
  await p
  expect(c.getSnapshot()).toMatchObject({actual_source:null,error:null,fallback_reason:null})
  expect(local.getSnapshot()).toMatchObject({actual_source:'local_draft',request_status:'local'})
  expect(fetchImpl).toHaveBeenCalledTimes(1)
})
test('empty committed source drives both view and fee degradation',()=>{
  const html=renderToStaticMarkup(<ParkingList data={data} feeRecords={[]}/>)
  expect(html).toContain('缺少有效費率資料')
  expect(html).toContain('目前缺乏可信費率，費用指標暫停使用')
  expect(html).not.toContain('NT$')
})
test('changed ParkingData refuses old FeeData without changing source record',async()=>{
  const c=createFeeDataController(mock,async()=>json(payload))
  await c.refresh()
  const fees=c.getSnapshot().last_valid_snapshot!.fees
  const plan=initialPlan(Date.parse('2026-12-25T02:00:00Z'))
  const lot=data.parking_lots[0]
  expect(preview({...lot,charge_fee_raw:'不同原文'},plan,fees,true).error).toContain('快照不一致')
  expect(preview({...lot,charge_time:'其他時段'},plan,fees,true).error).toContain('快照不一致')
  expect(fees[0].charge_fee_raw).toBe(lot.charge_fee_raw)
})
