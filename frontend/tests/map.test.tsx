import { test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import raw from '../src/parking_live.json'
import { snapshotSchema } from '../src/adapters/parkingAdapter'
import { mapModel } from '../src/services/mapModel'
import { ParkingList, ParkingCard } from '../src/components/ParkingList'

const data = snapshotSchema.parse(raw)
test('標記、中心與半徑取自快照', () => {
  const { lots, center, radius } = mapModel(data)
  expect(lots).toHaveLength(6)
  expect(center).toEqual([raw.area.center_latitude,raw.area.center_longitude])
  expect(radius).toBe(raw.area.search_radius_m)
  expect(lots.map(l => l.parking_uid)).toEqual(raw.parking_lots.map(l => l.parking_uid))
})
test('無效座標排除', () => {
  const lot = data.parking_lots[0]
  expect(mapModel({...data,parking_lots:[{...lot,latitude:NaN},{...lot,longitude:190}]}).lots).toHaveLength(0)
})
test('空快照', () => {
  const empty = snapshotSchema.parse({...raw,parking_lots:[],parking_count:0})
  expect(mapModel(empty).lots).toEqual([])
  expect(renderToStaticMarkup(<ParkingList data={empty}/>)).toContain('目前沒有停車場資料')
})
test('卡片標示選取', () => {
  expect(renderToStaticMarkup(<ParkingCard lot={data.parking_lots[0]} selected/>)).toContain('aria-pressed="true"')
})
