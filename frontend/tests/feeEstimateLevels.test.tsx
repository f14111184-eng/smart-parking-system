import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import parking from './fixtures/parking.json'
import fees from './fixtures/fees.json'
import { parseParking } from '../src/adapters/parkingAdapter'
import { parseFeeSnapshot } from '../src/adapters/feeSnapshotAdapter'
import { FeeContext, FeeResult } from '../src/components/FeePanel'
import { preview, choices, type Plan, type Option } from '../src/services/feePreview'

const p=parseParking(parking), f=parseFeeSnapshot(fees)
if(!p.success||!f.ok) throw new Error('合成情境資料驗證失敗')
const lots=p.data.parking_lots, records=f.data.fees
const plan:Plan={date:'2026-12-30',time:'12:00',minutes:'60',vehicle:'small_car',trial:false,enabled:[]}
const render=(plan:Plan)=>{
  const lot=lots[0], uid=lot.parking_uid
  const results=new Map([[uid,preview(lot,plan,records,true)]])
  return renderToStaticMarkup(<FeeContext.Provider value={{plan,results}}><FeeResult uid={uid}/></FeeContext.Provider>)
}

test('六場合成草案無嚴格估價，未同意假設無參考金額',()=>{
  expect(lots).toHaveLength(6)
  for(const lot of lots){
    const result=preview(lot,{...plan,trial:true},records,true)
    expect(result.strict?.estimated_fee_twd).toBeNull()
    expect(result.trial).toBeNull()
  }
  expect(render(plan)).toContain('data-estimate-status="unavailable"')
  const html=render({...plan,trial:true,enabled:['valid_for_stay']})
  expect(html).toContain('無法估價')
  expect(html).not.toContain('NT$')
})

test.each([['60',[20,20,20,20,20,20]],['90',[40,40,30,40,30,40]]] as const)('參考估價 %s 分鐘維持嚴格結果', (minutes,expected)=>{
  const enabled=Object.keys(choices) as Option[]
  const results=lots.map(lot=>preview(lot,{...plan,minutes,trial:true,enabled},records,true))
  expect(results.map(x=>x.trial?.scenario_fee_twd)).toEqual(expected)
  expect(results.map(x=>x.strict)).toEqual(lots.map(lot=>preview(lot,{...plan,minutes},records,true).strict))
  const html=render({...plan,minutes,trial:true,enabled})
  expect(html).toContain('data-estimate-status="reference"')
  expect(html).toContain('實際收費可能高於或低於參考金額')
  expect(html).toContain('假設 · ')
})

test('已確認的嚴格金額有獨立狀態',()=>{
  const uid=lots[0].parking_uid
  const fixture={allDay:true,strict:{fee_status:'estimated' as const,estimated_fee_twd:20,scenario_fee_twd:null,
    warnings:[],assumptions:{},calculation_breakdown:[],missing_conditions:[]},trial:null,validity:undefined,unmarked:false}
  const results=new Map([[uid,fixture]])
  const html=renderToStaticMarkup(<FeeContext.Provider value={{plan,results}}><FeeResult uid={uid}/></FeeContext.Provider>)
  expect(html).toContain('data-estimate-status="strict"')
  expect(html).toContain('嚴格估價')
})
