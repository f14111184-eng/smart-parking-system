import type { CalculationResult } from '../fee/calculationTypes'
import type { ParkingSnapshot } from '../types/parking'
import type { distances } from '../services/distance'
import type { Candidate, Freshness } from './types'

export function candidatesFromSnapshot(
  snapshot:ParkingSnapshot,
  distance:ReturnType<typeof distances>,
  strictFees:ReadonlyMap<string,CalculationResult>,
  freshness:ReadonlyMap<string,Freshness> = new Map(),
): Candidate[] {
  return snapshot.parking_lots.map(lot=>{
    const uid = lot.parking_uid
    const fee = strictFees.get(uid)
    // The calculator returns this shape for an estimate without assumptions.
    const strict = fee?.scenario_fee_twd === null && Object.keys(fee.assumptions).length===0
    return {
      parking_uid:uid, distance_m:distance.meters.get(uid) ?? null,
      distance_source:distance.basis==='目前位置'?'gps':'ncku_center',
      available_spaces:lot.availability.remaining, car_capacity:lot.availability.capacity,
      availability_type:lot.availability_type, availability_status:lot.data_status,
      estimated_fee_twd:strict ? fee.estimated_fee_twd : null,
      fee_status:strict ? fee.fee_status : null,
      data_collect_time:lot.data_collect_time,
      data_freshness:freshness.get(uid) ?? 'not_assessed',
      availability_warnings:lot.availability.warnings,
    }
  })
}
