import { test, expect } from 'vitest'
import {renderToStaticMarkup} from 'react-dom/server'
import { initialPlan, preview, stay, type Plan, type Option } from '../src/services/feePreview'
import { loadParking } from '../src/services/parkingRepository'
import { ParkingList } from '../src/components/ParkingList'

function snapshot(mode:'sample'|'legacy'){
  const result=loadParking(mode)
  if(!result.success) throw result.error
  return result.data
}
const data=snapshot('sample')
const lots=data.parking_lots
const p=initialPlan(Date.parse('2026-12-25T15:50:00Z'))
const common:Option[]=['valid_for_stay','uniform_full_period','no_grace','no_cap']
const scenario:Plan={...p,time:'10:00',trial:true,minutes:'61',enabled:[...common,'applies_to','accept_derived_rate']}
test('Taipei default, strict only',()=>{
  expect(p).toMatchObject({time:'23:50',date:'2026-12-25',trial:false,enabled:[]})
  expect(stay(p)).toMatchObject({overnight:true,departure:'2026-12-26 00:50'})
  const html=renderToStaticMarkup(<ParkingList data={data}/>)
  expect(html.match(/SOA · 全天收費/g)).toHaveLength(1)
  expect(html).not.toContain('NT$')
  expect(html).not.toContain('24小時營業')
})
test.each(['','0','-1','1.1','527041','1e3'])('invalid duration %s',minutes=>{
  expect(stay({...p,minutes})).toBeNull()
  expect(preview(lots[0],{...scenario,minutes}).trial).toBeUndefined()
})
test('invalid calendar and clock',()=>{
  expect(stay({...p,date:'2026-02-29'})).toBeNull()
  expect(stay({...p,time:'24:01'})).toBeNull()
})
test('no implicit simulation',()=>{
  for(const lot of lots){
    expect(preview(lot,{...scenario,trial:false}).trial).toBeNull()
    expect(preview(lot,{...scenario,enabled:[]}).trial).toBeNull()
    expect(preview(lot,scenario).strict?.estimated_fee_twd).toBeNull()
  }
})
test('explicit 61 minute rounding, both snapshots',()=>{
  for(const mode of ['sample','legacy'] as const){
    const rows=snapshot(mode).parking_lots
    expect(rows.map(l=>preview(l,scenario).trial?.scenario_fee_twd)).toEqual([null,null,30,null,30,null])
    const rounded:Plan={...scenario,enabled:[...scenario.enabled,'subsequent_rounding']}
    expect(rows.map(l=>preview(l,rounded).trial?.scenario_fee_twd)).toEqual([40,40,30,40,30,40])
  }
})
test.each(common)('without %s no conditional price',key=>{
  expect(preview(lots[2],{...scenario,enabled:scenario.enabled.filter(k=>k!==key)}).trial?.scenario_fee_twd).toBeNull()
})
test('unmarked vehicle and derived rate require separate choices',()=>{
  expect(preview(lots[2],{...scenario,enabled:common}).trial?.scenario_fee_twd).toBeNull()
  expect(preview(lots[4],{...scenario,enabled:[...common,'applies_to']}).trial?.scenario_fee_twd).toBeNull()
})
test('motorcycle overnight, no monthly or unmarked fallback',()=>{
  const m:Plan={...p,minutes:'20',vehicle:'motorcycle',trial:true,enabled:common}
  expect(preview(lots[0],m).trial?.scenario_fee_twd).toBe(40)
  expect(preview(lots[5],m).trial?.scenario_fee_twd).toBeNull()
  expect(preview(lots[1],m).trial?.scenario_fee_twd).toBeNull()
})
test('missing draft and stale text fail closed',()=>{
  expect(preview(lots[0],scenario,[]).error).toBeTruthy()
  expect(preview({...lots[0],charge_time:'08-18'},scenario).error).toBeTruthy()
  expect(preview({...lots[0],charge_fee_raw:'新費率'},scenario).error).toBeTruthy()
})
