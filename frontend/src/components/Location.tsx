import { createContext, useEffect, useMemo, useState } from 'react'
import { distances } from '../services/distance'
import { createTracker, type LocationState } from '../services/location'
import type { ParkingSnapshot } from '../types/parking'

export const DistanceContext = createContext<ReturnType<typeof distances> | null>(null)

const messages = {
  retrying:'暫時無法取得位置，等待定位恢復',
  idle:'尚未啟動定位', locating:'定位中…', success:'持續定位中',
  denied:'定位授權遭拒，請檢查瀏覽器權限', unavailable:'無法取得位置',
  timeout:'定位逾時，請重試', unsupported:'瀏覽器不支援定位',
  insecure:'定位需要 HTTPS 或本機安全環境',
}

export function useLocation(data: ParkingSnapshot) {
  const [state, setState] = useState<LocationState>({status:'idle'})
  const [tracker] = useState(() => createTracker(setState))
  useEffect(() => tracker.dispose, [tracker])
  const { status, fix } = state
  const result = useMemo(() => distances(data, fix), [data, fix])
  const tracking = status === 'retrying' || status === 'locating' || status === 'success'
  const controls = <div className="location">
    <button type="button" onClick={tracking ? tracker.stop :
      () => tracker.start(window.isSecureContext, navigator.geolocation)}>
      {tracking ? '停止定位' : '啟動定位'}
    </button>
    <div role="status" data-status={status}>
      <b>{messages[status]}</b> · 直線距離基準為{result.basis}
      {fix && <small>精度半徑 {Math.round(fix.accuracy)} m · 更新於 {new Date(fix.timestamp).toLocaleTimeString('zh-TW')}</small>}
    </div>
    {result.outside && <p>目前位置在資料涵蓋區域外，僅顯示原有停車場與直線距離。</p>}
  </div>
  return { controls, fix, result }
}
