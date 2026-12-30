import type { ParkingSnapshot } from '../types/parking'

export type Point = { latitude: number; longitude: number }

export function validPoint(p: Point) {
  return Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180
}

export function haversine(a: Point, b: Point) {
  if (!validPoint(a) || !validPoint(b)) throw new RangeError('座標無效')
  const rad = Math.PI / 180
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) *
    Math.sin((b.longitude - a.longitude) * rad / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))))
}

export function formatDistance(m: number) {
  return m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(2) + ' km'
}

export function distances({ area, parking_lots }: ParkingSnapshot, origin?: Point) {
  const center = { latitude: area.center_latitude, longitude: area.center_longitude }
  const outside = !!origin && haversine(origin, center) > area.search_radius_m
  const meters = new Map(parking_lots.map(lot => [
    lot.parking_uid, origin ? haversine(origin, lot) : lot.distance_to_ncku_m,
  ]))
  return { meters, outside, basis: origin ? '目前位置' : '成大中心' }
}
