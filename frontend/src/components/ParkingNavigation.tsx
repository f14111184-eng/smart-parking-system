import { parkingDirectionsUrl } from '../services/navigation'

type Props = Parameters<typeof parkingDirectionsUrl>[0] & { parking_name: string }

export function ParkingNavigation({lot}: {lot: Props}) {
  const href = parkingDirectionsUrl(lot)
  const label = <><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
    <path d="m21 3-7 18-3.5-7.5L3 10Z"/>
  </svg> 開始導航</>
  return href
    ? <a className="parking-navigation" href={href} target="_blank" rel="noopener noreferrer"
      aria-label={`開始導航至 ${lot.parking_name}（開啟 Google Maps）`}
      onClick={event=>event.stopPropagation()}>{label}</a>
    : <span className="parking-navigation" role="link" aria-disabled="true">
      {label}<small>缺少有效座標</small>
    </span>
}
