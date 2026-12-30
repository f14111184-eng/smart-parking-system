import { createJsonApiTransport, type ClientOptions } from './client'
import { parseFeeSnapshot, type FeeSnapshot } from '../adapters/feeSnapshotAdapter'
import type { ApiFailure, RequestTiming } from './types'

export type FeeApiResult={ok:true;data:FeeSnapshot;timing:RequestTiming}|
  {ok:false;error:ApiFailure;timing:RequestTiming}
export type FeeApiClient={getFees(signal?:AbortSignal):Promise<FeeApiResult>}

export function createFeeApiClient(options:Omit<ClientOptions,'mockRefresh'|'refreshTimeoutMs'>={}):FeeApiClient {
  const transport=createJsonApiTransport({...options,mockRefresh:false})
  return {async getFees(signal){
    const response=await transport.get('/api/fees',signal)
    if(!response.ok)return response
    return {...parseFeeSnapshot(response.body),timing:response.timing}
  }}
}
