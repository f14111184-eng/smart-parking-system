import { expect, test } from 'vitest'
import draft from '../FeeData.draft.json'
import { draftSchema } from '../src/fee/schema'
import { calculateFee, simulateFee } from '../src/fee/calculator'
import { parseDraft, parseFee } from '../src/fee/parser'
import { loadParking } from '../src/services/parkingRepository'
import type { CalculationInput, Assumptions } from '../src/fee/calculationTypes'
import type { FeeRecord } from '../src/fee/types'

const rows = draftSchema.parse(draft).filter(f=>f.plan==='temporary')
const at = '2026-12-25T10:00:00+08:00'
function input(f:FeeRecord, duration_minutes=60, arrival_time=at):CalculationInput {
  return {parking_uid:f.parking_uid,vehicle_type:f.vehicle_type==='motorcycle'?'motorcycle':'small_car',
    duration_minutes,arrival_time,structured_fee_rules:f}
}
function verified(i=0) {
  const f=structuredClone(rows[i])
  if (f.vehicle_type==='unknown') f.vehicle_type='small_car'
  f.effective_from='2026-12-01T00:00:00+08:00'
  f.effective_until='2027-01-01T00:00:00+08:00'
  f.unresolved=[]
  f.warnings=[]
  f.fee_status='confirmed'
  f.fee_rules.cap_status='none'
  return f
}
function assumptions(f:FeeRecord):Assumptions {
  const a:Assumptions={valid_for_stay:true,uniform_full_period:true,no_cap:true,no_grace:true}
  if(f.vehicle_type==='unknown') a.applies_to='small_car'
  if(f.warnings.some(w=>w.includes('折算'))) a.accept_derived_rate=true
  return a
}
const minutes=[15,30,59,60,61,89,90,91,119,120,121,180]
// APP-04-A hand extensions. No implicit rounding of hourly tails.
const hourly=[null,null,null,20,null,null,null,null,null,40,null,60]
const tier=[20,20,20,20,30,30,30,40,40,40,50,60]
const entry=minutes.map(()=>20)
const golden=[[20,20,20,20,null,null,null,null,null,40,null,60],entry,hourly,tier,hourly,tier,hourly,entry]
const names=['E2 car','E2 motorcycle','E1','開南街','大道停6','東光路','青年路 car','青年路 motorcycle']
for(const [i,f] of rows.entries()) {
  test(names[i]+' strict matrix',()=>{
    for(const d of minutes) expect(calculateFee(input(f,d))).toMatchObject({
      estimated_fee_twd:null,scenario_fee_twd:null,fee_status:'insufficient_rules'})
  })
  test(names[i]+' scenario matrix',()=>{
    const actual=minutes.map(d=>simulateFee(input(f,d),assumptions(f)))
    expect(actual.map(x=>x.scenario_fee_twd)).toEqual(golden[i])
    expect(actual.every(x=>x.estimated_fee_twd===null)).toBe(true)
  })
}
test('snapshot parity all plans and durations',()=>{
  function run(mode:'sample'|'legacy'){
    const data=loadParking(mode)
    if(!data.success) throw data.error
    return parseDraft(data.data.parking_lots).map(f=>minutes.map(d=>[
      calculateFee(input(f,d)),simulateFee(input(f,d),assumptions(f))]))
  }
  expect(run('legacy')).toEqual(run('sample'))
})
test.each([[1,20],[59,20],[60,20],[61,null],[120,40],[180,60]])('hourly %i',(d,n)=>{
  expect(calculateFee(input(verified(),d)).estimated_fee_twd).toBe(n)
})
test('unknown first rounding',()=>expect(calculateFee(input(verified(6),15)).fee_status).toBe('insufficient_rules'))
test('ceil subsequent only',()=>{
  const f=verified(6)
  f.fee_rules.subsequent!.rounding='ceil'
  expect(calculateFee(input(f,61)).estimated_fee_twd).toBe(40)
  expect(calculateFee(input(f,15)).estimated_fee_twd).toBeNull()
})
test.each([[1,37],[45,37],[46,44],[60,44],[61,51],[90,58]])('45 + 15 tiers %i',(d,n)=>{
  const f=verified(3)
  f.fee_rules.first={amount_twd:37,unit_minutes:45,rounding:'ceil'}
  f.fee_rules.subsequent={amount_twd:7,unit_minutes:15,rounding:'ceil'}
  expect(calculateFee(input(f,d)).estimated_fee_twd).toBe(n)
})
const late='2026-12-25T23:50:00+08:00'
test.each([[9,20],[10,null],[20,40],[1450,null],[1460,60],[2900,80]])('E2 midnight %i',(d,n)=>{
  expect(calculateFee(input(verified(1),d,late)).estimated_fee_twd).toBe(n)
})
test('equivalent offsets',()=>{
  for(const t of ['2026-12-25T15:50Z','2026-12-25T07:50:00-08:00',late])
    expect(calculateFee(input(verified(1),20,t)).estimated_fee_twd).toBe(40)
})
test('midnight exit alternatives',()=>{
  const x=input(rows[1],10,late)
  expect(simulateFee(x,{...assumptions(rows[1]),midnight_exit:'include'}).scenario_fee_twd).toBe(40)
  expect(simulateFee(x,{...assumptions(rows[1]),midnight_exit:'exclude'}).scenario_fee_twd).toBe(20)
})
test('青年路 and timed crossing unknown',()=>{
  for(const i of [7,0]) expect(calculateFee(input(verified(i),20,late)).fee_status).toBe('insufficient_rules')
})
test('two entries on same day',()=>{
  const fees=['23:00','23:40'].map(t=>calculateFee(input(verified(1),15,'2026-12-25T'+t+':00+08:00')))
  expect(fees.map(r=>r.estimated_fee_twd)).toEqual([20,20])
})
test('cap and unknown reset',()=>{
  const f=verified()
  Object.assign(f.fee_rules,{cap_status:'limited',daily_cap_twd:34})
  expect(calculateFee(input(f,120)).estimated_fee_twd).toBe(34)
  expect(calculateFee(input(f,120,late)).missing_conditions).toContain('cap_reset')
})
test('unknown cap',()=>{
  const f=verified()
  f.fee_rules.cap_status='unknown'
  expect(calculateFee(input(f)).fee_status).toBe('insufficient_rules')
})
test.each([0,-5,NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER,527041])('invalid duration %s',d=>{
  expect(calculateFee(input(verified(),d)).fee_status).toBe('invalid_input')
})
test.each(['2026-02-29T12:00Z','2026-12-25T10:00','2026-12-00T10:00Z','2026-12-25T10:00+15:00','2026-12-25T24:00Z'])('invalid time %s',t=>{
  expect(calculateFee(input(verified(),60,t)).fee_status).toBe('invalid_input')
})
test('identity and vehicle',()=>{
  const x=input(verified())
  expect(calculateFee({...x,parking_uid:'wrong'}).fee_status).toBe('invalid_input')
  expect(calculateFee({...x,vehicle_type:'motorcycle'}).fee_status).toBe('not_applicable')
  expect(calculateFee({...x,vehicle_type:'unknown' as never}).fee_status).toBe('invalid_input')
})
test('monthly rejected',()=>expect(calculateFee(input(draftSchema.parse(draft)[1])).fee_status).toBe('not_applicable'))
test('conflict',()=>{
  const f=verified()
  f.fee_status='conflict'
  expect(calculateFee(input(f)).fee_status).toBe('conflict')
})
test('validity bounds',()=>{
  const f=verified()
  f.effective_from=at
  f.effective_until='2026-12-25T11:00:00+08:00'
  expect(calculateFee(input(f)).estimated_fee_twd).toBe(20)
  expect(calculateFee(input(f,61)).fee_status).toBe('insufficient_rules')
  expect(calculateFee(input(f,60,f.effective_until)).fee_status).toBe('not_applicable')
  f.effective_until=at
  expect(calculateFee(input(f)).fee_status).toBe('invalid_input')
})
test('only explicit verified free',()=>{
  const data=loadParking('sample')
  if(!data.success) throw data.error
  const lot=data.data.parking_lots[0]
  const f=verified()
  f.fee_rules=parseFee({...lot,charge_fee_raw:'小型車：免費'})[0].fee_rules
  f.charge_fee_raw='小型車：免費'
  f.evidence=['免費']
  expect(calculateFee(input(f))).toMatchObject({fee_status:'free',estimated_fee_twd:0})
  const unknown=parseFee({...lot,charge_fee_raw:null})[0]
  expect(calculateFee(input(unknown)).estimated_fee_twd).toBeNull()
})
test.each(['charge_periods','day_types','discount','grace','complex_cap'])('unsupported %s',key=>{
  const f=verified()
  Object.assign(f.fee_rules,{[key]:[1]})
  expect(calculateFee(input(f)).fee_status).toBe('invalid_input')
})
test('no mutation or implicit scenario',()=>{
  const x=input(rows[0],61)
  const before=structuredClone(x)
  const a:Assumptions={...assumptions(rows[0]),subsequent_rounding:'ceil'}
  const result=simulateFee(x,a)
  expect(result).toMatchObject({scenario_fee_twd:40,estimated_fee_twd:null,assumptions:a})
  expect(result.warnings.join()).toContain('歷史')
  expect(simulateFee(x,{}).fee_status).toBe('invalid_input')
  expect(calculateFee(x).estimated_fee_twd).toBeNull()
  expect(x).toEqual(before)
})

