import { expect,test,vi } from 'vitest'
import { normalizeBaseUrl } from '../src/api/config'
import { createParkingApiClient } from '../src/api/client'

const baseUrl='http://127.0.0.1:8001///'
const json = (body:string) => new Response(body,{headers:{'Content-Type':'Application/JSON; charset=utf-8'}})
const client=(fetchImpl:typeof fetch,timeoutMs=100)=>createParkingApiClient({baseUrl,fetchImpl,timeoutMs})
test('API-01 validates JSON and captures request timing',async()=>{
  const fetchImpl=vi.fn(async()=>json('{"parking_count":6}'))
  const times=[new Date(0),new Date(123)]
  const r=await createParkingApiClient({baseUrl,fetchImpl,now:()=>times.shift()!}).getParking()
  expect(fetchImpl).toHaveBeenCalledWith('http://127.0.0.1:8001/api/parking',
    expect.objectContaining({method:'GET',credentials:'omit',signal:expect.any(AbortSignal)}))
  expect(r).toEqual({ok:true,body:{parking_count:6},timing:{started_at:'1970-01-01T00:00:00.000Z',completed_at:'1970-01-01T00:00:00.123Z'}})
})
test('API-02 rejected fetch is a generic network error',async()=>{
  await expect(client(async()=>{throw new TypeError('Failed to fetch')}).getParking()).resolves.toMatchObject({error:{code:'network'}})
})
test('API-03 timeout covers fetch and body, even if injected fetch ignores abort',async()=>{
  const stalled=()=>new Promise<Response>(()=>{})
  await expect(client(stalled,5).getParking()).resolves.toMatchObject({error:{code:'timeout'}})
  const body=new Response(new ReadableStream({start(){}}),{headers:{'Content-Type':'application/json'}})
  await expect(client(async()=>body,5).getParking()).resolves.toMatchObject({error:{code:'timeout'}})
})
test.each([[404,'http_4xx'],[500,'http_5xx'],[503,'http_5xx']])('API-04/05 HTTP %i',(status,code)=>
  expect(client(async()=>new Response('',{status})).getParking()).resolves.toMatchObject({error:{code,http_status:status}}))
test.each([[()=>json('{'),'invalid_json'],[()=>new Response('HTML'),'non_json']] as const)('API-06 rejects malformed payload %#', (make,code)=>
  expect(client(async()=>make()).getParking()).resolves.toMatchObject({error:{code}}))
test('API-13 preaborted request skips fetch; cancellation propagates and cleanup runs',async()=>{
  const external=new AbortController()
  const remove=vi.spyOn(external.signal,'removeEventListener')
  let inner:AbortSignal|undefined
  const get=vi.fn(async(_url:RequestInfo|URL,init?:RequestInit)=>{
    inner=init?.signal ?? undefined
    return new Promise<Response>(()=>{})
  })
  const api=client(get)
  const pending=api.getParking(external.signal)
  await Promise.resolve()
  external.abort()
  await expect(pending).resolves.toMatchObject({error:{code:'cancelled'}})
  expect(inner?.aborted).toBe(true)
  expect(remove).toHaveBeenCalledTimes(1)
  await expect(api.getParking(external.signal)).resolves.toMatchObject({error:{code:'cancelled'}})
  expect(get).toHaveBeenCalledTimes(1)
})
test('timeout is cleared after success',async()=>{
  vi.useFakeTimers()
  try {
    const api=client(async()=>json('{}'))
    await api.getParking()
    expect(vi.getTimerCount()).toBe(0)
  } finally {vi.useRealTimers()}
})
test.each([undefined,'','ftp://a','//localhost','https://a?','http://a#','http://a:x','http://a\\b','https://u:p@a'])('rejects Base URL %s',value=>{
  expect(()=>normalizeBaseUrl(value)).toThrow()
})
test('normalizes protocol, prefix and trailing slashes',()=>{
  expect(normalizeBaseUrl(' HTTPS://Example.COM/fastapi/// ')).toBe('https://example.com/fastapi')
})
