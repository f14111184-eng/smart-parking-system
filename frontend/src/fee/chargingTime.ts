import type { FeeRecord } from './types'

// SOA 收費時間 describes coverage only. Keep the wire value untouched.
export function chargingCoverage(f: Pick<FeeRecord, 'source' | 'charge_time_raw'>) {
  return f.source.name === 'SOA' && f.charge_time_raw?.normalize('NFKC').trim() === '24小時'
    ? 'all_day' : 'unknown'
}

export const unverifiedTime = '收費時間原文未核實為適用計費時段'
