import { expect,test } from 'vitest'
import draft from '../FeeData.draft.json'
import { draftSchema } from '../src/fee/schema'
import { feeSnapshotVersion,type FeeSnapshot } from '../src/adapters/feeSnapshotAdapter'
import { decideFeeSnapshot } from '../src/services/feeSnapshotPolicy'
import { createFeeApiRepository } from '../src/services/feeApiRepository'
import { initialPlan,preview,scenarioBasis } from '../src/services/feePreview'
import { loadParking } from '../src/services/parkingRepository'

const records=draftSchema.parse(draft)
const fixture=loadParking()
if(!fixture.success) throw fixture.error
const lot=fixture.data.parking_lots[0]
const rule=records.find(f=>f.parking_uid===lot.parking_uid&&f.vehicle_type==='small_car'&&f.plan==='temporary')!
const fee={...rule,fee_status:'confirmed' as const,unresolved:[],warnings:[],revision:null,
  effective_from:'2026-12-25T09:00:00+08:00',effective_until:'2026-12-25T11:00:00+08:00',
  fee_updated_at:'2020-01-01T00:00:00+08:00',
  fee_rules:{...rule.fee_rules,mode:'per_entry' as const,entry_amount_twd:35,first:null,subsequent:null,cap_status:'none' as const}}
const original:FeeSnapshot={schema_version:feeSnapshotVersion,generated_at:'2026-12-25T00:00:00Z',fees:[fee]}
const plan=initialPlan(Date.parse('2026-12-25T02:00:00Z'))
const changed={...original,fees:[{...fee,charge_fee_raw:'小型車每小時35元'}]}
const version=(sequence:number,publisher='synthetic')=>({publisher,sequence})

test('FD01–03 identical, regenerated, and reordered content',()=>{
  expect(decideFeeSnapshot(null,original).content).toBe('first')
  expect(decideFeeSnapshot(original,structuredClone(original)).content).toBe('identical')
  expect(decideFeeSnapshot(original,{...original,generated_at:'2026-12-26T00:00:00Z'}).content).toBe('regenerated')
  const reversed={...original,fees:[Object.fromEntries(Object.entries(fee).reverse()) as typeof fee]}
  expect(decideFeeSnapshot(original,reversed).content).toBe('identical')
  const batch={...original,fees:records}
  expect(decideFeeSnapshot(batch,{...batch,fees:[...records].reverse()}).content).toBe('identical')
})

test.each([
  ['original text',{charge_fee_raw:'變更'}],['expiry',{effective_until:null}],
  ['rules',{fee_rules:{...fee.fee_rules,entry_amount_twd:25}}],
  ['source',{source:{...fee.source,via:'changed'}}],
  ['corrections',{corrections:[{verified_at:'2026-12-25T12:00:00+08:00'}]}],
  ['evidence',{evidence:['人工確認']}],
])('FD04 identifies changed %s',(_,patch)=>{
  const next={...original,fees:[{...fee,...patch}]} as FeeSnapshot
  expect(decideFeeSnapshot(original,next)).toMatchObject({content:'changed',accept:true})
})

test('FD05–08 trusted synthetic publication ordering, independent from content',()=>{
  expect(decideFeeSnapshot(original,changed,version(1),version(2))).toMatchObject({order:'newer',accept:true})
  expect(decideFeeSnapshot(original,original,version(2),version(1))).toMatchObject({order:'older',accept:false})
  expect(decideFeeSnapshot(original,changed,version(2),version(2))).toMatchObject({order:'conflict',accept:false})
  expect(decideFeeSnapshot(original,original,version(2),version(2))).toMatchObject({order:'same',accept:true})
  expect(decideFeeSnapshot(original,changed,version(2),version(1,'other')).order).toBe('unconfirmed')
  expect(decideFeeSnapshot(original,changed,version(2),version(NaN)).order).toBe('unconfirmed')
  expect(decideFeeSnapshot(original,{...changed,fees:[{...fee,revision:'revision 100'}]}).order).toBe('unconfirmed')
})

