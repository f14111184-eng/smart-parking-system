import { normalizeFee } from './normalize'
import { chargingCoverage, unverifiedTime } from './chargingTime'
import { draftSchema, feeSchema } from './schema'
import type { FeeInput, FeeRecord, FeeRules } from './types'

function emptyRules(): FeeRules {
  return {
    mode:'unknown', currency:'TWD', timezone:'Asia/Taipei',
    first:null, subsequent:null, entry_amount_twd:null, monthly_amount_twd:null,
    charge_periods:null, day_types:null, daily_cap_twd:null, cap_status:'unknown', midnight_policy:null,
  }
}

function extract(f: FeeRecord, text: string) {
  const r = f.fee_rules
  const monthly = f.plan === 'monthly'
  const rates = [...text.matchAll(/(?<![\d-])(?<!\d[.,])(\d+)元\/時|每次(\d+)元|月租(?:每月)?[:]?(\d+)元/g)]
  const prices = rates.map(m => Number(m[1] ?? m[2] ?? m[3]))
  if (new Set(prices).size > 1 || (rates.length && text.includes('免費')) ||
      new Set(rates.map(m => m[1] ? 'hour' : m[2] ? 'entry' : 'month')).size > 1) {
    f.fee_status = 'conflict'
    f.warnings.push('同方案出現多組費率，須核實適用條件')
    return
  }
  const price = prices[0]
  const valid = Number.isSafeInteger(price) && price > 0
  if (!monthly && /^(?:臨停:?)?(?:停車)?免費[.,]*$/.test(text)) {
    r.mode = 'free'
  } else if (valid && monthly && /^月租(?:每月)?:?\d+元[.,]*$/.test(text)) {
    r.mode = 'monthly'
    r.monthly_amount_twd = price
  } else if (valid && !monthly && /^(?:臨停:?)?(?:每日)?每次\d+元/.test(text)) {
    r.mode = 'per_entry'
    r.entry_amount_twd = price
    if (/計價至午夜12點,隔日另計/.test(text)) r.midnight_policy = 'recharge_each_calendar_day'
    f.unresolved.push('重入與離場端點')
  } else if (valid && !monthly && /^(?:臨停:?)?\d+元\/時/.test(text)) {
    r.mode = 'hourly'
    r.first = {unit_minutes:60, amount_twd:price, rounding:null}
    r.subsequent = {...r.first}
    const minimum = /未滿1小時者,?以1小時計/.test(text)
    if (minimum) r.first.rounding = 'ceil'
    const steps = text.match(/第1小時\(內\)收費(\d+)元,?爾後每增加半小時\(內\)加收(\d+)元/)
    const half = /逾1小時以上.*不逾30分鐘者,?以半小時計算.*如逾30分鐘者,?仍以1小時計算/.test(text)
    if (steps || (minimum && half)) {
      const next = steps ? Number(steps[2]) : price / 2
      if (steps && Number(steps[1]) !== price) {
        f.fee_status = 'conflict'
        f.warnings.push('首段與時租金額不同，待確認')
        f.fee_rules = emptyRules()
        return
      }
      r.first.rounding = 'ceil'
      if (Number.isSafeInteger(next) && next > 0) {
        r.mode = 'tiered'
        r.subsequent = {unit_minutes:30, amount_twd:next, rounding:'ceil'}
        if (!steps) f.warnings.push('半小時金額按時租折算，原文未獨立報價')
      } else f.unresolved.push('半小時單價')
    }
    if (!r.first.rounding) f.unresolved.push('first.rounding')
    if (!r.subsequent.rounding) f.unresolved.push('subsequent.rounding')
    if (!steps && !half && !minimum && !/^(?:臨停:?)?\d+元\/時[.,]*$/.test(text)) f.warnings.push('另有未解析的計費文字')
  }
  if (r.mode === 'unknown') {
    f.warnings.push('缺少可可靠辨識的計費文字')
    f.unresolved.push('mode')
    return
  }
  if (monthly || r.mode === 'free') {
    r.cap_status = 'not_applicable'
    r.midnight_policy = 'not_applicable'
  } else {
    f.unresolved.push('daily_cap_twd','免費寬限','平假日差異')
    if (!r.midnight_policy) f.unresolved.push('midnight_policy')
  }
  f.fee_status = 'partial'
}

