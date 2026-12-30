import { createFeeApiClient } from '../api/feeClient'
import { createFeeApiRepository, type FeeRepositoryState } from './feeApiRepository'
import type { DataConfig } from './parkingDataController'

export type FeeDataState=FeeRepositoryState & {loading:boolean}

export function createFeeDataController(config:DataConfig,fetchImpl?:typeof fetch){
  const source=config.requested_source
  const api=(source==='mock_api'||source==='remote_api'&&config.remoteProxy) && !config.configurationError && config.baseUrl
    ? createFeeApiClient({baseUrl:config.baseUrl,fetchImpl}):null
  const repository=createFeeApiRepository(api?{source:source==='remote_api'?'remote_api':'mock_api',client:api}:{source:'local_draft'})
  if(!api) void repository.load()
  const listeners=new Set<()=>void>()
  let active:AbortController|null=null
  let state:FeeDataState={...repository.getState(),loading:false}
  function publish(loading:boolean){
    state={...repository.getState(),loading}
    listeners.forEach(listener=>listener())
  }
  return {
    canRefresh:!!api,
    getSnapshot:()=>state,
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
    cancel(){
      if(!active)return
      active.abort()
      active=null
      publish(false)
    },
    async refresh(){
      if(!api||active)return
      const request=new AbortController()
      active=request
      publish(true)
      try{await repository.load(request.signal)}
      finally{
        if(active===request){
          active=null
          publish(false)
        }
      }
    },
  }
}
