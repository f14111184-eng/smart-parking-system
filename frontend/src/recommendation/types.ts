import type { CalculationStatus } from '../fee/types'
import type { FreshnessStatus } from '../services/freshness'

export type Weights = { distance: number; availability: number; fee: number }
export type Parameters = { L: number; N: number; B: number; alpha: number }
export type DistanceSource = 'gps' | 'ncku_center'
export type Freshness = 'not_assessed' | FreshnessStatus
export type Candidate = {
  parking_uid: string
  distance_m: number | null
  distance_source: DistanceSource
  available_spaces: number | null
  car_capacity: number | null
  availability_type: string
  availability_status: string
  estimated_fee_twd: number | null
  fee_status: CalculationStatus | null
  data_collect_time: string | null
  data_freshness: Freshness
  availability_warnings?: readonly string[]
}
export type Options = {
  weights?: Weights
  parameters?: Parameters
  data_source: 'sample' | 'legacy' | 'live'
  generated_at: string
}
export type Result = {
  parking_uid: string
  distance_source: DistanceSource
  data_collect_time: string | null
  data_freshness: Freshness
  rank: number | null
  eligible: boolean
  total_score: number | null
  distance_score: number | null
  availability_count_score: number | null
  availability_ratio: number | null
  availability_score: number | null
  fee_score: number | null
  distance_contribution: number | null
  availability_contribution: number | null
  fee_contribution: number | null
  effective_weights: Weights
  recommendation_reasons: string[]
  exclusion_reasons: string[]
  warnings: string[]
}
