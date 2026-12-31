import { createParkingApiClient } from '../api/client'
import { parseParking } from '../adapters/parkingAdapter'
import { normalizeBaseUrl } from '../api/config'
import { createParkingApiRepository, type Source, type RepositoryState } from './parkingApiRepository'
import type { ApiFailure, RequestTiming } from '../api/types'

export type DataConfig = {requested_source:Source; baseUrl?:string; configurationError?:string; remoteProxy?:boolean; remoteRefresh?:boolean}
export type DataState = Omit<RepositoryState,'request_status'> & {
  requested_source:Source
  actual_source:Source|null
  request_status:RepositoryState['request_status']|'loading'
  configurationError?:string
  manualUpdate?:{
    phase:'posting'|'fetching'|'success'|'post_error'|'unknown'|'get_error'
    error?:ApiFailure
    postTiming?:RequestTiming
  }
}

export function resolveDataConfig(search:string, options:{allowMock:boolean;allowRemote:boolean;defaultRemote?:boolean;baseUrl?:string; remoteOrigin?:string; remoteRefresh?:boolean}):DataConfig {
  const params=new URLSearchParams(search)
  const source=params.get('source') ?? (options.defaultRemote && params.get('snapshot')!=='legacy'?'remote':null)
  if(source==='mock' || source==='remote'){
    const requested_source=source==='mock'?'mock_api':'remote_api'
    try {
      if(source==='mock'?!options.allowMock:!options.allowRemote) throw new Error(
        source==='remote'?'正式 API 的同源代理尚未設定':'此資料來源尚未啟用')
      if(source==='remote' && options.remoteOrigin){
        const baseUrl=normalizeBaseUrl(options.remoteOrigin)+'/backend'
        return {requested_source,baseUrl,remoteProxy:true,remoteRefresh:options.remoteRefresh===true}
      }
      const baseUrl=normalizeBaseUrl(options.baseUrl ?? (source==='mock'?'http://127.0.0.1:8001':undefined))
      if(source==='mock' && !['localhost','127.0.0.1','[::1]'].includes(new URL(baseUrl).hostname))
        throw new Error('模擬 API 僅接受本機位址')
      return {requested_source,baseUrl}
    } catch(error) {
      return {requested_source,configurationError:error instanceof Error?error.message:'API 設定無效'}
    }
  }
  return {requested_source:source==='legacy' || (source!=='sample' && params.get('snapshot')==='legacy')
    ? 'local_legacy':'local_sample'}
}

export function createParkingDataController(config:DataConfig,fetchImpl?:typeof fetch,refreshTimeoutMs?:number){
  const {requested_source,baseUrl,configurationError}=config
  const client=baseUrl && !configurationError && (requested_source==='mock_api'||requested_source==='remote_api')
    ? createParkingApiClient({baseUrl,fetchImpl,mockRefresh:requested_source==='mock_api',remoteRefresh:config.remoteProxy&&config.remoteRefresh,refreshTimeoutMs}) : null
  const repository=createParkingApiRepository(client && (requested_source==='mock_api'||requested_source==='remote_api')
    ? {source:requested_source,client}
    : {source:requested_source==='local_legacy'?'local_legacy':'local_sample'})
  const listeners=new Set<()=>void>()
  let active:AbortController|null=null
  if(!baseUrl) void repository.load()
  const view=(value:RepositoryState):DataState=>({...value,requested_source,actual_source:value.source,
    fallback_reason:configurationError && requested_source==='remote_api' && value.historical
      ? 'history_after_failure' : value.fallback_reason,
    request_status:configurationError?'error':value.request_status,configurationError})
  let state=view(repository.getState())
  function publish(next:DataState){
    state=next
    listeners.forEach(listener=>listener())
  }
  const post=client?.refreshParking
  return {
    canManuallyUpdate:!!post,
    getSnapshot:()=>state,
    subscribe(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener)}},
    cancel(){
      active?.abort()
      active=null
      if(state.request_status==='loading') publish(view(repository.getState()))
    },
    async refresh(preserveManualUpdate=false){
      if(!baseUrl || active || configurationError) return
      const request=new AbortController()
      active=request
      const manualUpdate=preserveManualUpdate?state.manualUpdate:undefined
      publish({...state,request_status:'loading',manualUpdate})
      try {
        const result=await repository.load(request.signal)
        if(active===request && result.outcome==='accepted') publish({...view(result.state),manualUpdate})
      } finally {
        if(active===request){
          active=null
          if(state.request_status==='loading') publish(view(repository.getState()))
        }
      }
    },
    async manualUpdate(beforeGet?:()=>void){
      if(!post || active || configurationError) return
      const request=new AbortController()
      active=request
      publish({...state,request_status:'loading',manualUpdate:{phase:'posting'}})
      try {
        const result=await post(request.signal)
        if(active!==request) return
        if(!result.ok){
          const phase = ['http_4xx','http_5xx','http_status'].includes(result.error.code) ? 'post_error' : 'unknown'
          publish({...view(repository.getState()),manualUpdate:{phase,error:result.error,postTiming:result.timing}})
          return
        }
        const ack=result.body
        const remoteSnapshot = ack && typeof ack === 'object' && 'refresh_status' in ack
          ? ack.refresh_status === 'success' && 'data' in ack ? ack.data : null
          : ack
        const accepted=requested_source==='remote_api' ? parseParking(remoteSnapshot).success :
          !!ack&&typeof ack==='object'&&'mode' in ack&&ack.mode==='mock_api'&&'status' in ack&&ack.status==='accepted'
        if(!accepted){
          publish({...view(repository.getState()),manualUpdate:{phase:'unknown',postTiming:result.timing}})
          return
        }
        publish({...state,manualUpdate:{phase:'fetching',postTiming:result.timing}})
        beforeGet?.()
        const fetched=await repository.load(request.signal)
        if(active===request && fetched.outcome==='accepted'){
          publish({...view(fetched.state),manualUpdate:{
            phase:fetched.state.request_status==='success'?'success':'get_error',
            postTiming:result.timing,
          }})
        }
      } finally {
        if(active===request){
          active=null
          if(state.request_status==='loading') publish(view(repository.getState()))
        }
      }
    },
  }
}
