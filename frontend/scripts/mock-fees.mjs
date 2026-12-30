import { readFileSync } from 'node:fs'

const draft=JSON.parse(readFileSync(new URL('../FeeData.draft.json',import.meta.url),'utf8'))
const parking=JSON.parse(readFileSync(new URL('../src/parking_sample.json',import.meta.url),'utf8'))
const generated_at='2026-12-25T05:00:00+08:00'

// Isolated, explicitly hypothetical plans for an integration test at 2026-12-25.
function syntheticFees(){
  return parking.parking_lots.map((lot,i)=>({
    schema_version:'fee-0.1-draft',parking_uid:lot.parking_uid,vehicle_type:'small_car',plan:'temporary',
    charge_fee_raw:lot.charge_fee_raw,charge_time_raw:lot.charge_time,fee_status:'confirmed',
    revision:'mock-test-'+(i+1),effective_from:'2026-12-01T00:00:00+08:00',
    effective_until:'2027-01-01T00:00:00+08:00',fee_updated_at:null,
    source:{name:'SOA',via:'ParkingData',field:'charge_fee_raw'},
    evidence:['合成測試規則：單次進場適用固定價格，原文字串僅供關聯測試'],
    unresolved:[],warnings:['合成資料，僅供測試'],corrections:[],
    fee_rules:{mode:'per_entry',currency:'TWD',timezone:'Asia/Taipei',first:null,subsequent:null,
      entry_amount_twd:20+i,monthly_amount_twd:null,charge_periods:null,day_types:null,
      daily_cap_twd:null,cap_status:'none',midnight_policy:null},
  }))
}

export function serveMockFees(scenario,response,send,delayMs) {
  response.setHeader('X-FeeData-Mock',scenario)
  if(scenario==='F15')return response.destroy()
  if(scenario==='F09'||scenario==='F10')return send(scenario==='F09'?404:500,{detail:'Mock FeeData failure'})
  if(scenario==='F08')return send(200,'{"fees":')
  const draftCopy=structuredClone(draft)
  const snapshot={schema_version:'fee-snapshot-0.1-draft',generated_at,fees:draftCopy}
  switch(scenario){
    case 'F01':break
    case 'F17':snapshot.generated_at='2026-12-26T05:00:00+08:00';break
    case 'F02':snapshot.fees=[];break
    case 'F03':snapshot.fees=syntheticFees();break
    case 'F04':snapshot.fees=syntheticFees().slice(1);break
    case 'F05':snapshot.fees.push({...draftCopy[0],revision:'mock-conflict'});break
    case 'F06':delete draftCopy[0].plan;break
    case 'F07':snapshot.schema_version='fee-snapshot-99';break
    case 'F13':
      snapshot.fees=syntheticFees()
      snapshot.fees[0].charge_fee_raw='合成變更費率原文'
      break
    case 'F14':
      snapshot.fees=syntheticFees().map(f=>({...f,effective_until:'2026-12-20T00:00:00+08:00'}))
      break
    case 'F16': {
      snapshot.fees=syntheticFees()
      const first=snapshot.fees[0]
      first.charge_fee_raw='小型車每小時35元'
      first.evidence=['合成測試規則：每小時 35 元，原文字串僅供關聯測試']
      first.fee_rules={...first.fee_rules,mode:'hourly',entry_amount_twd:null,
        first:{unit_minutes:60,amount_twd:35,rounding:null},
        subsequent:{unit_minutes:60,amount_twd:35,rounding:null}}
      break
    }
    case 'F11':
    case 'F12':{
      const timer=setTimeout(()=>send(200,snapshot),delayMs)
      response.once('close',()=>clearTimeout(timer))
      return
    }
    default:return send(400,{detail:'Unknown FeeData scenario'})
  }
  send(200,snapshot)
}
