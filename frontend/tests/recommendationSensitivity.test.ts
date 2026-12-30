import { expect,test } from 'vitest'
import { analyze } from '../scripts/analyze-recommendation'
import { recommend } from '../src/recommendation/engine'
import { loadParking } from '../src/services/parkingRepository'
import { appConfig } from '../src/config/appConfig'
import type { Candidate } from '../src/recommendation/types'

const cases=analyze()
const get=(id:string)=>cases.find(s=>s.scenario_id===id)!
const options={data_source:'sample',generated_at:'2026-12-25T04:52:38.159475+08:00'} as const
const sample:Candidate={parking_uid:'fixture',distance_m:500,distance_source:'ncku_center',
  available_spaces:20,car_capacity:100,availability_type:appConfig.availabilityTypes.car,
  availability_status:'available',estimated_fee_twd:40,fee_status:'estimated',
  data_collect_time:null,data_freshness:'not_assessed'}
const score=(patch:Partial<Candidate>)=>recommend([{...sample,...patch}],options).ranked_results[0]

test.each([
  ['distance_m',[0,500,1000,5000],'distance_score',-1],
  ['available_spaces',[1,5,20,100],'availability_score',1],
  ['estimated_fee_twd',[1,20,60,200],'fee_score',-1],
] as const)('%s monotonic with other inputs fixed',(input,values,key,direction)=>{
  const points=values.map(value=>score({[input]:value})[key]!)
  expect(points.every((point,i)=>i===0||direction*(point-points[i-1])>=0)).toBe(true)
})
test('full matrix coverage, ranges and contribution sums',()=>{
  expect(cases).toHaveLength(50)
  expect(cases.reduce((count,s)=>count+s.rows.length,0)).toBe(300)
  for(const s of cases) for(const r of s.rows){
    for(const value of [r.distance_score,r.availability_count_score,r.availability_ratio,r.availability_score,r.fee_score])
      if(value!==null) expect(value>=0 && value<=1 && Number.isFinite(value)).toBe(true)
    if(r.total_score!==null){
      expect(r.total_score>=0 && r.total_score<=100 && Number.isFinite(r.total_score)).toBe(true)
      expect(r.total_score).toBeCloseTo((r.distance_contribution??0)+(r.availability_contribution??0)+(r.fee_contribution??0),12)
    }
  }
})
test('baseline matches independently calculated scores and same-input runs agree',()=>{
  const original=loadParking()
  expect(get('SA-01-H1').rows.map(r=>r.name)).toEqual(['社 E2','社 E1','開南街','大道停6','東光路','青年路'])
  get('SA-01-H1').rows.forEach((r,i)=>expect(r.total_score).toBeCloseTo(
    [66.2029207443,55.743715401,47.3760944393,44.9477468185,44.2065763565,43.3434987641][i],8))
  expect(analyze()).toEqual(cases)
  expect(loadParking()).toEqual(original)
})
test('N marginal gain decreases for equal increases in spaces',()=>{
  const points=[5,10,15,20].map(available_spaces=>score({available_spaces}).availability_count_score!)
  expect(points[1]-points[0]).toBeGreaterThan(points[2]-points[1])
  expect(points[2]-points[1]).toBeGreaterThan(points[3]-points[2])
})
test('alpha endpoints reproduce ratio and count',()=>{
  for(const r of get('SA-04-0').rows) expect(r.availability_score).toBe(r.availability_ratio)
  for(const r of get('SA-04-1').rows) expect(r.availability_score).toBe(r.availability_count_score)
})
test.each([20,40,60,100,200])('B=%i preserves cost ordering under identical distance and capacity',B=>{
  const pair=get('SA-05-'+B).rows.filter(r=>['fixture-1','fixture-2'].includes(r.parking_uid))
  expect(pair[0].distance_m).toBe(pair[1].distance_m)
  expect(pair[0].available_spaces).toBe(pair[1].available_spaces)
  expect(pair[0].car_capacity).toBe(pair[1].car_capacity)
  expect(pair[0].fee_score!).toBeGreaterThan(pair[1].fee_score!)
  expect(pair[0].parking_uid).toBe('fixture-1')
})
test('five distinct reproducible Haversine positions',()=>{
  const gps=cases.filter(s=>s.data_nature==='simulated_position')
  expect(new Set(gps.map(s=>JSON.stringify(s.position))).size).toBe(5)
  expect(gps.every(s=>s.rows.every(r=>r.distance_source==='gps'))).toBe(true)
})
test.each([['首名滿位','full'],['首名未知','availability_unknown'],['超過容量','availability_unknown']])('%s keeps an excluded row',(label,reason)=>{
  const scenario=get('SA-07-'+label)
  expect(scenario.excluded_count).toBe(1)
  expect(scenario.rows.find(r=>r.name==='社 E2')).toMatchObject({rank:null,exclusion_reasons:expect.arrayContaining([reason])})
  if(label==='超過容量')expect(scenario.rows.find(r=>r.name==='社 E2')?.warnings.join()).toContain('超過汽車容量')
})
test('all full, no candidate ranked',()=>expect(get('SA-07-全滿').status).toBe('no_eligible_candidates'))
test.each(['部分缺少','全部缺少','只有試算'])('%s downgrades the entire batch',label=>{
  const {effective_weights,fee_disabled_reason,rows}=get('SA-08-'+label)
  expect(fee_disabled_reason).toBe('missing_trusted_fee')
  expect(effective_weights.distance).toBeCloseTo(4/7,12)
  expect(effective_weights.availability).toBeCloseTo(3/7,12)
  expect(rows.every(r=>(r.fee_contribution??0)===0)).toBe(true)
  if(label==='只有試算')expect(rows.every(r=>r.estimated_fee_twd===null)).toBe(true)
})
test('excluded missing fee, complete and fee-only missing',()=>{
  expect(get('SA-08-完整可信').effective_weights.fee).toBeCloseTo(0.3)
  expect(get('SA-08-排除場缺費').effective_weights.fee).toBeCloseTo(0.3)
  expect(get('SA-08-純費用不足').status).toBe('zero_effective_weights')
  expect(get('SA-01-H7').status).toBe('zero_effective_weights')
})
