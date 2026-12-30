import { expect, test } from 'vitest'
import { recommend } from '../src/recommendation/engine'
import { candidatesFromSnapshot } from '../src/recommendation/candidates'
import type { Candidate, Options, Weights } from '../src/recommendation/types'
import { defaultParameters } from '../src/recommendation/scoring'
import { loadParking } from '../src/services/parkingRepository'
import { distances } from '../src/services/distance'
import { initialPlan, preview } from '../src/services/feePreview'
import type { CalculationResult } from '../src/fee/calculationTypes'
import { appConfig } from '../src/config/appConfig'

const options:Options = {data_source:'sample',generated_at:'2026-12-25T04:52:38.159475+08:00'}
const row:Candidate = {
  parking_uid:'a', distance_m:100, distance_source:'ncku_center', available_spaces:20, car_capacity:40,
  availability_type:appConfig.availabilityTypes.car, availability_status:'available',
  estimated_fee_twd:20, fee_status:'estimated', data_collect_time:null, data_freshness:'not_assessed',
}
const second = {...row,parking_uid:'b',estimated_fee_twd:80}
const missing = {...second,estimated_fee_twd:null,fee_status:'insufficient_rules' as const}
const cases = [[40,30,30],[70,15,15],[15,70,15],[15,15,70],[100,0,0],[0,100,0],[0,0,100]]
test.each(cases)('weights %i/%i/%i with full and missing fees',(distance,availability,fee)=>{
  const weights={distance,availability,fee}
  const complete=recommend([row,second],{...options,weights})
  const partial=recommend([row,missing],{...options,weights})
  expect(complete.recommendation_mode).toBe(fee?'three_indicator':'two_indicator')
  expect(complete.ranked_results.map(r=>r.parking_uid)).toEqual(['a','b'])
  expect(complete.effective_weights.distance).toBeCloseTo(distance/100,14)
  expect(complete.effective_weights.availability).toBeCloseTo(availability/100,14)
  expect(complete.effective_weights.fee).toBeCloseTo(fee/100,14)
  expect(partial.fee_disabled_reason).toBe(fee?'missing_trusted_fee':'user_weight_zero')
  expect(partial.status).toBe(distance+availability?'ranked':'zero_effective_weights')
  expect(partial.effective_weights.fee).toBe(0)
  if(distance+availability) {
    expect(partial.effective_weights.distance).toBeCloseTo(distance/(distance+availability),14)
    expect(partial.effective_weights.availability).toBeCloseTo(availability/(distance+availability),14)
    expect(partial.ranked_results[0].total_score).toBe(partial.ranked_results[1].total_score)
  } else {
    expect(partial.ranked_results).toEqual([])
    expect(partial.unranked_results).toHaveLength(2)
  }
})

test('free proof status, fee ordering, and independent formula',()=>{
  const free={...row,parking_uid:'free',fee_status:'free' as const,estimated_fee_twd:0}
  const r=recommend([second,row,free],options)
  expect(r.ranked_results.map(x=>x.parking_uid)).toEqual(['free','a','b'])
  const a=r.ranked_results[1]
  expect(a.total_score).toBeCloseTo(40*Math.exp(-0.1)+30*(1-Math.exp(-1)+0.5)/2+30*Math.exp(-1/3),12)
  expect(r.ranked_results[0].fee_score).toBe(1)
  expect(recommend([row,{...free,fee_status:'estimated'}],options).fee_disabled_reason).toBe('missing_trusted_fee')
  expect(recommend([row,{...free,estimated_fee_twd:null}],options).ranked_results.find(x=>x.parking_uid==='free')?.fee_score).toBeNull()
})

test.each(['conflict','not_applicable','invalid_input','insufficient_rules'] as const)('fee status %s excludes supplied amount',fee_status=>{
  expect(recommend([row,{...second,fee_status}],options).fee_disabled_reason).toBe('missing_trusted_fee')
})
test('excluded missing fee cannot disable fee for eligible rows',()=>{
  expect(recommend([row,{...missing,available_spaces:0}],options).recommendation_mode).toBe('three_indicator')
})

test.each<[Partial<Candidate>,string]>([
  [{available_spaces:0},'full'],[{available_spaces:null},'availability_unknown'],
  [{availability_type:appConfig.availabilityTypes.total},'vehicle_unconfirmed'],
  [{car_capacity:0},'capacity_invalid'],[{car_capacity:10},'availability_exceeds_capacity'],
  [{distance_m:NaN},'distance_invalid'],[{distance_m:Infinity},'distance_invalid'],
  [{distance_m:-1},'distance_invalid'],[{distance_m:null},'distance_invalid'],
  [{availability_status:'unknown'},'availability_invalid'],[{available_spaces:-1},'availability_invalid'],
  [{data_freshness:'stale'},'availability_stale'],
])('exclusion %j %s',(change,reason)=>{
  const r=recommend([{...row,...change}],options)
  expect(r.status).toBe('no_eligible_candidates')
  expect(r.excluded_results[0]).toMatchObject({rank:null,total_score:null,exclusion_reasons:expect.arrayContaining([reason])})
})

test('empty and duplicate/conflicting UIDs',()=>{
  expect(recommend([],options).status).toBe('no_eligible_candidates')
  expect(recommend([row,{...row,distance_m:200}],options).excluded_results.every(r=>r.exclusion_reasons.includes('duplicate_uid'))).toBe(true)
})

