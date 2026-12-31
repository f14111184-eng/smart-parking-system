import { createContext, useContext, useMemo, useState } from 'react'
import { candidatesFromSnapshot } from '../recommendation/candidates'
import { recommend } from '../recommendation/engine'
import { defaultWeights } from '../recommendation/scoring'
import type { Result, Weights } from '../recommendation/types'
import type { ParkingSnapshot } from '../types/parking'
import type { distances } from '../services/distance'
import type { Preview } from '../services/feePreview'
import type { CalculationResult } from '../fee/calculationTypes'
import type { FreshnessResult } from '../services/freshness'

export const RecommendationContext = createContext<ReadonlyMap<string, Result> | null>(null)
const presets = {
  綜合推薦: defaultWeights,
  距離優先: {distance:70, availability:15, fee:15},
  車位優先: {distance:15, availability:70, fee:15},
  費用優先: {distance:15, availability:15, fee:70},
}
type Preference = keyof typeof presets
const indicators = {distance:'距離',availability:'車位',fee:'費用'} as const
const keys = Object.keys(indicators) as (keyof Weights)[]
const reasons:Record<string,string> = {
  full:'汽車車位已滿', availability_unknown:'剩餘車位未知', vehicle_unconfirmed:'車位車種未確認',
  availability_invalid:'車位資料異常或狀態未知', capacity_invalid:'汽車容量無效',
  availability_exceeds_capacity:'剩餘數超過汽車容量', distance_invalid:'距離無效',
  availability_stale:'車位資料已過期', duplicate_uid:'停車場識別碼重複', invalid_uid:'停車場識別碼無效',
  availability_freshness_unknown:'無法判定車位新鮮度',
}
const number = (n:number|null) => n===null ? '—' : n.toFixed(2)

export function useRecommendation(
  data:ParkingSnapshot, source:'sample'|'legacy'|'live', distance:ReturnType<typeof distances>,
  fees:ReadonlyMap<string,Preview>, simulated=false, freshness?:ReadonlyMap<string,FreshnessResult>|null,
) {
  const [preference,setPreference] = useState<Preference>('綜合推薦')
  const [original,setOriginal] = useState(false)
  const weights = presets[preference]
  const report = useMemo(()=>{
    const strict = new Map<string,CalculationResult>()
    for (const [uid,fee] of fees) if (fee.strict) strict.set(uid,fee.strict)
    const statuses=new Map(freshness && [...freshness].map(([uid,value])=>[uid,value.freshness_status]))
    return recommend(candidatesFromSnapshot(data,distance,strict,statuses),{
      weights,data_source:source,generated_at:data.generated_at,
    })
  },[data,source,distance,fees,weights,freshness])
  const ordered = [...report.ranked_results,...report.unranked_results,...report.excluded_results]
  const byUid = new Map(ordered.map(row=>[row.parking_uid,row]))
  const lots = new Map(data.parking_lots.map(lot=>[lot.parking_uid,lot]))
  const displayed = original ? data.parking_lots : ordered.map(row=>lots.get(row.parking_uid)!)
  const panel = <div className="planner recommendation">
    <h2>推薦偏好</h2>
    <div className="modes" role="group" aria-label="推薦偏好">
      {(Object.keys(presets) as Preference[]).map(name=>
        <button type="button" key={name} aria-pressed={preference===name} onClick={()=>setPreference(name)}>{name}</button>)}
    </div>
    <button type="button" className="reset" onClick={()=>{setPreference('綜合推薦');setOriginal(false)}}>恢復預設設定</button>
    <p>{simulated?'模擬資料推薦示範':source==='live'?'API 資料推薦':'歷史資料推薦示範'}</p>
    <p>距離基準 · {distance.basis==='成大中心'?'成大中心參考位置':'目前位置'}</p>
    <div className="recommendation-weights">
      <p>設定權重 · {keys.map(key=>indicators[key]+' '+report.requested_weights[key]).join('／')}</p>
      <p>實際權重 · {keys.map(key=>indicators[key]+' '+(report.effective_weights[key]*100).toFixed(2)+'%').join('／')}</p>
    </div>
    <div className="ranking-status" role="status">
      {report.fee_disabled_reason==='missing_trusted_fee' && <p>目前缺乏可信費率，費用指標暫停使用。</p>}
      {preference==='費用優先' && report.fee_disabled_reason==='missing_trusted_fee' && <p>費用優先設定已降級，實際排名未考慮費用。</p>}
      {report.status==='zero_effective_weights' && <p>無法排名，有效權重總和為零。</p>}
      {report.status==='no_eligible_candidates' && <p>{source==='live'
        ? report.excluded_results.length>0 && report.excluded_results.every(row=>row.exclusion_reasons.includes('availability_stale'))
          ? '所有場站的車位資料均已過期，無法提供即時推薦。'
          : '無可確認的即時推薦結果。'
        : '目前沒有符合汽車推薦條件的場站。'}</p>}
      {report.status==='ranked' && <p>已排名 {report.ranked_results.length} 座 · 排除 {report.excluded_count} 座</p>}
    </div>
  </div>
  const sortControl = <button className="list-order" type="button" aria-pressed={original}
    onClick={()=>setOriginal(!original)}>{original?'切換至推薦排序':'切換至原始清單'}</button>
  return {panel,sortControl,displayed,byUid}
}

export function RecommendationDetails({uid}:{uid:string}) {
  const row = useContext(RecommendationContext)?.get(uid)
  if (!row) return null
  return <div className={'ranking'+(row.rank===1?' leading':'')}>
    <b className="rank-score">{row.rank===null
      ? row.eligible?'無法排名':'不參與排名'
      : `第 ${row.rank} 名 · ${number(row.total_score)} 分`}</b>
    {row.exclusion_reasons.length>0 && <p>{row.exclusion_reasons.map(reason=>reasons[reason]??reason).join('、')}</p>}
    <details onClick={e=>e.stopPropagation()}>
      <summary>推薦理由與資料限制</summary>
      {row.recommendation_reasons.length>0 && <ul>{row.recommendation_reasons.map(reason=><li key={reason}>{reason.replace(/(貢獻 )(\d+(?:\.\d+)?)/,(_,label,value)=>label+Number(value).toFixed(2))}</li>)}</ul>}
      {row.rank!==null && <p>加權貢獻 · 距離 {number(row.distance_contribution)}／車位 {number(row.availability_contribution)}／費用 {number(row.fee_contribution)}</p>}
      {row.warnings.map((warning,index)=><p key={index}>{warning}</p>)}
    </details>
  </div>
}
