import { recommend } from '../src/recommendation/engine'
import { defaultParameters, defaultWeights } from '../src/recommendation/scoring'
import { candidatesFromSnapshot } from '../src/recommendation/candidates'
import type { Candidate, Parameters, Weights } from '../src/recommendation/types'
import { loadParking } from '../src/services/parkingRepository'
import { assessAvailability } from '../src/services/availability'
import { distances } from '../src/services/distance'
import { preview, type Plan } from '../src/services/feePreview'
import type { CalculationResult } from '../src/fee/calculationTypes'

export function analyze() {
  const loaded = loadParking('sample')
  if (!loaded.success) throw loaded.error
  const snapshot = loaded.data
  const plan:Plan = {date:'2026-12-25',time:'10:00',minutes:'60',vehicle:'small_car',trial:false,enabled:[]}
  const strict = new Map(snapshot.parking_lots.flatMap(lot=>{
    const fee = preview(lot,plan).strict
    return fee ? [[lot.parking_uid,fee] as const] : []
  }))
  const historical = candidatesFromSnapshot(snapshot,distances(snapshot),strict)
  const names = ['社 E2','社 E1','開南街','大道停6','東光路','青年路']
  const labels = new Map(historical.map((c,i)=>[c.parking_uid,names[i]]))
  // These amounts represent confirmed synthetic outcomes for the controlled experiment.
  const synthetic:Candidate[] = [20,80,0,40,60,120].map((fee,i)=>({
    ...historical[i===1?0:i], parking_uid:'fixture-'+(i+1),
    estimated_fee_twd:fee, fee_status:fee===0?'free':'estimated', data_collect_time:null,
  }))
  synthetic.forEach((c,i)=>labels.set(c.parking_uid,'合成 '+(i+1)))
  const withoutFee = (c:Candidate):Candidate=>({...c,estimated_fee_twd:null,fee_status:'insufficient_rules'})
  type Nature = 'historical'|'synthetic'|'simulated_position'|'synthetic_availability'
  function run(scenario_id:string, label:string, data_nature:Nature, input:readonly Candidate[],
    weights:Weights=defaultWeights, parameters:Parameters=defaultParameters,
    position?:{latitude:number;longitude:number}) {
    const report = recommend(input,{data_source:'sample',generated_at:snapshot.generated_at,weights,parameters})
    const byUid = new Map(input.map(c=>[c.parking_uid,c]))
    return {scenario_id,label,data_nature,parameters,position:position??null,
      data_source:data_nature==='synthetic'?'synthetic_fixture':'parking_sample.json',
      origin_snapshot_generated_at:snapshot.generated_at, status:report.status,
      recommendation_mode:report.recommendation_mode,fee_disabled_reason:report.fee_disabled_reason,
      requested_weights:report.requested_weights,effective_weights:report.effective_weights,
      eligible_count:report.eligible_count,excluded_count:report.excluded_count,
      rows:[...report.ranked_results,...report.unranked_results,...report.excluded_results].map(row=>{
        const c = byUid.get(row.parking_uid)!
        return {...row,name:labels.get(row.parking_uid),distance_m:c.distance_m, available_spaces:c.available_spaces,
          car_capacity:c.car_capacity,estimated_fee_twd:c.estimated_fee_twd,fee_status:c.fee_status,
          availability_type:c.availability_type,availability_status:c.availability_status,
          warnings:data_nature==='synthetic'
            ? ['合成費用與場站，僅供受控分析',...row.warnings.filter(w=>w!=='歷史快照，僅供離線排名')]
            : row.warnings}
      })}
  }
  const weights = [[40,30,30],[70,15,15],[15,70,15],[15,15,70],[100,0,0],[0,100,0],[0,0,100]]
  const cases = weights.flatMap(([distance,availability,fee],i)=>[
    run('SA-01-H'+(i+1),`${distance}/${availability}/${fee}`,'historical',historical,{distance,availability,fee}),
    run('SA-01-S'+(i+1),`${distance}/${availability}/${fee}`,'synthetic',synthetic,{distance,availability,fee}),
  ])
  for (const [group,key,values,input] of [
    ['02','L',[500,1000,1500,2000],historical],
    ['03','N',[5,10,20,50,100],historical],
    ['04','alpha',[0,0.25,0.5,0.75,1],historical],
    ['05','B',[20,40,60,100,200],synthetic],
  ] as const) {
    for (const value of values) cases.push(run(`SA-${group}-${value}`,String(value),
      group==='05'?'synthetic':'historical',input,defaultWeights,{...defaultParameters,[key]:value}))
  }
  const {center_latitude:latitude,center_longitude:longitude} = snapshot.area
  // WGS84 local angular offsets approximate 500 m in the four cardinal directions.
  const dLat = 0.004497
  const dLon = 0.004884
  for (const [label,dy,dx] of [['中心',0,0],['北',dLat,0],['南',-dLat,0],
    ['東',0,dLon],['西',0,-dLon]] as const) {
    const point = {latitude:latitude+dy,longitude:longitude+dx}
    cases.push(run('SA-06-'+label,label,'simulated_position',
      candidatesFromSnapshot(snapshot,distances(snapshot,point),strict),defaultWeights,defaultParameters,point))
  }
  const changes = [
    ['原始',historical.map(c=>c.available_spaces)],
    ['減少',historical.map(c=>Math.floor(c.available_spaces!/2))],
    ['首名滿位',[0,...historical.slice(1).map(c=>c.available_spaces)]],
    ['首名未知',[null,...historical.slice(1).map(c=>c.available_spaces)]],
    ['超過容量',[historical[0].car_capacity!+1,...historical.slice(1).map(c=>c.available_spaces)]],
    ['全滿',historical.map(()=>0)],
  ] as const
  for (const [label,values] of changes) {
    const changed = {...snapshot,parking_lots:snapshot.parking_lots.map((lot,i)=>{
      const candidate = {...lot,available_spaces:values[i]}
      return {...candidate,availability:assessAvailability(candidate)}
    })}
    const outcome = run('SA-07-'+label,label,label==='原始'?'historical':'synthetic_availability',
      candidatesFromSnapshot(changed,distances(changed),strict))
    cases.push({...outcome, rows:outcome.rows.map(row=>({...row,
      raw_available_spaces:changed.parking_lots.find(lot=>lot.parking_uid===row.parking_uid)!.available_spaces,
    }))})
  }
  const trial:CalculationResult = {estimated_fee_twd:null,scenario_fee_twd:20,
    fee_status:'estimated',assumptions:{valid_for_stay:true},missing_conditions:[],warnings:[],calculation_breakdown:[]}
  const trialRows = candidatesFromSnapshot(snapshot,distances(snapshot),
    new Map(snapshot.parking_lots.map(lot=>[lot.parking_uid,trial])))
  const scenarios = [
    ['完整可信',synthetic],['部分缺少',[withoutFee(synthetic[0]),...synthetic.slice(1)]],
    ['全部缺少',synthetic.map(withoutFee)],['只有試算',synthetic.map((c,i)=>({...c,
      estimated_fee_twd:trialRows[i].estimated_fee_twd,fee_status:trialRows[i].fee_status}))],
    ['排除場缺費',[{...withoutFee(synthetic[0]),available_spaces:0},...synthetic.slice(1)]],
    ['純費用不足',[withoutFee(synthetic[0]),...synthetic.slice(1)]],
  ] as const
  for(const [label,input] of scenarios) cases.push(run('SA-08-'+label,label,'synthetic',input,
    label==='純費用不足'?{distance:0,availability:0,fee:100}:defaultWeights))
  const baseline = new Map(cases[0].rows.map(row=>[row.parking_uid,row.rank]))
  const syntheticBaseline = new Map(cases[1].rows.map(row=>[row.parking_uid,row.rank]))
  return cases.map(scenario=>({...scenario,rows:scenario.rows.map(row=>{
    const base = (scenario.data_nature==='synthetic'?syntheticBaseline:baseline).get(row.parking_uid)??null
    return {...row,baseline_rank:base,rank_delta:base===null||row.rank===null?null:row.rank-base}
  })}))
}