test.each([-1,NaN,Infinity])('invalid weight %s',distance=>{
  expect(recommend([row],{...options,weights:{distance,availability:30,fee:30}}).status).toBe('invalid_parameters')
})
test.each([{L:0},{N:Infinity},{B:NaN},{alpha:-0.1},{alpha:1.1},{B:-1}])('invalid parameters %j',bad=>{
  expect(recommend([row],{...options,parameters:{...defaultParameters,...bad}}).status).toBe('invalid_parameters')
})
test('zero and very large finite weights',()=>{
  expect(recommend([row],{...options,weights:{distance:0,availability:0,fee:0}}).status).toBe('zero_effective_weights')
  const max=Number.MAX_VALUE
  expect(recommend([row],{...options,weights:{distance:max,availability:max,fee:max}}).effective_weights.distance).toBeCloseTo(1/3)
})

test('tie breaks and input order and mutation',()=>{
  const weights:Weights={distance:0,availability:0,fee:100}
  const input=Object.freeze([
    Object.freeze({...row,parking_uid:'d',distance_m:200}),
    Object.freeze({...row,parking_uid:'c',available_spaces:19}),
    Object.freeze({...row,parking_uid:'b'}),
    Object.freeze(row),
  ])
  const before=structuredClone(input)
  const result=recommend(input,{...options,weights})
  expect(result.ranked_results.map(x=>x.parking_uid)).toEqual(['a','b','c','d'])
  expect(recommend([...input].reverse(),{...options,weights})).toEqual(result)
  expect(recommend(input,{...options,weights})).toEqual(result)
  expect(input).toEqual(before)
})
test('individual metrics stable and contributions add up',()=>{
  const before=recommend([row,second],options).ranked_results[0]
  const after=recommend([row,second,{...second,parking_uid:'far',distance_m:100000}],options).ranked_results[0]
  expect(before).toEqual(after)
  expect(after.total_score).toBeCloseTo(after.distance_contribution!+after.availability_contribution!+after.fee_contribution!,12)
  expect(after.total_score).toBeGreaterThanOrEqual(0)
  expect(after.total_score).toBeLessThanOrEqual(100)
})

function sample(mode:'sample'|'legacy') {
  const result=loadParking(mode)
  if(!result.success) throw result.error
  return result.data
}
const current=sample('sample')
const plan=initialPlan(Date.parse('2026-12-25T02:00:00Z'))
const strictFees=new Map(current.parking_lots.map(lot=>[lot.parking_uid,preview(lot,plan).strict!]))
test('legacy totals excluded, GPS updates by UID',()=>{
  const legacy=sample('legacy')
  const old=recommend(candidatesFromSnapshot(legacy,distances(legacy),strictFees),{...options,data_source:'legacy'})
  expect(old.excluded_count).toBe(6)
  expect(old.excluded_results.every(x=>x.exclusion_reasons.includes('vehicle_unconfirmed'))).toBe(true)
  const gps=candidatesFromSnapshot(current,distances(current,current.parking_lots[0]),strictFees)
  expect(recommend(gps,options).distance_source).toBe('gps')
  expect(gps[0].distance_m).toBe(0)
  expect(gps[1].distance_m).not.toBe(current.parking_lots[1].distance_to_ncku_m)
})
test('adapter rejects scenario, even with a supplied estimate',()=>{
  const trial:CalculationResult={...strictFees.values().next().value!,estimated_fee_twd:20,
    scenario_fee_twd:20,fee_status:'estimated',assumptions:{valid_for_stay:true}}
  const fees=new Map([[current.parking_lots[0].parking_uid,trial]])
  expect(candidatesFromSnapshot(current,distances(current),fees)[0].estimated_fee_twd).toBeNull()
})

test('six historical rows match independent golden results',()=>{
  // Values calculated separately using exp and direct substitution of the raw sample counts.
  const golden=[[704.7,123,159,0.7735849057,0.4942568291,0.9978665182,0.8857257119,28.2432473752,37.9596733691,66.2029207443],[742,31,57,0.5438596491,0.4761606413,0.7877520262,0.6658058376,27.2091795018,28.5345358992,55.743715401],[912.5,26,63,0.4126984127,0.4015191703,0.727468207,0.5700833098,22.9439525894,24.43214185,47.3760944393],[1235.3,31,58,0.5344827586,0.290747525,0.7877520262,0.6611173924,16.6141442872,28.3336025313,44.9477468185],[1251.4,82,259,0.3166023166,0.2861039708,0.9834273246,0.6500148206,16.3487983308,27.8577780257,44.2065763565],[1267.6,61,191,0.3193717277,0.2815064271,0.9526410756,0.6360064017,16.0860815493,27.2574172148,43.3434987641]]
  const ids=['1','2','3','4','5','6']
  const candidates=candidatesFromSnapshot(current,distances(current),strictFees)
  const report=recommend(candidates,options)
  expect(report).toMatchObject({recommendation_mode:'two_indicator',fee_disabled_reason:'missing_trusted_fee',
    eligible_count:6,excluded_count:0,data_freshness:'not_assessed',distance_source:'ncku_center'})
  expect(report.ranked_results.map(x=>x.parking_uid)).toEqual(ids.map(id=>'demo_'+id))
  report.ranked_results.forEach((r,i)=>{
    const c=candidates.find(c=>c.parking_uid===r.parking_uid)!
    const actual=[c.distance_m,c.available_spaces,c.car_capacity,r.availability_ratio,r.distance_score,
      r.availability_count_score,r.availability_score,r.distance_contribution,r.availability_contribution,r.total_score]
    actual.forEach((value,j)=>expect(value).toBeCloseTo(golden[i][j],8))
    expect(r.rank).toBe(i+1)
    expect(r.fee_score).toBeNull()
    expect(r.fee_contribution).toBeNull()
    expect(r.warnings).toContain('歷史快照，僅供離線排名')
  })
})
