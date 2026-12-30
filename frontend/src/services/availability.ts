import { appConfig } from '../config/appConfig'

type Counts = {
  availability_type: string
  data_status: string
  regular_car_spaces: number | null
  total_car_spaces: number | null
  available_spaces: number | null
}

function classify(type: string): 'total' | 'car' | 'unknown' {
  if (type === appConfig.availabilityTypes.total) return 'total'
  if (type === appConfig.availabilityTypes.car) return 'car'
  return 'unknown'
}

// Receives validated counts after the adapter normalizes the -1 sentinel.
export function assessAvailability(row: Counts) {
  const kind = classify(row.availability_type)
  const { regular_car_spaces: regular, total_car_spaces: total, available_spaces: spaces } = row
  const warnings: string[] = []
  const inconsistent = regular !== null && total !== null && regular > total
  const overflow = kind === 'car' && total !== null && spaces !== null && spaces > total
  if (inconsistent) warnings.push('容量關係異常，一般容量超過總容量。')
  if (overflow) warnings.push('車位資料異常，汽車剩餘數超過汽車容量。')
  if (kind === 'unknown') warnings.push('車位類型未知，無法確認汽車空位。')
  if (row.data_status !== 'available') warnings.push('車位資料狀態未確認。')
  if (spaces === null) warnings.push('剩餘車位未知。')
  const remaining = warnings.length ? null : spaces
  if (kind === 'total') warnings.push('車種未確認，總剩餘數不可當作汽車空位。')
  if (kind === 'car' && !total) warnings.push('汽車容量未知或為零，無法計算空位率。')
  return {
    kind, remaining, warnings,
    capacity: inconsistent ? null : kind === 'total' ? regular : total,
  }
}
