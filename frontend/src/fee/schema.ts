import { z } from 'zod'

const text = z.string().refine(v => v === v.trim() && !/^(null|none|unknown)?$/i.test(v))
const date = z.iso.datetime({offset:true})
const amount = z.int().positive()
const rounding = z.enum(['ceil','exact'])
const segment = z.strictObject({
  unit_minutes: z.int().positive(), amount_twd: amount, rounding: rounding.nullable(),
})
const identity = {
  parking_uid: text, vehicle_type: z.enum(['small_car','motorcycle','unknown']),
  plan: z.enum(['temporary','monthly']),
  charge_fee_raw: z.string().nullable(), charge_time_raw: z.string().nullable(),
}

export const overrideSchema = z.strictObject({
  ...identity, source: text, verified_at: date, revision: text,
  change: z.discriminatedUnion('field', [
    z.strictObject({field:z.enum(['first.rounding','subsequent.rounding']), value:rounding}),
    z.strictObject({field:z.literal('daily_cap_twd'), value:z.union([amount,z.literal('none')])}),
  ]),
})

const rules = z.strictObject({
  mode:z.enum(['hourly','tiered','per_entry','monthly','free','unknown']),
  currency:z.literal('TWD'), timezone:z.literal('Asia/Taipei'),
  first:segment.nullable(), subsequent:segment.nullable(),
  entry_amount_twd:amount.nullable(), monthly_amount_twd:amount.nullable(),
  charge_periods:z.null(), day_types:z.null(), // reserved until scheduling semantics are agreed
  daily_cap_twd:amount.nullable(),
  cap_status:z.enum(['unknown','not_applicable','none','limited']),
  midnight_policy:z.enum(['recharge_each_calendar_day','not_applicable']).nullable(),
}).refine(r => {
  const timed = r.mode === 'hourly' || r.mode === 'tiered'
  const na = r.mode === 'monthly' || r.mode === 'free'
  return timed === !!r.first && timed === !!r.subsequent &&
    (r.mode !== 'hourly' || (r.first?.unit_minutes === 60 && r.subsequent?.unit_minutes === 60)) &&
    (r.mode === 'per_entry') === !!r.entry_amount_twd &&
    (r.mode === 'monthly') === !!r.monthly_amount_twd &&
    (r.cap_status === 'limited') === !!r.daily_cap_twd &&
    (r.cap_status === 'not_applicable') === na &&
    (r.midnight_policy === 'not_applicable') === na
}, '計費模式與欄位不符')

export const feeSchema = z.strictObject({
  schema_version:z.literal('fee-0.1-draft'), ...identity, fee_rules:rules,
  fee_status:z.enum(['confirmed','partial','unknown','conflict']),
  source:z.strictObject({name:text, via:z.literal('ParkingData'), field:z.literal('charge_fee_raw')}),
  revision:text.nullable(), effective_from:date.nullable(), effective_until:date.nullable(),
  fee_updated_at:date.nullable(), evidence:z.array(z.string().min(1)),
  unresolved:z.array(z.string().min(1)), warnings:z.array(z.string().min(1)),
  corrections:z.array(overrideSchema),
}).refine(f => {
  const mode = f.fee_rules.mode
  if (mode !== 'unknown' && (f.plan === 'monthly') !== (mode === 'monthly')) return false
  if (mode !== 'unknown' && (!f.charge_fee_raw?.trim() || !f.evidence.length)) return false
  if (mode === 'unknown' && !['unknown','conflict'].includes(f.fee_status)) return false
  if (mode !== 'unknown' && f.fee_status === 'unknown') return false
  if (f.fee_status === 'confirmed' && (f.vehicle_type === 'unknown' || f.unresolved.length)) return false
  if (f.effective_from && f.effective_until && Date.parse(f.effective_from) >= Date.parse(f.effective_until)) return false
  return f.corrections.every(c => c.parking_uid === f.parking_uid && c.vehicle_type === f.vehicle_type &&
    c.plan === f.plan && c.charge_fee_raw === f.charge_fee_raw && c.charge_time_raw === f.charge_time_raw)
}, '費率識別、證據、狀態或版本不一致')

export const draftSchema = z.array(feeSchema).refine(rows =>
  new Set(rows.map(r => JSON.stringify([r.parking_uid,r.vehicle_type,r.plan]))).size === rows.length,
'同一快照含重複方案')
