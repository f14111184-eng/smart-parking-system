import { request, scenario } from './calculationTypes'
import type { Assumptions, CalculationInput, CalculationResult } from './calculationTypes'
import type { CalculationStatus } from './types'
import { instant, local } from './time'
import { chargingCoverage, unverifiedTime } from './chargingTime'

export function calculateFee(input:CalculationInput):CalculationResult {
  return evaluate(input)
}

export function simulateFee(input:CalculationInput, assumptions:Assumptions):CalculationResult {
  return evaluate(input, assumptions, true)
}

function evaluate(input:CalculationInput, supplied:Assumptions = {}, trial=false):CalculationResult {
  const missing = new Set<string>()
  const warnings:string[] = []
  const lines:CalculationResult['calculation_breakdown'] = []
  const finish = (fee_status:CalculationStatus, amount:number|null=null):CalculationResult => ({
    fee_status, estimated_fee_twd:trial ? null : amount, scenario_fee_twd:trial ? amount : null,
    warnings, assumptions:trial ? {...supplied} : {}, missing_conditions:[...missing],
    calculation_breakdown:lines,
  })
  const parsed = request.safeParse(input)
  if (!parsed.success || parsed.data.parking_uid !== input.parking_uid ||
      (trial && !scenario.safeParse(supplied).success)) return finish('invalid_input')
  const a = supplied
  const {structured_fee_rules:f, vehicle_type, duration_minutes:d} = parsed.data
  const r = f.fee_rules
  const start = instant(input.arrival_time)
  const end = start + d*60000
  const from = f.effective_from ? instant(f.effective_from) : -Infinity
  const until = f.effective_until ? instant(f.effective_until) : Infinity
  if (!Number.isFinite(start) ||
      !(from < until) || f.parking_uid !== input.parking_uid ||
      (f.fee_updated_at && !Number.isFinite(instant(f.fee_updated_at))) ||
      f.corrections.some(c=>!Number.isFinite(instant(c.verified_at)))) return finish('invalid_input')
  const allDay = chargingCoverage(f) === 'all_day'
  warnings.push(...f.warnings.filter(w => !allDay || w !== unverifiedTime))
  if (!f.effective_from || !f.effective_until) warnings.push('歷史費率有效期間未完整核實')
  if (trial) warnings.push('僅供假設試算，禁止用於正式推薦')
  if (f.plan !== 'temporary' || (f.vehicle_type !== 'unknown' && f.vehicle_type !== vehicle_type))
    return finish('not_applicable')
  if (f.fee_status === 'conflict') return finish('conflict')
  if (end <= from || start >= until) return finish('not_applicable')
  if (start < from || end > until) missing.add('stay_outside_validity')
  if (a.applies_to && (a.applies_to !== vehicle_type || f.vehicle_type !== 'unknown') ||
      a.no_cap && r.cap_status !== 'unknown' ||
      a.first_rounding && r.first?.rounding !== null ||
      a.subsequent_rounding && r.subsequent?.rounding !== null) return finish('invalid_input')

  const unresolved = new Set(f.unresolved)
  if ((!f.effective_from || !f.effective_until || unresolved.has('費率有效期間')) && !a.valid_for_stay)
    missing.add('validity')
  if ((f.vehicle_type === 'unknown' || unresolved.has('vehicle_type')) && !a.applies_to)
    missing.add('vehicle_type')
  // A legacy draft can still carry charge_periods. Knowing coverage does
  // not establish one rate across the stay, even for that older draft.
  if ((unresolved.has('charge_periods') || unresolved.has('分時費率差異') ||
      unresolved.has('平假日差異') || f.warnings.some(w=>w.includes('收費時間原文未核實'))) && !a.uniform_full_period)
    missing.add('uniform_full_period')
  if (unresolved.has('免費寬限') && !a.no_grace) missing.add('免費寬限')
  if (r.cap_status === 'unknown' && !a.no_cap) missing.add('daily_cap_twd')
  if (f.warnings.some(w=>w.includes('折算')) && !a.accept_derived_rate) missing.add('derived_rate')
  if (f.fee_status === 'partial' && !unresolved.size) missing.add('unidentified_partial_rule')
  const handled = ['費率有效期間','vehicle_type','charge_periods','分時費率差異','平假日差異','免費寬限',
    'daily_cap_twd','first.rounding','subsequent.rounding','midnight_policy','重入與離場端點']
  for (const key of unresolved) if (!handled.includes(key)) missing.add(key)
  if (f.warnings.some(w=>w.includes('未解析')) ||
      /優惠|折扣|寬限|平日|假日|週末|分時|時段|前.+免費/.test(f.charge_fee_raw ?? '') ||
      /優惠|折扣|寬限|平日|假日|週末|分時|時段|最高|上限|封頂|前.+免費/.test(f.evidence.join('')))
    missing.add('unsupported_conditions')
  if (r.mode === 'free' && !f.evidence.some(s=>s.includes('免費'))) missing.add('free_evidence')
  if (r.mode === 'unknown') missing.add('mode')
  if (r.mode === 'free') {
    if (f.fee_status !== 'confirmed') missing.add('confirmed_free')
    return missing.size ? finish('insufficient_rules') : finish('free',0)
  }

  const exit = local(end)
  const days = exit.day - local(start).day
  if (days && unresolved.has('midnight_policy')) missing.add('midnight_policy')
  if (days && r.midnight_policy !== 'recharge_each_calendar_day') missing.add('midnight_policy')
  if (days && r.cap_status === 'limited') missing.add('cap_reset')
  if (days && exit.midnight && !a.midnight_exit) missing.add('midnight_exit')
  if (days && r.mode !== 'per_entry') missing.add('timed_day_split')
  if (missing.size) return finish('insufficient_rules')

  let total = 0
  function add(part:string, units:number, unit_twd:number) {
    const subtotal_twd = units*unit_twd
    total += subtotal_twd
    lines.push({part, units, unit_twd, subtotal_twd})
  }
  if (r.mode === 'per_entry') {
    const count = 1 + days - Number(exit.midnight && a.midnight_exit === 'exclude')
    add('entry',count,r.entry_amount_twd!)
  } else if (r.first && r.subsequent) {
    // exact only authorizes whole units. No implied fractional TWD policy.
    for (const part of ['first','subsequent'] as const) {
      const minutes = part === 'first' ? Math.min(d,r.first.unit_minutes) : d-r.first.unit_minutes
      if (minutes <= 0) continue
      const segment = r[part]!
      const rounding = segment.rounding ?? a[part === 'first' ? 'first_rounding' : 'subsequent_rounding']
      if (minutes % segment.unit_minutes && rounding !== 'ceil') {
        missing.add(part+'.rounding')
        return finish('insufficient_rules')
      }
      add(part,Math.ceil(minutes/segment.unit_minutes),segment.amount_twd)
    }
  }
  if (!Number.isSafeInteger(total) || total <= 0) return finish('invalid_input')
  if (r.daily_cap_twd && total > r.daily_cap_twd) add('cap_adjustment',1,r.daily_cap_twd-total)
  return finish('estimated',total)
}
