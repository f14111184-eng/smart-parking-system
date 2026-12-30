import { parseParking } from '../adapters/parkingAdapter'
import { loadParking } from './parkingRepository'
import type { ParkingSnapshot } from '../types/parking'
import type { ApiFailure, ParkingApiClient, RequestTiming } from '../api/types'

export type Source = 'remote_api'|'mock_api'|'local_sample'|'local_legacy'
export type RepositoryState = {
  data:ParkingSnapshot|null
  source:Source|null
  historical:boolean
  timing:RequestTiming|null
  fetched_at:string|null
  last_success_at:string|null
  source_timestamp:string|null
  request_status:'idle'|'local'|'success'|'error'
  data_freshness:'not_assessed'
  fallback_reason:'history_after_failure'|'retained_after_failure'|null
  error:ApiFailure|null
}
type Mode = {source:'remote_api'|'mock_api'; client:ParkingApiClient; historyFallback?:boolean}
  | {source:'local_sample'|'local_legacy'}
type Outcome = {state:RepositoryState; outcome:'accepted'|'cancelled'|'superseded'}

export function createParkingApiRepository(mode:Mode) {
  const idle:RepositoryState={
    data:null,source:null,historical:false,timing:null,fetched_at:null,last_success_at:null,
    source_timestamp:null,request_status:'idle',data_freshness:'not_assessed',fallback_reason:null,error:null,
  }
  let state=idle
  let latest=0
  function local(source:'local_sample'|'local_legacy') {
    const result=loadParking(source==='local_sample'?'sample':'legacy')
    return result.success ? {...idle,data:result.data,source,historical:true,
      source_timestamp:result.data.generated_at,request_status:'local' as const} : idle
  }
  return {
    getState:()=>state,
    async load(signal?:AbortSignal):Promise<Outcome> {
      if(signal?.aborted) return {state,outcome:'cancelled'}
      const sequence=++latest
      if(!('client' in mode)){
        state=local(mode.source)
        return {state,outcome:'accepted'}
      }
      const response=await mode.client.getParking(signal)
      if(signal?.aborted || (!response.ok && response.error.code==='cancelled')) return {state,outcome:'cancelled'}
      if(sequence!==latest) return {state,outcome:'superseded'}
      let error:ApiFailure
      if(response.ok){
        const result=parseParking(response.body)
        if(result.success){
          state={...idle,data:result.data,source:mode.source,timing:response.timing,
            fetched_at:response.timing.completed_at,last_success_at:response.timing.completed_at,
            source_timestamp:result.data.generated_at,request_status:'success'}
          return {state,outcome:'accepted'}
        }
        error={code:'schema_validation',message:'停車資料驗證失敗',
          issues:result.error.issues.map(issue=>({path:issue.path.join('.'),message:issue.message}))}
      } else error=response.error
      const retained=state.last_success_at!==null
      const base=retained ? state : mode.historyFallback===false ? idle : local('local_sample')
      state={...base,timing:response.timing,error,request_status:'error',
        fallback_reason:retained?'retained_after_failure':base.data?'history_after_failure':null}
      return {state,outcome:'accepted'}
    },
  }
}
