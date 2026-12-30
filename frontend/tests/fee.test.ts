import { test, expect } from 'vitest'
import { loadParking } from '../src/services/parkingRepository'
import { parseDraft, parseFee } from '../src/fee/parser'
import { draftSchema, feeSchema } from '../src/fee/schema'
import { applyOverride } from '../src/fee/overrides'
import type { FeeRuleOverride } from '../src/fee/types'
import draft from '../FeeData.draft.json'

function lots(mode:'sample'|'legacy') {
  const result=loadParking(mode)
  if (!result.success) throw result.error
  return result.data.parking_lots
}
const sample=lots('sample')
const rows=parseDraft(sample)
const parse=(charge_fee_raw:string|null) => parseFee({...sample[0], charge_fee_raw})
const base=rows[0]
const correction:FeeRuleOverride={
  parking_uid:base.parking_uid, vehicle_type:'small_car', plan:'temporary',
  charge_fee_raw:base.charge_fee_raw, charge_time_raw:base.charge_time_raw,
  source:'測試用校訂依據',verified_at:'2026-12-26T10:00:00+08:00', revision:'test-1',
  change:{field:'subsequent.rounding',value:'ceil'},
}

test.each([
  ['社 E2',0,['hourly','monthly','per_entry','monthly']],
  ['社 E1',1,['hourly']],
  ['開南街',2,['tiered','monthly']],
  ['大道停6',3,['hourly']],
  ['東光路',4,['tiered','monthly']],
  ['青年路',5,['hourly','per_entry']],
] as const)('%s 完整原文與方案',(_,i,modes)=>{
  const lot=sample[i]
  const fees=parseFee(lot)
  expect(fees.map(f=>f.fee_rules.mode)).toEqual(modes)
  for(const f of fees) {
    expect(f).toMatchObject({parking_uid:lot.parking_uid, charge_fee_raw:lot.charge_fee_raw,
      charge_time_raw:lot.charge_time,fee_updated_at:null,fee_status:'partial',corrections:[]})
    expect(f.evidence.length).toBeGreaterThan(0)
    expect(f.fee_rules.first?.amount_twd ?? f.fee_rules.entry_amount_twd ??
      f.fee_rules.monthly_amount_twd).toBe(f.plan==='monthly' ? f.vehicle_type==='motorcycle'?600:3000 : 20)
  }
})
test('汽機車及臨停月租分離',()=>{
  expect(rows.slice(0,4).map(r=>[r.vehicle_type,r.plan])).toEqual([
    ['small_car','temporary'],['small_car','monthly'],['motorcycle','temporary'],['motorcycle','monthly'],
  ])
})
test('首小時最低費用不外推續段',()=>{
  expect(base.fee_rules.first).toEqual({unit_minutes:60,amount_twd:20,rounding:'ceil'})
  expect(base.fee_rules.subsequent?.rounding).toBeNull()
})
test.each([2,4])('第 %i 場首段及半小時續段',i=>{
  const r=parseFee(sample[i])[0].fee_rules
  expect(r.first).toEqual({unit_minutes:60,amount_twd:20,rounding:'ceil'})
  expect(r.subsequent).toEqual({unit_minutes:30,amount_twd:10,rounding:'ceil'})
})
test('折算金額有依據警告',()=>expect(parseFee(sample[4])[0].warnings.join()).toContain('折算'))
test('按次及午夜另計僅 E2 機車',()=>{
  expect(rows[2].fee_rules).toMatchObject({entry_amount_twd:20,midnight_policy:'recharge_each_calendar_day'})
  expect(rows.filter(f=>f.fee_rules.midnight_policy==='recharge_each_calendar_day')).toHaveLength(1)
})
test('全形數字千分位與換行',()=>{
  const text=' 汽車： 每 小時 ３５ 元；\n月租：１，２００元 '
  const fees=parse(text)
  expect(fees[0].fee_rules.first?.amount_twd).toBe(35)
  expect(fees[1].fee_rules.monthly_amount_twd).toBe(1200)
  expect(fees[1].charge_fee_raw).toBe(text)
})
test('全形斜線和空白',()=>expect(parse('汽車 ４０ 元 ／ 小時')[0].fee_rules.first?.amount_twd).toBe(40))
test.each([null,'',' \n','現場公告','每小時元','前十分鐘免費','-20元/時'])('未知不能當免費 %s',s=>{
  expect(parse(s)[0]).toMatchObject({fee_status:'unknown',fee_rules:{mode:'unknown',first:null}})
})
test('明確免費',()=>expect(parse('小型車：免費')[0].fee_rules.mode).toBe('free'))
test('未標車種不繼承車位類別',()=>expect(parse('每小時25元')[0].vehicle_type).toBe('unknown'))
test('未標進位與收費時間',()=>{
  const r=parseFee({...sample[1],charge_time:' ２４小時\n'})[0]
  expect(r.charge_time_raw).toBe(' ２４小時\n')
  expect(r.fee_rules).toMatchObject({first:{rounding:null},subsequent:{rounding:null},charge_periods:null})
})
test('相同文字更換 UID',()=>{
  expect(parseFee({...sample[0],parking_uid:'other'})).toEqual(rows.slice(0,4).map(r=>({...r,parking_uid:'other'})))
})
test('新舊快照一致且草案通過驗證',()=>{
  expect(rows).toEqual(parseDraft(lots('legacy')))
  expect(rows).toHaveLength(12)
  expect(draftSchema.parse(draft)).toEqual(rows)
})
test('重複方案遭拒',()=>expect(draftSchema.safeParse([base,base]).success).toBe(false))
test.each([{parking_uid:''},{vehicle_type:'truck'},{fee_updated_at:'bad'},{plan:'monthly'},
  {schema_version:'1.0'},{fee_rules:{...base.fee_rules,first:{unit_minutes:0,amount_twd:-1,rounding:null}}},
  {fee_rules:{...base.fee_rules,cap_status:'limited'}}])('拒絕非法欄位 %j',patch=>{
  expect(feeSchema.safeParse({...base,...patch}).success).toBe(false)
})
test('同方案矛盾價格',()=>expect(parse('汽車每小時30元，每小時50元')[0].fee_status).toBe('conflict'))
test('重複車種矛盾價格',()=>expect(parse('機車每次20元；機車每次40元')[0].fee_status).toBe('conflict'))
test.each([{source:' '},{verified_at:'bad'},{revision:''},{parking_uid:'other'},{plan:'monthly'},
  {vehicle_type:'motorcycle'},{change:{field:'daily_cap_twd',value:0}}])('拒絕錯誤校訂 %j',patch=>{
  expect(()=>applyOverride(base,{...correction,...patch})).toThrow()
})
test('校訂可追溯且不改原物件',()=>{
  const result=applyOverride(base,correction)
  expect(result.status).toBe('applied')
  expect(result.row.fee_rules.subsequent?.rounding).toBe('ceil')
  expect(result.row.corrections).toEqual([correction])
  expect(base.fee_rules.subsequent?.rounding).toBeNull()
  expect(result.row.fee_status).toBe('partial')
})
test.each(['charge_time_raw','charge_fee_raw'])('原文變更使校訂失效 %s',field=>{
  expect(applyOverride(base,{...correction,[field]:'曾經的原文'}).status).toBe('stale')
})
test('原文與校訂衝突不覆蓋',()=>{
  const result=applyOverride(base,{...correction,change:{field:'first.rounding',value:'exact'}})
  expect(result.row.fee_status).toBe('conflict')
  expect(result.row.fee_rules.first?.rounding).toBe('ceil')
})
test('上限未知、無上限、不適用、已限制',()=>{
  const cap=(value:unknown)=>applyOverride(base,{...correction,change:{field:'daily_cap_twd',value}}).row.fee_rules
  expect(base.fee_rules.cap_status).toBe('unknown')
  expect(rows[1].fee_rules.cap_status).toBe('not_applicable')
  expect(cap('none').cap_status).toBe('none')
  expect(cap(100)).toMatchObject({cap_status:'limited',daily_cap_twd:100})
})
test.each(['。','；','，',';'])('分隔符 %s 不可遮蔽衝突價格',sep=>{
  expect(parse('汽車每小時15元'+sep+'45元/時')[0].fee_status).toBe('conflict')
})
test('小數不可截取尾數當單價',()=>expect(parse('12.5元/時')[0].fee_rules.mode).toBe('unknown'))
test('非樣本首段及續段金額',()=>{
  const r=parse('汽車臨停：60元/時，第1小時(內)收費60元，爾後每增加半小時(內)加收25元。')[0]
  expect(r.fee_rules).toMatchObject({mode:'tiered',first:{amount_twd:60},subsequent:{amount_twd:25}})
})
test('不覆寫已有校訂',()=>{
  const changed=applyOverride(base,correction).row
  expect(applyOverride(changed,{...correction,revision:'test-2',change:{field:'subsequent.rounding',value:'exact'}}).status).toBe('conflict')
})
