import type { ParkingLot } from '../types/parking'

type Destination = Partial<Pick<ParkingLot, 'latitude' | 'longitude'>>

export function parkingDirectionsUrl({latitude, longitude}: Destination): string | null {
  if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
      !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null

  const url = new URL('https://www.google.com/maps/dir/')
  url.search = new URLSearchParams({
    api: '1',
    destination: `${latitude},${longitude}`,
    travelmode: 'driving',
    dir_action: 'navigate',
  }).toString()
  return url.href
}
