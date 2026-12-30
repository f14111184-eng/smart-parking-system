import type { z } from 'zod'
import type { snapshotSchema } from '../adapters/parkingAdapter'

export type ParkingSnapshot = z.output<typeof snapshotSchema>
export type ParkingLot = ParkingSnapshot['parking_lots'][number]
