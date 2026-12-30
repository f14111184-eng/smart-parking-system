import type { z } from 'zod'
import type { feeSchema, overrideSchema } from './schema'
import type { ParkingLot } from '../types/parking'

export type FeeInput = Pick<ParkingLot,'parking_uid'|'charge_fee_raw'|'charge_time'|'source'>
export type FeeRecord = z.output<typeof feeSchema>
export type FeeRules = FeeRecord['fee_rules']
export type RuleStatus = FeeRecord['fee_status']
export type FeeRuleOverride = z.output<typeof overrideSchema>
export type CalculationStatus = 'estimated' | 'free' | 'insufficient_rules' | 'not_applicable' | 'conflict' | 'invalid_input'
