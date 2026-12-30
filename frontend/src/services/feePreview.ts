import { canonicalFeeContent } from './feeSnapshotPolicy'
import draft from '../../FeeData.draft.json'
import { draftSchema } from '../fee/schema'
import { chargingCoverage } from '../fee/chargingTime'
import { calculateFee, simulateFee } from '../fee/calculator'
import { instant } from '../fee/time'
import type { Assumptions, CalculationInput } from '../fee/calculationTypes'
import type { FeeRecord } from '../fee/types'
import type { ParkingLot } from '../types/parking'

const parsed = draftSchema.safeParse(draft)
const records = parsed.success ? parsed.data : []
export const choices = {
  valid_for_stay:'費率在停車期間有效',
  uniform_full_period:'整段同價，無分時及平假日差異',
  no_cap:'無每日上限',
  no_grace:'無免費寬限',
  applies_to:'未標車種的臨停費率適用小型車',
  accept_derived_rate:'接受適用場站半小時折算為 10 元',
  first_rounding:'首段進位未知時，向上取整至一個單位',
  subsequent_rounding:'續段進位未知時，向上取整至下一個單位',
}
export type Option = keyof typeof choices
export type Plan = {
  date:string; time:string; minutes:string; vehicle:CalculationInput['vehicle_type']
  trial:boolean; enabled:Option[]
}
export function initialPlan(now = Date.now()):Plan {
  const local = new Date(now+8*3600000).toISOString()
  return {date:local.slice(0,10),time:local.slice(11,16),minutes:'60',vehicle:'small_car',trial:false,enabled:[]}
}

export function stay(p:Plan) {
  const arrival_time = p.date+'T'+p.time+':00+08:00'
  const start = instant(arrival_time)
  const duration_minutes = Number(p.minutes)
  if (!Number.isFinite(start) || !/^\d+$/.test(p.minutes) || duration_minutes<1 || duration_minutes>366*1440) return null
  const exit = new Date(start+(duration_minutes+480)*60000).toISOString()
  if (exit.startsWith('+')) return null
  return { arrival_time, duration_minutes, departure:exit.slice(0,16).replace('T',' '), overnight:exit.slice(0,10)!==p.date }
}

function assumptions(p:Plan,f:FeeRecord) {
  const a:Assumptions = {}
  const r=f.fee_rules
  for(const key of p.enabled) {
    switch(key) {
      case 'applies_to': if(f.vehicle_type==='unknown' && p.vehicle==='small_car') a.applies_to='small_car'; break
      case 'first_rounding': if(r.first?.rounding===null) a.first_rounding='ceil'; break
      case 'subsequent_rounding': if(r.subsequent?.rounding===null) a.subsequent_rounding='ceil'; break
      case 'no_cap': if(r.cap_status==='unknown') a.no_cap=true; break
      case 'accept_derived_rate':
        if(['public_paid_7c520fe883','demo_5'].includes(f.parking_uid) && f.warnings.some(w=>w.includes('折算'))) a.accept_derived_rate=true
        break
      default: a[key]=true
    }
  }
  return a
}

function matchFee(lot:ParkingLot,vehicle:Plan['vehicle'],source:FeeRecord[]){
  const plans=source.filter(f=>f.parking_uid===lot.parking_uid && f.plan==='temporary')
  const f=plans.find(f=>f.vehicle_type===vehicle) ?? plans.find(f=>f.vehicle_type==='unknown')
  const matching=plans.filter(row=>row.charge_fee_raw===lot.charge_fee_raw &&
    row.charge_time_raw===lot.charge_time && row.source.name===lot.source.basic_data)
  return {plans,f,matching}
}

export function scenarioBasis(lots:ParkingLot[],vehicle:Plan['vehicle'],source:FeeRecord[]=records){
  return canonicalFeeContent(lots.flatMap(lot=>{
    const {f,matching}=matchFee(lot,vehicle,source)
    return f&&matching.includes(f)?[canonicalFeeContent(f)]:[]
  }).sort())
}

export function preview(lot:ParkingLot,p:Plan,source:FeeRecord[]=records,requireConfirmed=false) {
  const {plans,f,matching}=matchFee(lot,p.vehicle,source)
  const allDay=matching.some(row=>chargingCoverage(row)==='all_day')
  if(!f || !matching.includes(f))
    return {allDay,error:!plans.length?'缺少有效費率資料':!f?'未提供此車種的臨停費率':'費率與快照不一致'}
  const period=stay(p)
  if(!period) return {allDay,error:'請檢查抵達時間及停車長度'}
  const input={parking_uid:lot.parking_uid,vehicle_type:p.vehicle,structured_fee_rules:f,
    arrival_time:period.arrival_time,duration_minutes:period.duration_minutes}
  const strict=calculateFee(input)
  if(requireConfirmed && f.fee_status!=='confirmed' && strict.estimated_fee_twd!==null){
    strict.fee_status='insufficient_rules'
    strict.estimated_fee_twd=null
    strict.calculation_breakdown=[]
    strict.missing_conditions.push('confirmed_fee_record')
  }
  const a=assumptions(p,f)
  const trial=p.trial && Object.keys(a).length ? simulateFee(input,a) : null
  const start=instant(period.arrival_time)
  const validity = strict.fee_status==='not_applicable' ?
    (f.effective_from && start+period.duration_minutes*60000<=instant(f.effective_from) ? '費率尚未生效' :
      f.effective_until && start>=instant(f.effective_until) ? '費率已失效' : undefined) :
    strict.missing_conditions.includes('stay_outside_validity') ? '停車區間超出費率有效期間' : undefined
  return {allDay,strict,trial,validity,unmarked:f.vehicle_type==='unknown'}
}
export type Preview = ReturnType<typeof preview>
