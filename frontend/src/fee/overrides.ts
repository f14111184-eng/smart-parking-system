import { feeSchema, overrideSchema } from './schema'
import type { FeeRecord } from './types'

export function applyOverride(input: FeeRecord, correction: unknown) {
  const row = feeSchema.parse(input)
  const c = overrideSchema.parse(correction)
  if (row.parking_uid !== c.parking_uid || row.vehicle_type !== c.vehicle_type || row.plan !== c.plan)
    throw new Error('校訂對象不符')
  if (row.charge_fee_raw !== c.charge_fee_raw || row.charge_time_raw !== c.charge_time_raw)
    return {status:'stale', row, rejected:c} as const
  const conflict = () => {
    row.fee_status = 'conflict'
    row.warnings.push('校訂不適用或與既有規則衝突，須重新確認')
    return {status:'conflict', row:feeSchema.parse(row), rejected:c} as const
  }
  if (row.fee_status !== 'partial' || row.corrections.some(x => x.revision === c.revision)) return conflict()
  const r = row.fee_rules
  const {field,value} = c.change
  if (field === 'daily_cap_twd') {
    if (r.cap_status !== 'unknown' || /上限|最高|封頂/.test(row.charge_fee_raw ?? '')) return conflict()
    r.cap_status = value === 'none' ? 'none' : 'limited'
    r.daily_cap_twd = value === 'none' ? null : value
  } else {
    const part = field === 'first.rounding' ? r.first : r.subsequent
    if (!part || part.rounding !== null || row.warnings.some(w => w.includes('未解析'))) return conflict()
    part.rounding = value
  }
  row.unresolved = row.unresolved.filter(x => x !== field)
  row.corrections.push(c)
  return {status:'applied',row:feeSchema.parse(row)} as const
}
