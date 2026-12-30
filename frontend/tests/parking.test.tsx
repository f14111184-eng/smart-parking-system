import { test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import raw from '../src/parking_live.json'
import { parseParking, snapshotSchema } from '../src/adapters/parkingAdapter'
import { loadParking } from '../src/services/parkingRepository'
import { ParkingCard, ParkingList } from '../src/components/ParkingList'

function change(fields: Record<string, unknown>) {
  const copy = structuredClone(raw)
  Object.assign(copy.parking_lots[0], fields)
  return copy
}

test('離線樣本與來源、時間、原文', () => {
  const result = loadParking('legacy')
  if (!result.success) throw result.error
  expect(result.data.parking_lots).toHaveLength(6)
  result.data.parking_lots.forEach((lot,i) => expect(lot).toMatchObject(raw.parking_lots[i]))
  const html = renderToStaticMarkup(<ParkingList data={result.data} />)
  expect(html.match(/<article>/g)).toHaveLength(1)
  expect(html.match(/<button[^>]*>不參與排名｜/g)).toHaveLength(6)
  expect(html).toContain('非即時資料')
  expect(html).toContain('離線測試')
})
test('TDX 前導零', () => {
  expect(snapshotSchema.parse(raw).parking_lots[5].tdx_carpark_id).toBe('00000006')
})
test.each([
  ['重複 UID', change({parking_uid: raw.parking_lots[1].parking_uid})],
  ['緯度', change({latitude: 91})],
  ['經度', change({longitude: -181})],
  ['無效座標', change({coordinate_valid: false})],
  ['缺少必要欄位', change({address: undefined})],
  ['空值', change({parking_name: null})],
  ['錯誤型別', change({available_spaces: '0'})],
  ['負數', change({available_spaces: -2})],
  ['日期格式', change({data_collect_time: 'invalid'})],
  ['版本', {...raw,schema_version:'2.0'}],
  ['筆數', {...raw,parking_count:5}],
  ['根物件', null],
])('拒絕%s', (_, invalid) => expect(parseParking(invalid).success).toBe(false))

test.each([null,-1,0])('車位 %s 與車種提示', value => {
  const lot = snapshotSchema.parse(change({available_spaces:value, charge_fee_raw:null})).parking_lots[0]
  const html = renderToStaticMarkup(<ParkingCard lot={lot} />)
  expect(html).toContain(value === 0 ? '<strong>0</strong>' : '<strong>未知</strong>')
  expect(html).toContain('車種未確認')
  expect(html).toContain('TDX 總剩餘車位')
  expect(html).toContain('費率未知')
})
