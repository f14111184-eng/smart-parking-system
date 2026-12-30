import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { serveMockFees } from './mock-fees.mjs'

const fixture = JSON.parse(readFileSync(new URL('../src/parking_sample.json',import.meta.url),'utf8'))
const allowed = new Set(['http://127.0.0.1:5173','http://localhost:5173'])
export const scenarios = ['normal','changed','full','empty','404','500','503','delay','text','invalid-json','schema',
  'unknown','added','removed','fee-changed','fee-time-changed','time-fresh','time-aging','time-stale','time-unknown','time-future','time-mixed','time-recovered']

export const refreshScenarios=['success','changed','unchanged','400','429','500','503','delay','delay-unchanged','get-error','get-schema','fresh-time']
export function createMockParkingServer({
  scenario:initialScenario='normal',delayMs=1200,selectScenario=()=>initialScenario,
  refreshScenario='changed',selectRefreshScenario=()=>refreshScenario,onRequest=()=>{},now=Date.now,
  feeScenario='F01',selectFeeScenario=()=>feeScenario,sse,
}={}) {
  if (!scenarios.includes(initialScenario)) throw new Error('Unknown mock scenario')
  if (!refreshScenarios.includes(refreshScenario)) throw new Error('Unknown mock refresh scenario')
  if (!Number.isInteger(delayMs) || delayMs<0 || delayMs>60_000) throw new Error('Invalid delay')
  let stored=structuredClone(fixture)
  const anchor=now()
  // In Mock only, data_collect_time represents simulated vehicle source time.
  function setTimes(data, base, ages){
    data.parking_lots.forEach((lot,i)=>{
      const age=ages[i%ages.length]
      lot.data_collect_time=age===null?null:new Date(base-age*1000).toISOString()
    })
  }
  setTimes(stored,anchor,[0])
  let previousScenario
  let afterRefresh=null
  return createServer((request,response)=>{
    const origin=request.headers.origin
    response.setHeader('Vary','Origin')
    response.setHeader('Cache-Control','no-store')
    response.setHeader('Connection','close')
    response.setHeader('X-Parking-Mock','fixture')
    if(allowed.has(origin)) response.setHeader('Access-Control-Allow-Origin',origin)
    const path=new URL(request.url,'http://localhost').pathname
    onRequest({method:request.method,path,origin})
    function send(status,body,type='application/json'){
      response.writeHead(status,{'Content-Type':type+'; charset=utf-8'})
      response.end(type==='application/json' && typeof body!=='string' ? JSON.stringify(body) : body)
    }
    if(path==='/api/parking/refresh' && request.method==='OPTIONS'){
      if(!allowed.has(origin) || request.headers['access-control-request-method']!=='POST')
        return send(403,{detail:'Mock origin or method denied'})
      response.writeHead(204,{'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'X-Parking-Mock-Refresh'})
      return response.end()
    }
    if(path==='/api/parking/refresh' && request.method==='POST'){
      if((origin && !allowed.has(origin)) || request.headers['x-parking-mock-refresh']!=='1')
        return send(403,{detail:'Mock refresh requires explicit opt-in'})
      const refresh=selectRefreshScenario()
      if(!refreshScenarios.includes(refresh)) return send(400,{detail:'Unknown mock refresh scenario'})
      if(['400','429','500','503'].includes(refresh)) return send(Number(refresh),{detail:'Simulated refresh failure'})
      if(['changed','delay'].includes(refresh)){
        stored=structuredClone(stored)
        stored.parking_lots[0].available_spaces=0
      }
      if(refresh==='fresh-time') setTimes(stored,now(),[0])
      afterRefresh=refresh==='get-error'?'503':refresh==='get-schema'?'schema':null
      // Apply first to demonstrate why a delayed acknowledgement can be ambiguous.
      const acknowledge=()=>send(200,{mode:'mock_api',status:'accepted'})
      if(refresh==='delay'||refresh==='delay-unchanged'){
        const timer=setTimeout(acknowledge,delayMs)
        response.once('close',()=>clearTimeout(timer))
        return
      }
      return acknowledge()
    }
    if(request.method!=='GET') return send(405,{detail:'Unsupported mock method'})
    if(path==='/api/parking/events' && sse){
      if(origin && !allowed.has(origin)) return send(403,{detail:'Mock SSE origin denied'})
      return sse.serve(request,response)
    }
    if(path==='/api/fees') return serveMockFees(selectFeeScenario(),response,send,delayMs)
    const scenario=selectScenario()
    if(path==='/') return send(200,{mode:'mock_api',scenario})
    if(path!=='/api/parking') return send(404,{detail:'Unknown mock route'})
    if(afterRefresh==='503') return send(503,{detail:'Simulated GET failure after refresh'})
    if(['404','500','503'].includes(scenario)) return send(Number(scenario),{detail:'Simulated HTTP failure'})
    if(scenario==='text') return send(200,'Mock non-JSON','text/plain')
    if(scenario==='invalid-json') return send(200,'{"broken":')
    if(scenario==='time-recovered' && previousScenario!==scenario) setTimes(stored,now(),[0])
    previousScenario=scenario
    const data=structuredClone(stored)
    const ages={
      'time-fresh':[30], 'time-aging':[450], 'time-stale':[601],
      'time-unknown':[null], 'time-future':[-60], 'time-mixed':[0,450,601,null,-60,120],
    }[scenario]
    if(ages) setTimes(data,anchor,ages)
    if(scenario==='changed') data.parking_lots[0].available_spaces=1
    if(scenario==='full') data.parking_lots[0].available_spaces=0
    if(scenario==='unknown') data.parking_lots[0].available_spaces=null
    if(scenario==='added'){
      data.parking_lots.push({...data.parking_lots[0],parking_uid:'mock_added',tdx_carpark_id:'mock_added',
        parking_name:'模擬新增停車場',longitude:120.2205})
      data.parking_count++
    }
    if(scenario==='removed'){
      data.parking_lots.shift()
      data.parking_count--
    }
    if(scenario==='fee-changed') data.parking_lots[0].charge_fee_raw='小型車每小時35元'
    if(scenario==='fee-time-changed') data.parking_lots[0].charge_time='08:00–20:00'
    if(scenario==='empty'){data.parking_lots=[];data.parking_count=0}
    if(scenario==='schema'||afterRefresh==='schema') data.schema_version='mock-invalid'
    if(scenario==='delay'){
      const timer=setTimeout(()=>send(200,data),delayMs)
      response.once('close',()=>clearTimeout(timer))
      return
    }
    send(200,data)
  })
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const port=Number(process.argv[2] ?? 8001)
  if(!Number.isInteger(port)||port<1||port>65535) throw new Error('Invalid port')
  const scenario=process.argv[3] ?? 'normal'
  const server=createMockParkingServer({scenario,delayMs:Number(process.argv[4]??1200),
    refreshScenario:process.argv[5]??'changed',feeScenario:process.argv[6]??'F01'})
  server.listen(port,'127.0.0.1',()=>console.log(`Mock API http://127.0.0.1:${port} (${scenario})`))
}