function parsePlan(lot: FeeInput, vehicle: FeeRecord['vehicle_type'], plan: FeeRecord['plan'], text: string) {
  const f: FeeRecord = {
    schema_version:'fee-0.1-draft', parking_uid:lot.parking_uid, vehicle_type:vehicle, plan,
    charge_fee_raw:lot.charge_fee_raw, charge_time_raw:lot.charge_time,
    fee_rules:emptyRules(), fee_status:'unknown',
    source:{name:lot.source.basic_data, via:'ParkingData', field:'charge_fee_raw'},
    revision:null, effective_from:null, effective_until:null, fee_updated_at:null,
    evidence:text ? [text] : [], corrections:[], warnings:[], unresolved:['費率有效期間'],
  }
  if (vehicle === 'unknown') f.unresolved.push('vehicle_type')
  if (plan === 'monthly') f.unresolved.push('月租適用資格與起訖')
  extract(f,text)
  return feeSchema.parse(f)
}

export function parseFee(lot: FeeInput): FeeRecord[] {
  const rows: FeeRecord[] = []
  const raw = normalizeFee(lot.charge_fee_raw).replace(/[一二三四五六七八九]+、(?=小型車|汽車|機車)/g,'')
  const sections = raw.split(/(?=小型車|汽車|機車)/)
  for (const section of sections) {
    const label = section.match(/^(小型車|汽車|機車):?/)?.[0]
    const vehicle = !label ? 'unknown' : label.startsWith('機車') ? 'motorcycle' : 'small_car'
    const body = section.slice(label?.length ?? 0).replace(/(?:^|(?<=\.))\d+\.(?=臨停|月租)/g,'')
    const pos = body.indexOf('月租')
    if (pos !== 0) rows.push(parsePlan(lot,vehicle,'temporary',pos < 0 ? body : body.slice(0,pos)))
    if (pos >= 0) rows.push(parsePlan(lot,vehicle,'monthly',body.slice(pos)))
  }
  if (!rows.length) rows.push(parsePlan(lot,'unknown','temporary',''))
  const unique = new Map<string,FeeRecord>()
  for (const row of rows) {
    const key = row.vehicle_type + '/' + row.plan
    const prior = unique.get(key)
    if (!prior) unique.set(key,row)
    else if (!prior.evidence.includes(row.evidence[0])) {
      prior.fee_status = 'conflict'
      prior.fee_rules = emptyRules()
      prior.evidence.push(...row.evidence)
      prior.warnings.push('相同車種與方案有不同文字，須複核')
    }
  }
  // Add provenance after deduplicating the fee text, so it cannot mask conflicts.
  for (const row of unique.values()) {
    if (row.source.name === 'SOA' && row.charge_fee_raw?.trim())
      row.evidence.push('SOA「收費費率」直接對應 ParkingData.charge_fee_raw，未改寫')
    const allDay = chargingCoverage(row) === 'all_day'
    if (allDay)
      row.evidence.push('SOA「收費時間」對應 ParkingData.charge_time，24小時代表全天收費')
    if (row.plan !== 'temporary') continue
    if (!allDay) {
      row.unresolved.push('charge_periods')
      row.warnings.push(unverifiedTime)
    } else if (row.fee_rules.mode !== 'free') {
      row.unresolved.push('分時費率差異')
    }
  }
  return draftSchema.parse([...unique.values()])
}

export function parseDraft(lots: FeeInput[]) {
  return draftSchema.parse(lots.flatMap(parseFee))
}
