import { createContext, useContext } from 'react'
import type { FreshnessResult, FreshnessStatus } from '../services/freshness'

export const FreshnessContext=createContext<ReadonlyMap<string,FreshnessResult>|null>(null)
export const freshnessLabels:Record<FreshnessStatus,string>={
  fresh:'時效內',aging:'接近過期',stale:'已過期',unknown:'新鮮度未知',historical:'歷史資料',
}

export function LotFreshness({uid}:{uid:string}){
  const value=useContext(FreshnessContext)?.get(uid)
  if(!value) return null
  const {freshness_status,age_seconds,source_timestamp,warnings}=value
  return <div className="lot-freshness" data-freshness={freshness_status}>
    <b>{freshnessLabels[freshness_status]}</b>
    <p>{freshness_status==='historical'?'歷史車位來源時間':'車位來源時間'} · {source_timestamp?<time dateTime={source_timestamp}>{source_timestamp}</time>:'未確認'}</p>
    <p>資料年齡 · {age_seconds===null?'無法判定':Math.floor(age_seconds)+' 秒'}</p>
    {['stale','unknown'].includes(freshness_status) && <p>上方數字為最後已知車位資訊。</p>}
    {warnings.map(warning=><p key={warning}>{warning}</p>)}
  </div>
}
