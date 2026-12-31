import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { ParkingNavigation } from '../src/components/ParkingNavigation'
import { parkingDirectionsUrl } from '../src/services/navigation'
import fixture from '../src/parking_sample.json'

test.each(fixture.parking_lots)('uses only the destination of $parking_uid',lot=>{
  const url=new URL(parkingDirectionsUrl(lot)!)
  expect(url.origin+url.pathname).toBe('https://www.google.com/maps/dir/')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    api:'1',destination:`${lot.latitude},${lot.longitude}`,travelmode:'driving',dir_action:'navigate',
  })
})

test.each([
  {}, {latitude:1}, {longitude:1}, {latitude:NaN,longitude:1},
  {latitude:1,longitude:Infinity}, {latitude:-91,longitude:1}, {latitude:1,longitude:181},
])('rejects invalid coordinates %j',lot=>{
  expect(parkingDirectionsUrl(lot)).toBeNull()
})

test('supports coordinate boundaries and zero',()=>{
  expect(new URL(parkingDirectionsUrl({latitude:-90,longitude:180})!).searchParams.get('destination')).toBe('-90,180')
  expect(new URL(parkingDirectionsUrl({latitude:0,longitude:0})!).searchParams.get('destination')).toBe('0,0')
})

test('renders an isolated new-tab link and disables navigation without coordinates',()=>{
  const valid=renderToStaticMarkup(<ParkingNavigation lot={fixture.parking_lots[0]}/>)
  expect(valid).toContain('target="_blank" rel="noopener noreferrer"')
  const invalid=renderToStaticMarkup(<ParkingNavigation lot={{parking_name:'測試'}}/>)
  expect(invalid).toContain('aria-disabled="true"')
  expect(invalid).toContain('缺少有效座標')
  expect(invalid).not.toContain('href=')
})
