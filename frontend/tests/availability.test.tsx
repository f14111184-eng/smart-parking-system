import { expect, test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import sample from '../src/parking_sample.json'
import legacy from '../src/parking_live.json'
import { snapshotSchema } from '../src/adapters/parkingAdapter'
import { loadParking } from '../src/services/parkingRepository'
import { mapModel } from '../src/services/mapModel'
import { ParkingList, LotDetails } from '../src/components/ParkingList'

const current = snapshotSchema.parse(sample)
const previous = snapshotSchema.parse(legacy)
function lot(fields: Record<string, unknown>) {
  return snapshotSchema.parse({...sample, parking_count: 1,
    parking_lots: [{...sample.parking_lots[0], ...fields}]}).parking_lots[0]
}
function details(fields: Record<string, unknown>) {
  return renderToStaticMarkup(<LotDetails lot={lot(fields)}/>)
}
test('新版完整快照為預設', () => {
  expect(loadParking()).toMatchObject({success:true, data:sample})
  expect(current.parking_lots).toHaveLength(6)
})
test('舊版完整快照可切換', () => {
  expect(loadParking('legacy')).toMatchObject({success:true, data:legacy})
})
test('混合快照逐筆分類', () => {
  const mixed = snapshotSchema.parse({...sample, parking_lots:[legacy.parking_lots[0], ...sample.parking_lots.slice(1)]})
  expect(mixed.parking_lots.map(l => l.availability.kind)).toEqual(['total','car','car','car','car','car'])
})
test('新版六筆確認車種', () => expect(current.parking_lots.every(l => l.vehicleTypeConfirmed)).toBe(true))
test('舊版六筆未確認車種', () => expect(previous.parking_lots.some(l => l.vehicleTypeConfirmed)).toBe(false))
test('未知類型保留基本資訊', () => {
  const item = lot({availability_type:'TDX_SpaceType_2_AvailableSpaces'})
  expect(item).toMatchObject({vehicleTypeConfirmed:false, availability:{kind:'unknown',remaining:null}})
  const html = renderToStaticMarkup(<LotDetails lot={item}/>)
  expect(html).toContain('車位類型未知')
  expect(html).toContain(item.address)
  expect(html).toContain(item.charge_fee_raw)
  expect(html).not.toContain('<strong>123</strong>')
  expect(item.latitude).toBe(sample.parking_lots[0].latitude)
})
test.each([undefined,'  ',null])('拒絕缺失或空類型 %s', value => {
  expect(() => lot({availability_type:value})).toThrow()
})
test.each([null,-1])('汽車剩餘未知 %s', value => {
  expect(lot({available_spaces:value}).availability.remaining).toBeNull()
  expect(details({available_spaces:value})).toContain('汽車剩餘車位<strong>未知')
})
test('汽車剩餘零值', () => expect(details({available_spaces:0})).toContain('汽車剩餘車位<strong>0'))
test.each([{available_spaces:-2},{regular_car_spaces:-1},{total_car_spaces:-1},{total_car_spaces:undefined}])('拒絕非法數值或缺欄 %j', fields => {
  expect(() => lot(fields)).toThrow()
})
test.each([0,null])('容量不可用 %s', total => {
  const html = details({total_car_spaces:total,regular_car_spaces:null,available_spaces:0})
  expect(html).toContain('無法計算空位率')
  expect(html).not.toMatch(/NaN|Infinity|%/)
})
test('汽車剩餘超量', () => {
  expect(details({available_spaces:160})).toContain('車位資料異常')
  expect(lot({available_spaces:160}).availability.remaining).toBeNull()
})
test('容量關係異常', () => {
  expect(details({regular_car_spaces:160})).toContain('容量關係異常')
  expect(lot({regular_car_spaces:160}).availability.remaining).toBeNull()
})
test('舊總數不套用汽車上限', () => {
  expect(lot({...legacy.parking_lots[0],available_spaces:200}).availability.remaining).toBe(200)
})
test('未知狀態隱藏數值', () => {
  expect(details({data_status:'other'})).toContain('狀態未確認')
  expect(lot({data_status:'other'}).availability.remaining).toBeNull()
})
test('新版快照警告', () => expect(renderToStaticMarkup(<ParkingList data={current}/>)).toContain('非即時資料'))
test('新版共用詳情標籤', () => {
  expect(details({})).toContain('汽車剩餘車位<strong>123')
  expect(details({})).not.toMatch(/車種未確認|總剩餘車位|%/)
})
test('新舊地圖識別與座標一致', () => {
  const points = (data: typeof current) => mapModel(data).lots.map(l => [l.parking_uid,l.latitude,l.longitude])
  expect(points(current)).toEqual(points(previous))
  expect(current.parking_lots[5].tdx_carpark_id).toBe('00000006')
})
test('新版樣本空位率僅離線核算', () => {
  expect(current.parking_lots.map(({availability:a}) =>
    a.kind === 'car' && a.capacity && a.remaining !== null ? Math.round(10000*a.remaining/a.capacity) : null
  )).toEqual([7736,5439,4127,5345,3166,3194])
})
