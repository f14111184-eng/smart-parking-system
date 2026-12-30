import { expect,test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ParkingList } from '../src/components/ParkingList'
import { loadParking } from '../src/services/parkingRepository'
import { assessAvailability } from '../src/services/availability'

function snapshot(source:'sample'|'legacy'){
  const r=loadParking(source)
  if(!r.success) throw r.error
  return r.data
}
const data=snapshot('sample')
test('default ranking and data limits',()=>{
  const before=structuredClone(data)
  const html=renderToStaticMarkup(<ParkingList data={data}/>)
  expect([...html.slice(html.indexOf('class="ranking-picker-options"'),html.indexOf('<section>')).matchAll(/第 (\d) 名 · ([\d.]+) 分/g)].map(m=>m.slice(1))).toEqual([
    ['1','66.20'],['2','55.74'],['3','47.38'],['4','44.95'],['5','44.21'],['6','43.34'],
  ])
  expect(html).toContain('目前缺乏可信費率，費用指標暫停使用。')
  expect(html).toContain('成大中心參考位置')
  const preferences=html.match(/aria-label="推薦偏好">(.+?)<\/div>/)?.[1] ?? ''
  expect([...preferences.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(match=>match[1]))
    .toEqual(['綜合推薦','距離優先','車位優先','費用優先'])
  expect(html).not.toContain('自訂權重')
  expect(data).toEqual(before)
})
test('legacy shows exclusion reasons without ranks',()=>{
  const html=renderToStaticMarkup(<ParkingList data={snapshot('legacy')} source="legacy"/>)
  expect(html.match(/不參與排名｜/g)).toHaveLength(6)
  expect(html).toContain('車位車種未確認')
  expect(html).not.toMatch(/第 \d 名/)
})
test.each([0,null])('shows exclusion %s at the end',(available_spaces)=>{
  const first={...data.parking_lots[0],available_spaces}
  const changed={...data,parking_lots:[{...first,availability:assessAvailability(first)},...data.parking_lots.slice(1)]}
  const html=renderToStaticMarkup(<ParkingList data={changed}/>)
  expect(html).toContain('不參與排名｜'+first.parking_name)
  expect(html.indexOf('不參與排名｜')).toBeGreaterThan(html.indexOf('第 5 名'))
})
test('empty result renders without cards',()=>{
  const html=renderToStaticMarkup(<ParkingList data={{...data,parking_count:0,parking_lots:[]}}/>)
  expect(html).toContain('目前沒有符合汽車推薦條件的場站。')
  expect(html).not.toContain('<article')
})