test('real E2 vs youth scenario across midnight',()=>{
  for(const [i,fee] of [[1,40],[7,null]] as const) {
    expect(simulateFee(input(rows[i],20,late),assumptions(rows[i])).scenario_fee_twd).toBe(fee)
  }
})
test('partial with only irrelevant rounding unknown',()=>{
  const f=verified(6)
  f.fee_status='partial'
  f.unresolved=['first.rounding','subsequent.rounding']
  expect(calculateFee(input(f,120)).estimated_fee_twd).toBe(40)
})
test('reject unparsed grace in source',()=>{
  const f=verified(1)
  f.charge_fee_raw='機車每次20元，前15分鐘免費'
  expect(calculateFee(input(f)).fee_status).toBe('insufficient_rules')
})
test('unsafe money rejected',()=>{
  const f=verified()
  f.fee_rules.first!.amount_twd=Number.MAX_SAFE_INTEGER
  expect(calculateFee(input(f,120)).fee_status).toBe('invalid_input')
})
test('exact never implies ceil',()=>{
  const f=verified()
  f.fee_rules.subsequent!.rounding='exact'
  expect(calculateFee(input(f,90)).estimated_fee_twd).toBeNull()
  expect(calculateFee(input(f,120)).estimated_fee_twd).toBe(40)
})
test('synthetic free cannot reuse paid evidence',()=>{
  const f=verified()
  Object.assign(f.fee_rules,{mode:'free',first:null,subsequent:null,cap_status:'not_applicable',midnight_policy:'not_applicable'})
  expect(calculateFee(input(f)).estimated_fee_twd).toBeNull()
})
