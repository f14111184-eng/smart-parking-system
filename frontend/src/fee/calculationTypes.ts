import { z } from 'zod'
import { feeSchema } from './schema'
import type { CalculationStatus } from './types'

const vehicle = z.enum(['small_car','motorcycle'])
export const request = z.strictObject({
  parking_uid:z.string().trim().min(1), vehicle_type:vehicle,
  arrival_time:z.string(), duration_minutes:z.int().positive().max(366*1440),
  structured_fee_rules:feeSchema,
})
export const scenario = z.strictObject({
  valid_for_stay:z.literal(true).optional(),
  uniform_full_period:z.literal(true).optional(),
  no_grace:z.literal(true).optional(),
  no_cap:z.literal(true).optional(),
  applies_to:vehicle.optional(),
  first_rounding:z.literal('ceil').optional(),
  subsequent_rounding:z.literal('ceil').optional(),
  accept_derived_rate:z.literal(true).optional(),
  midnight_exit:z.enum(['include','exclude']).optional(),
}).refine(a=>Object.keys(a).length>0)

export type CalculationInput = z.infer<typeof request>
export type Assumptions = z.infer<typeof scenario>
export interface CalculationResult {
  estimated_fee_twd:number|null
  scenario_fee_twd:number|null
  fee_status:CalculationStatus
  calculation_breakdown:{part:string, units:number, unit_twd:number, subtotal_twd:number}[]
  warnings:string[]
  assumptions:Assumptions
  missing_conditions:string[]
}
