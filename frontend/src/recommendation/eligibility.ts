import { appConfig } from '../config/appConfig'
import type { Candidate } from './types'

export function eligibility(c:Candidate, duplicate:boolean) {
  const reasons:string[] = []
  if (!c.parking_uid?.trim() || c.parking_uid !== c.parking_uid.trim()) reasons.push('invalid_uid')
  if (duplicate) reasons.push('duplicate_uid')
  if (c.availability_type !== appConfig.availabilityTypes.car) reasons.push('vehicle_unconfirmed')
  if (c.availability_status !== 'available') reasons.push('availability_invalid')
  const { available_spaces:spaces, car_capacity:capacity, distance_m:distance } = c
  if (spaces === null) reasons.push('availability_unknown')
  else if (!Number.isSafeInteger(spaces) || spaces<0) reasons.push('availability_invalid')
  else if (spaces===0) reasons.push('full')
  if (capacity===null || !Number.isSafeInteger(capacity) || capacity<=0) reasons.push('capacity_invalid')
  if (spaces!==null && capacity!==null && spaces>capacity) reasons.push('availability_exceeds_capacity')
  if (distance===null || !Number.isFinite(distance) || distance<0) reasons.push('distance_invalid')
  if (c.data_freshness==='stale') reasons.push('availability_stale')
  if (c.data_freshness==='unknown') reasons.push('availability_freshness_unknown')
  return [...new Set(reasons)]
}
