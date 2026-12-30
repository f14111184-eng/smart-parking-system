import { test, expect, vi } from 'vitest'
import { distances, formatDistance, haversine } from '../src/services/distance'
import { createTracker, type LocationState } from '../src/services/location'
import { loadParking } from '../src/services/parkingRepository'

const a = {latitude:0, longitude:0}
const b = {latitude:0, longitude:1}
test('同點', () => expect(haversine(a,a)).toBe(0))
test('赤道一度', () => expect(haversine(a,b)).toBeCloseTo(111194.92664456,6))
test('對稱', () => expect(haversine(a,b)).toBe(haversine(b,a)))
test('對跖點', () => expect(haversine(a,{...b,longitude:180})).toBeCloseTo(Math.PI*6371000))
test.each([[91,0],[-91,0],[0,181],[0,-181],[NaN,0],[0,Infinity]])('非法座標 %s %s',(latitude,longitude)=>{
  expect(()=>haversine(a,{latitude,longitude})).toThrow(RangeError)
  expect(()=>haversine({latitude,longitude},b)).toThrow(RangeError)
})
test('公尺',()=>expect(formatDistance(704.7)).toBe('705 m'))
test('公里',()=>expect(formatDistance(1235.3)).toBe('1.24 km'))

function setup() {
  const states: LocationState[] = []
  const tracker = createTracker(s => states.push(s))
  const api = {
    watchPosition:vi.fn((_ok: PositionCallback,_error: PositionErrorCallback)=>0),
    clearWatch:vi.fn(), getCurrentPosition:vi.fn(),
  }
  const start = () => tracker.start(true,api)
  const fix = (latitude=23) => api.watchPosition.mock.calls[0][0]({
    coords:{latitude,longitude:120,accuracy:12},timestamp:123,
  } as GeolocationPosition)
  const error = (code:number) => api.watchPosition.mock.calls[0][1]({code} as GeolocationPositionError)
  return {states,tracker,api,start,fix,error}
}
test('主動定位與連續更新',()=>{
  const t=setup()
  expect(t.api.watchPosition).not.toHaveBeenCalled()
  t.start()
  t.fix()
  t.fix(22)
  expect(t.states.map(s=>s.status)).toEqual(['locating','success','success'])
  expect(t.states.at(-1)?.fix).toEqual({latitude:22,longitude:120,accuracy:12,timestamp:123})
})
test.each([[1,'denied'],[2,'unavailable'],[3,'timeout']] as const)('定位錯誤 %s %s',(code,status)=>{
  const t=setup()
  t.start()
  if (code !== 2) t.fix()
  t.error(code)
  expect(t.states.at(-1)).toEqual({status})
  expect(t.api.clearWatch).toHaveBeenCalledWith(0)
})
test('不支援',()=>{
  const t=setup()
  t.tracker.start(true)
  expect(t.states).toEqual([{status:'unsupported'}])
})
test('非安全環境',()=>{
  const t=setup()
  t.tracker.start(false,t.api)
  expect(t.states).toEqual([{status:'insecure'}])
  expect(t.api.watchPosition).not.toHaveBeenCalled()
})
test('非法定位',()=>{
  const t=setup()
  t.start()
  t.fix(NaN)
  expect(t.states.at(-1)?.status).toBe('unavailable')
})
test('防止重複監聽',()=>{
  const t=setup()
  t.start()
  t.start()
  expect(t.api.watchPosition).toHaveBeenCalledTimes(1)
})
test('停止清除並忽略過期回呼',()=>{
  const t=setup()
  t.start()
  t.tracker.stop()
  t.fix()
  expect(t.states.at(-1)).toEqual({status:'idle'})
  expect(t.api.clearWatch).toHaveBeenCalledWith(0)
})
test('卸載清理可重複呼叫',()=>{
  const t=setup()
  t.start()
  t.tracker.dispose()
  t.tracker.dispose()
  t.fix()
  expect(t.states).toHaveLength(1)
  expect(t.api.clearWatch).toHaveBeenCalledTimes(1)
})
for (const mode of ['sample','legacy'] as const) {
  const result=loadParking(mode)
  if (!result.success) throw result.error
  const data=result.data
  const center={latitude:data.area.center_latitude,longitude:data.area.center_longitude}
  test(mode+' 拒絕後使用原始成大距離',()=>{
    const t=setup()
    t.start()
    t.error(1)
    const d=distances(data,t.states.at(-1)?.fix)
    expect(d.basis).toBe('成大中心')
    expect([...d.meters.values()]).toEqual(data.parking_lots.map(l=>l.distance_to_ncku_m))
  })
  test(mode+' 六筆距離更新、UID 順序與原始資料不變',()=>{
    const original=structuredClone(data)
    const first=distances(data,center)
    const next=distances(data,data.parking_lots[0])
    expect([...next.meters.keys()]).toEqual(data.parking_lots.map(l=>l.parking_uid))
    expect(next.meters.size).toBe(6)
    next.meters.forEach((v,k)=>expect(v).not.toBe(first.meters.get(k)))
    expect(next.meters.get(data.parking_lots[0].parking_uid)).toBe(0)
    expect(data).toEqual(original)
  })
  test(mode+' 依資料中心與半徑判定涵蓋範圍',()=>{
    expect(distances(data,center).outside).toBe(false)
    expect(distances(data,a).outside).toBe(true)
    expect(distances({...data,area:{...data.area,center_latitude:0,center_longitude:0,search_radius_m:120000}},b).outside).toBe(false)
  })
}

test('短暫中斷回到中心，原監聽恢復後重新定位',()=>{
  const t=setup()
  t.start()
  t.fix()
  t.error(2)
  expect(t.states.at(-1)).toEqual({status:'retrying'})
  t.fix(22)
  expect(t.states.at(-1)?.fix?.latitude).toBe(22)
  t.tracker.stop()
  expect(t.api.clearWatch).toHaveBeenCalledTimes(1)
})
