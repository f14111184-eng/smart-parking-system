import type { ParkingSnapshot } from '../types/parking'

export function mapModel({area, parking_lots}: ParkingSnapshot) {
  const center: [number, number] = [area.center_latitude, area.center_longitude]
  const lots = parking_lots.filter(l => l.coordinate_valid &&
    Math.abs(l.latitude) <= 90 && Math.abs(l.longitude) <= 180 &&
    Number.isFinite(l.latitude) && Number.isFinite(l.longitude))
  return { center, radius: area.search_radius_m, lots }
}
