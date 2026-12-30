import { configuredBaseUrl, defaultTimeoutMs, normalizeBaseUrl } from './config'
import { httpFailure } from './errors'
import type { ApiFailure, ApiResult } from './types'

export type ClientOptions = {
  baseUrl?:string; timeoutMs?:number; fetchImpl?:typeof fetch; now?:()=>Date
  mockRefresh?:boolean; remoteRefresh?:boolean; refreshTimeoutMs?:number
}
export const mockRefreshHeader = 'X-Parking-Mock-Refresh'
export function createJsonApiTransport(options:ClientOptions={}) {
  const base = options.baseUrl===undefined ? configuredBaseUrl() : normalizeBaseUrl(options.baseUrl)
  const timeout = options.timeoutMs ?? defaultTimeoutMs
  const refreshTimeout = options.refreshTimeoutMs ?? 30_000
  if ([timeout,refreshTimeout].some(value=>!Number.isInteger(value)||value<1||value>2_147_483_647))
    throw new RangeError('無效的請求逾時')
  const url=new URL(base)
  const loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  const remoteRefresh=options.remoteRefresh===true && loopback && url.pathname==='/backend'
  const mockRefresh=options.mockRefresh===true && loopback
  const canRefresh=remoteRefresh||mockRefresh
  const fetchImpl=options.fetchImpl ?? globalThis.fetch
  const now=options.now ?? (()=>new Date())

  async function request(path:'/api/parking'|'/api/fees'|'/api/parking/refresh', external?:AbortSignal):Promise<ApiResult> {
    const method=path==='/api/parking/refresh'?'POST':'GET'
    const started_at=now().toISOString()
    const timing=()=>({started_at,completed_at:now().toISOString()})
    const fail=(error:ApiFailure):ApiResult=>({ok:false,error,timing:timing()})
    const controller=new AbortController()
    const cancelled:ApiFailure={code:'cancelled',message:'請求已取消'}
    const timedOut:ApiFailure={code:'timeout',message:'請求逾時'}
    const cancel=()=>controller.abort(cancelled)
    const aborted=new Promise<never>((_,reject)=>{
      controller.signal.addEventListener('abort',()=>reject(new Error('aborted')),{once:true})
    })
    if(external?.aborted) return fail(cancelled)
    external?.addEventListener('abort',cancel,{once:true})
    const timer=setTimeout(()=>controller.abort(timedOut),method==='GET'?timeout:refreshTimeout)
    try {
      const response=await Promise.race([
        Promise.resolve().then(()=>{
          controller.signal.throwIfAborted()
          const headers=new Headers({Accept:'application/json'})
          if(method==='POST') headers.set(remoteRefresh?'X-Parking-Remote-Refresh':mockRefreshHeader,'1')
          return fetchImpl(base+path,{method,headers,
            credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal})
        }),aborted])
      if(!response.ok) return fail(httpFailure(response.status))
      const mime=response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() ?? ''
      if(!/^application\/(?:json|[\w.+-]+\+json)$/.test(mime))
        return fail({code:'non_json',message:'回應 Content-Type 不支援 JSON'})
      const text=await Promise.race([response.text(),aborted])
      try {return {ok:true,body:JSON.parse(text) as unknown,timing:timing()}}
      catch {return fail({code:'invalid_json',message:'無法解析回應 JSON'})}
    } catch {
      if(controller.signal.aborted) return fail(controller.signal.reason===timedOut ? timedOut : cancelled)
      return fail({code:'network',message:'網路或瀏覽器存取失敗，原因可能包含 CORS'})
    } finally {
      clearTimeout(timer)
      external?.removeEventListener('abort',cancel)
      controller.abort()
    }
  }
  return {
    get:(path:'/api/parking'|'/api/fees',signal?:AbortSignal)=>request(path,signal),
    refreshParking:canRefresh ? (signal?:AbortSignal)=>request('/api/parking/refresh',signal) : undefined,
  }
}

export function createParkingApiClient(options:ClientOptions={}) {
  const transport=createJsonApiTransport(options)
  return {getParking:(signal?:AbortSignal)=>transport.get('/api/parking',signal),refreshParking:transport.refreshParking}
}
