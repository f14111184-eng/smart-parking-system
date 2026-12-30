import { z } from 'zod'
import type { Source } from './parkingApiRepository'
import type { ParkingSnapshot } from '../types/parking'

export const freshnessThresholds = Object.freeze({freshSeconds:300, staleAfterSeconds:600})
export type FreshnessStatus = 'fresh'|'aging'|'stale'|'unknown'|'historical'
export type FreshnessResult = {
  freshness_status:FreshnessStatus
  age_seconds:number|null
  source_timestamp:string|null
  reason:'historical'|'missing_source'|'invalid_timestamp'|'future_timestamp'|'invalid_clock'|
    'invalid_thresholds'|'within_fresh'|'within_aging'|'past_threshold'
  warnings:string[]
}
const timestamp=z.iso.datetime({offset:true})
export function assessFreshness(
  source_timestamp:string|null|undefined, nowMs:number, source:Source,
  thresholds=freshnessThresholds,
):FreshnessResult {
  const finish=(freshness_status:FreshnessStatus,reason:FreshnessResult['reason'],
    age_seconds:number|null=null, warning?:string):FreshnessResult=>({
    freshness_status,reason,age_seconds,source_timestamp:source_timestamp??null,warnings:warning?[warning]:[],
  })
  if(source==='local_sample'||source==='local_legacy')
    return finish('historical','historical',null,'歷史快照，僅供離線推薦示範')
  if(source_timestamp==null || source_timestamp==='') return finish('unknown','missing_source',null,'未確認車位來源時間')
  if(!timestamp.safeParse(source_timestamp).success) return finish('unknown','invalid_timestamp',null,'車位來源時間格式或時區無效')
  const sourceMs=Date.parse(source_timestamp)
  if(!Number.isFinite(sourceMs)) return finish('unknown','invalid_timestamp',null,'車位來源時間無法解析')
  const age=(nowMs-sourceMs)/1000
  if(!Number.isFinite(age)) return finish('unknown','invalid_clock',null,'目前時間無法判定')
  if(age<0) return finish('unknown','future_timestamp',null,'來源時間晚於目前時間')
  const {freshSeconds,staleAfterSeconds}=thresholds
  if(!Number.isFinite(freshSeconds)||!Number.isFinite(staleAfterSeconds)||freshSeconds<0||staleAfterSeconds<freshSeconds)
    return finish('unknown','invalid_thresholds',null,'新鮮度門檻無效')
  if(age<=freshSeconds) return finish('fresh','within_fresh',age)
  if(age<=staleAfterSeconds) return finish('aging','within_aging',age,'車位資料可能逐漸過期')
  return finish('stale','past_threshold',age,'車位資料已過期，保留最後已知數量')
}

export function snapshotFreshness(snapshot:ParkingSnapshot,source:Source,nowMs:number) {
  const batch=assessFreshness(snapshot.availability_source_update_time,nowMs,source)
  return new Map(snapshot.parking_lots.map(lot=>{
    if(source==='mock_api') return [lot.parking_uid,assessFreshness(lot.data_collect_time,nowMs,source)]
    if(source!=='remote_api'||lot.source_update_time==null||batch.age_seconds===null)
      return [lot.parking_uid,batch]
    const individual=assessFreshness(lot.source_update_time,nowMs,source)
    // A newer clock cannot erase an older confirmed source time.
    return [lot.parking_uid,individual.age_seconds===null||individual.age_seconds>batch.age_seconds?individual:batch]
  }))
}

export function subscribeFreshnessClock(publish:(nowMs:number)=>void, visibility:EventTarget, now=Date.now) {
  const tick=()=>publish(now())
  const timer=setInterval(tick,1000)
  visibility.addEventListener('visibilitychange',tick)
  tick()
  return ()=>{
    clearInterval(timer)
    visibility.removeEventListener('visibilitychange',tick)
  }
}