test.each([
  ['FD09 wholly before', '08:00','60',null,'費率尚未生效'],
  ['FD10 exactly starts','09:00','60',35,undefined],
  ['FD11 exactly ends','10:00','60',35,undefined],
  ['FD11 arrives at cutoff','11:00','60',null,'費率已失效'],
  ['FD11 arrives after cutoff','11:01','60',null,'費率已失效'],
  ['FD12 crosses start','08:30','60',null,'停車區間超出費率有效期間'],
  ['FD12 crosses end','10:00','61',null,'停車區間超出費率有效期間'],
  ['FD25 old source update','09:30','60',35,undefined],
] as const)('%s',(_,time,minutes,amount,validity)=>{
  const result=preview(lot,{...plan,time,minutes},[fee],true)
  expect(result.strict?.estimated_fee_twd).toBe(amount)
  expect(result.validity).toBe(validity)
})

test('FD12 unknown validity does not authorize a strict price',()=>{
  const result=preview(lot,plan,[{...fee,effective_until:null}],true)
  expect(result.strict?.missing_conditions).toContain('validity')
  expect(result.strict?.estimated_fee_twd).toBeNull()
})

test('FD13–18 only a currently compatible complete pair can quote',()=>{
  const updated={...lot,charge_fee_raw:changed.fees[0].charge_fee_raw}
  expect(preview(updated,plan,[fee],true).error).toContain('快照不一致')
  expect(preview(lot,plan,changed.fees,true).error).toContain('快照不一致')
  expect(preview(updated,plan,changed.fees,true).strict?.estimated_fee_twd).toBe(35)
  expect(preview({...lot,charge_time:'其他時段'},plan,[fee]).error).toContain('快照不一致')
  expect(preview({...lot,parking_uid:'new'},plan,[fee]).error).toContain('缺少有效')
  expect(preview(lot,plan,[{...fee,vehicle_type:'motorcycle'}]).error).toContain('未提供此車種')
  expect(preview(lot,plan,[{...fee,plan:'monthly'}]).error).toContain('缺少有效')
  expect(preview(lot,plan,[]).error).toContain('缺少有效')
})

test('FD24 scenario scope follows compatible records and ignores irrelevant refreshes',()=>{
  const basis=scenarioBasis([lot],plan.vehicle,[fee])
  expect(scenarioBasis([{...lot,parking_name:'更名'}],plan.vehicle,[structuredClone(fee)])).toBe(basis)
  expect(scenarioBasis([{...lot,charge_time:'變更'}],plan.vehicle,[fee])).not.toBe(basis)
  expect(scenarioBasis([],plan.vehicle,[fee])).not.toBe(basis)
  expect(scenarioBasis([lot],plan.vehicle,[])).not.toBe(basis)
  expect(scenarioBasis([lot],plan.vehicle,[{...fee,vehicle_type:'motorcycle'}])).not.toBe(basis)
})

test('FD05–07 trusted synthetic publisher rejection retains snapshot and timestamp',async()=>{
  // The test harness supplies verified sequence metadata separately from the snapshot.
  const newest={...original,generated_at:'2026-12-27T00:00:00Z'}
  const conflict={...changed,generated_at:newest.generated_at}
  const queue=[original,newest,original,conflict]
  const timing={started_at:'2026-12-28T00:00:00Z',completed_at:'2026-12-28T00:00:01Z'}
  const versions=new Map([[original,version(1)],[newest,version(2)],[conflict,version(2)]])
  const repository=createFeeApiRepository({source:'mock_api',trustedPublication:snapshot=>versions.get(snapshot),
    client:{async getFees(){return {ok:true,data:queue.shift()!,timing}}}})
  await repository.load()
  const {state:accepted}=await repository.load()
  expect(accepted.publication?.order).toBe('newer')
  for(const order of ['older','conflict']){
    const {state}=await repository.load()
    expect(state.publication?.order).toBe(order)
    expect(state.error?.code).toBe('publication_rejected')
    expect(state.last_valid_snapshot).toBe(newest)
    expect(state.last_success_at).toBe(accepted.last_success_at)
  }
})
