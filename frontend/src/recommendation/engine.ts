import type { Candidate, Options, Result } from './types'
import { eligibility } from './eligibility'
import { availabilityScores, defaultParameters, defaultWeights, distanceScore, feeScore, normalizeWeights, validParameters } from './scoring'

const compare = (a:string,b:string) => a<b ? -1 : a>b ? 1 : 0

export function recommend(candidates:readonly Candidate[], options:Options) {
  const requested_weights = {...(options.weights ?? defaultWeights)}
  const parameters = options.parameters ?? defaultParameters
  const valid = validParameters(parameters) &&
    [requested_weights.distance,requested_weights.availability,requested_weights.fee]
      .every(n=>Number.isFinite(n) && n>=0)
  const counts = new Map<string,number>()
  for (const c of candidates) counts.set(c.parking_uid,(counts.get(c.parking_uid) ?? 0)+1)
  const rows = candidates.map(c=>({
    c, excluded:eligibility(c,(counts.get(c.parking_uid) ?? 0)>1),
    fee:valid ? feeScore(c,parameters) : null,
  }))
  const eligible = rows.filter(row=>!row.excluded.length)
  const fee_disabled_reason = !valid ? null : requested_weights.fee===0 ? 'user_weight_zero' :
    eligible.some(row=>row.fee===null) ? 'missing_trusted_fee' : null
  const effective_weights = valid && eligible.length
    ? normalizeWeights({...requested_weights, fee:fee_disabled_reason ? 0 : requested_weights.fee})
    : normalizeWeights({distance:0,availability:0,fee:0})
  const status = !valid ? 'invalid_parameters' : !eligible.length ? 'no_eligible_candidates' :
    !Object.values(effective_weights).some(n=>n>0) ? 'zero_effective_weights' : 'ranked'
  const recommendation_mode = status !== 'ranked' ? 'unrankable' :
    effective_weights.fee>0 ? 'three_indicator' : 'two_indicator'

  const results = rows.map(({c,excluded,fee})=>{
    const canScore = valid && excluded.length===0
    const distance = canScore ? distanceScore(c.distance_m!,parameters) : null
    const [count,ratio,availability] = canScore
      ? availabilityScores(c.available_spaces!,c.car_capacity!,parameters) : [null,null,null]
    const ranked = canScore && status==='ranked'
    const distanceContribution = ranked ? 100*effective_weights.distance*distance! : null
    const availabilityContribution = ranked ? 100*effective_weights.availability*availability! : null
    const feeContribution = ranked && fee!==null ? 100*effective_weights.fee*fee : null
    const sum = ranked ? Math.min(100,distanceContribution!+availabilityContribution!+(feeContribution ?? 0)) : null
    const warnings = [...(c.availability_warnings ?? [])]
    if (options.data_source!=='live') warnings.push('歷史快照，僅供離線排名')
    if (c.data_freshness==='not_assessed') warnings.push('車位新鮮度未判定')
    if (c.distance_source==='ncku_center') warnings.push('距離取自成大參考中心')
    if (fee_disabled_reason==='missing_trusted_fee' && !excluded.length) warnings.push('合格場站缺少可信費用，全體停用費用權重')
    const reasons:string[] = []
    if (ranked && effective_weights.distance>0) reasons.push(`直線距離 ${c.distance_m} m，距離貢獻 ${distanceContribution}`)
    if (ranked && effective_weights.availability>0) reasons.push(`汽車剩餘 ${c.available_spaces}/${c.car_capacity} 格，車位貢獻 ${availabilityContribution}`)
    if (ranked && effective_weights.fee>0) reasons.push(`嚴格費用 ${c.estimated_fee_twd} TWD，費用貢獻 ${feeContribution}`)
    const result:Result = {
      parking_uid:c.parking_uid, distance_source:c.distance_source, data_collect_time:c.data_collect_time,
      data_freshness:c.data_freshness, rank:null, eligible:!excluded.length, total_score:sum,
      distance_score:distance, availability_count_score:count, availability_ratio:ratio,
      availability_score:availability, fee_score:canScore ? fee : null,
      distance_contribution:distanceContribution, availability_contribution:availabilityContribution,
      fee_contribution:feeContribution, effective_weights:{...effective_weights},
      recommendation_reasons:reasons, exclusion_reasons:excluded, warnings,
    }
    return {c,result}
  })

  const byUid = (a:Result,b:Result) => compare(a.parking_uid,b.parking_uid) ||
    compare(JSON.stringify(a),JSON.stringify(b))
  const ranked_results = results.filter(({result})=>result.total_score!==null).sort((a,b)=>
    b.result.total_score!-a.result.total_score! || a.c.distance_m!-b.c.distance_m! ||
    b.c.available_spaces!-a.c.available_spaces! || compare(a.c.parking_uid,b.c.parking_uid)
  ).map(({result},index)=>({...result,rank:index+1}))
  function common<T>(values:T[]) {
    const distinct = new Set(values)
    return distinct.size===0 ? null : distinct.size===1 ? values[0] : 'mixed' as const
  }
  return {
    status,recommendation_mode,requested_weights,effective_weights,fee_disabled_reason,
    eligible_count:eligible.length,excluded_count:rows.length-eligible.length,
    distance_source:common(candidates.map(c=>c.distance_source)),data_source:options.data_source,
    generated_at:options.generated_at,data_freshness:common(candidates.map(c=>c.data_freshness)),
    ranked_results,
    unranked_results:results.map(row=>row.result).filter(r=>r.eligible && r.total_score===null).sort(byUid),
    excluded_results:results.map(row=>row.result).filter(r=>!r.eligible).sort(byUid),
  }
}
