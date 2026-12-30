import { decideFeeSnapshot, type TrustedPublication } from './feeSnapshotPolicy'
import local from '../../FeeData.draft.json'
import { draftSchema } from '../fee/schema'
import type { FeeSnapshot } from '../adapters/feeSnapshotAdapter'
import type { FeeApiClient } from '../api/feeClient'
import type { ApiFailure, RequestTiming } from '../api/types'

type Source='local_draft'|'mock_api'|'remote_api'
type LocalDraft={schema_version:null;generated_at:null;fees:FeeSnapshot['fees']}
// Optional integration seam for an agreed and verified publisher protocol.
type PublicationReader=(snapshot:FeeSnapshot)=>TrustedPublication|undefined
type Options={source:'local_draft'}|{source:'mock_api'|'remote_api';client:FeeApiClient;historyFallback?:boolean;trustedPublication?:PublicationReader}

export type FeeRepositoryState={
  requested_source:Source
  actual_source:Source|null
  request_status:'idle'|'local'|'success'|'error'
  last_success_at:string|null
  last_valid_snapshot:FeeSnapshot|LocalDraft|null
  publication:ReturnType<typeof decideFeeSnapshot>|null
  timing:RequestTiming|null
  error:ApiFailure|null
  fallback_reason:'local_after_failure'|'retained_after_failure'|null
}
type Outcome={state:FeeRepositoryState;outcome:'accepted'|'superseded'|'cancelled'}
export function createFeeApiRepository(mode:Options){
  const initial:FeeRepositoryState={requested_source:mode.source,actual_source:null,request_status:'idle',
    last_success_at:null,last_valid_snapshot:null,publication:null,timing:null,error:null,fallback_reason:null}
  let state=initial
  let latest=0
  function localDraft():FeeRepositoryState{
    const parsed=draftSchema.safeParse(local)
    if(!parsed.success)return {...initial,request_status:'error',
      error:{code:'schema_validation',message:'本機費率草案驗證失敗'}}
    return {...initial,actual_source:'local_draft',request_status:'local',
      last_valid_snapshot:{schema_version:null,generated_at:null,fees:parsed.data}}
  }
  return {
    getState:()=>state,
    async load(signal?:AbortSignal):Promise<Outcome>{
      if(signal?.aborted)return {state,outcome:'cancelled'}
      const sequence=++latest
      if(mode.source==='local_draft'){
        state=localDraft()
        return {state,outcome:'accepted'}
      }
      const response=await mode.client.getFees(signal)
      if(signal?.aborted || !response.ok&&response.error.code==='cancelled')return {state,outcome:'cancelled'}
      if(sequence!==latest)return {state,outcome:'superseded'}
      if(response.ok){
        const snapshotBefore=state.actual_source===mode.source?state.last_valid_snapshot:null
        const previous=snapshotBefore?.schema_version?snapshotBefore:null
        const publication=decideFeeSnapshot(previous,response.data,
          previous?mode.trustedPublication?.(previous):undefined,mode.trustedPublication?.(response.data))
        if(!publication.accept){
          state={...state,publication,request_status:'error',timing:response.timing,
            error:{code:'publication_rejected',message:publication.order==='older'?'拒絕回退至較早的費率版本':'相同發布版本的費率內容衝突'},
            fallback_reason:'retained_after_failure'}
          return {state,outcome:'accepted'}
        }
        const snapshot=publication.content==='identical' && !mode.trustedPublication && previous ? previous : response.data
        state={...initial,actual_source:mode.source,request_status:'success',last_valid_snapshot:snapshot,publication,
          last_success_at:response.timing.completed_at,timing:response.timing}
      }else{
        const retained=state.last_success_at!==null
        const base=retained?state:mode.historyFallback===false?initial:localDraft()
        state={...base,request_status:'error',timing:response.timing,error:response.error,
          fallback_reason:retained?'retained_after_failure':base.last_valid_snapshot?'local_after_failure':null}
      }
      return {state,outcome:'accepted'}
    },
  }
}
