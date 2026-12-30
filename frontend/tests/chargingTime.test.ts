import { expect, test } from 'vitest'
import current from '../FeeData.draft.json'
import previous from './fixtures/fee-legacy.json'
import { draftSchema } from '../src/fee/schema'
import { chargingCoverage, unverifiedTime } from '../src/fee/chargingTime'
import { parseFee } from '../src/fee/parser'
import { calculateFee, simulateFee } from '../src/fee/calculator'
import { loadParking } from '../src/services/parkingRepository'

const rows = draftSchema.parse(current)
const old = draftSchema.parse(previous)
const snapshot = loadParking()
if (!snapshot.success) throw snapshot.error
const lot = snapshot.data.parking_lots[0]

test('只有證據、缺項和警告可變，兩版均可由原契約讀取', () => {
  const stable = (records: typeof rows) => records.map(({evidence, unresolved, warnings, ...rest}) => rest)
  expect(stable(rows)).toEqual(stable(old))
  expect(new Set(rows.map(f=>f.parking_uid)).size).toBe(6)
  for (const f of rows) {
    expect(chargingCoverage(f)).toBe('all_day')
    expect(f.evidence.join()).toContain('SOA「收費時間」')
    expect(f.evidence.join()).toContain('SOA「收費費率」')
    expect(f.fee_updated_at).toBeNull()
    expect(f.fee_status).toBe('partial')
    expect(f.warnings).not.toContain(unverifiedTime)
    expect(f.unresolved).not.toContain('charge_periods')
  }
})

test('八個臨停方案保留其他缺項，全天不等於同價', () => {
  const plans = rows.filter(f=>f.plan==='temporary')
  expect(plans).toHaveLength(8)
  expect(plans.filter(f=>f.vehicle_type==='unknown')).toHaveLength(4)
  for (const f of plans) {
    expect(f.fee_rules).toMatchObject({cap_status:'unknown',daily_cap_twd:null,day_types:null})
    expect(f.unresolved).toEqual(expect.arrayContaining(['平假日差異','分時費率差異','免費寬限','daily_cap_twd']))
    const input = {parking_uid:f.parking_uid, structured_fee_rules:f, duration_minutes:60,
      arrival_time:'2026-12-25T10:00:00+08:00', vehicle_type:f.vehicle_type==='motorcycle'?'motorcycle' as const:'small_car' as const}
    const result = simulateFee(input,{valid_for_stay:true,no_cap:true,no_grace:true})
    expect(result.missing_conditions).toContain('uniform_full_period')
    expect(result.scenario_fee_twd).toBeNull()
    const legacy = old.find(o=>o.parking_uid===f.parking_uid && o.vehicle_type===f.vehicle_type && o.plan===f.plan)!
    expect(calculateFee({...input,structured_fee_rules:legacy})).toEqual(calculateFee(input))
  }
})

test.each([null,'','24小時營業','平日24小時','08:00-20:00'])('不擴大解釋 %s', charge_time=>{
  const f = parseFee({...lot, charge_time})[0]
  expect(chargingCoverage(f)).toBe('unknown')
  expect(f.unresolved).toContain('charge_periods')
  expect(f.warnings).toContain(unverifiedTime)
})

test('全形與前後空白保留原文，其他來源不套用 SOA 語意',()=>{
  const raw=' ２４小時\n'
  const f=parseFee({...lot, charge_time:raw})[0]
  expect(f.charge_time_raw).toBe(raw)
  expect(chargingCoverage(f)).toBe('all_day')
  expect(chargingCoverage({...f,source:{...f.source,name:'other'}})).toBe('unknown')
})
