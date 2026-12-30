import type { SharedSseState } from '../services/sseController'

const labels = {
  disabled: '自動更新未啟用',
  connecting: '自動更新連線中',
  connected: '自動更新已連線',
  reconnecting: '自動更新重新連線中',
  disconnected: '自動更新已中斷',
  error: '自動更新已中斷',
}

export function SseStatus({ state }: { state: SharedSseState }) {
  if (state.source === 'local_sample' || state.source === 'local_legacy') {
    return <small data-sse="disabled">本地資料模式</small>
  }
  const syncing = state.parking.active || state.parking.pending || state.fees.active || state.fees.pending
  return <small data-sse={state.connection} data-syncing={syncing} data-event={state.eventName ?? ''}
    data-coalesced={state.parking.coalesced + state.fees.coalesced}
    data-follow-ups={state.parking.followUps + state.fees.followUps}>
    {labels[state.connection]}{syncing && ' · 正在同步資料'}
  </small>
}
