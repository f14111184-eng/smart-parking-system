import type { Candidate, Parameters, Weights } from './types'

export const defaultWeights: Readonly<Weights> = Object.freeze({distance:40, availability:30, fee:30})
export const defaultParameters: Readonly<Parameters> = Object.freeze({L:1000, N:20, B:60, alpha:0.5})

export function validParameters({L,N,B,alpha}:Parameters) {
  return [L,N,B].every(n=>Number.isFinite(n) && n>0) && Number.isFinite(alpha) && alpha>=0 && alpha<=1
}

export function normalizeWeights({distance, availability, fee}:Weights) {
  const max = Math.max(distance,availability,fee)
  if (!max) return {distance:0,availability:0,fee:0}
  const sum = distance/max + availability/max + fee/max
  return {distance:(distance/max)/sum,availability:(availability/max)/sum,fee:(fee/max)/sum}
}

export function distanceScore(distance:number, {L}:Parameters) {
  return Math.exp(-distance/L)
}

export function availabilityScores(spaces:number, capacity:number, {N,alpha}:Parameters) {
  const count = -Math.expm1(-spaces/N)
  const ratio = spaces/capacity
  return [count, ratio, alpha*count+(1-alpha)*ratio] as const
}

export function feeScore(c:Candidate,{B}:Parameters) {
  const fee = c.estimated_fee_twd
  if (fee === 0 && c.fee_status === 'free') return 1
  if (fee !== null && Number.isFinite(fee) && fee>0 && c.fee_status==='estimated') return Math.exp(-fee/B)
  return null
}
