import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ParkingList } from './ParkingList'
import { createParkingDataController, type DataConfig, type DataState } from '../services/parkingDataController'
import type { Source } from '../services/parkingApiRepository'
import { snapshotFreshness, subscribeFreshnessClock, type FreshnessResult } from '../services/freshness'
import { FreshnessContext, freshnessLabels } from './Freshness'
import { createFeeDataController } from '../services/feeDataController'
import { FeeDataStatus } from './FeeDataStatus'
import { createSharedSseController } from '../services/sseController'
import { SseStatus } from './SseStatus'
import type { FeeRecord } from '../fee/types'

const emptyFees:FeeRecord[]=[]

export const sourceLabels:Record<Source,string>={
  local_sample:'新版歷史快照',local_legacy:'舊版歷史快照',mock_api:'Mock API · 模擬資料',remote_api:'正式後端 API',
}
const statusLabels={
  idle:'等待取得資料',local:'已載入歷史資料',loading:'API 請求中',success:'API 取得成功',error:'API 連線或取得資料失敗',
}

const updateLabels={
  posting:'正在要求後端更新',fetching:'正在取得更新後資料',success:'手動更新成功',
  post_error:'手動更新失敗',unknown:'更新結果未確認',get_error:'後端已接受更新請求，但取得更新後資料失敗',
}
export function DataStatus({state,refresh,manualUpdate,children,freshness}:{
  state:DataState; refresh?:()=>void; manualUpdate?:()=>void; children?:ReactNode;
  freshness?:ReadonlyMap<string,FreshnessResult>
}){
  const counts=new Map<string,number>()
  for(const result of freshness?.values()??[]){
    const label=freshnessLabels[result.freshness_status]
    counts.set(label,(counts.get(label)??0)+1)
  }
  return <div className="data-panel">
    <div className="data-controls">
      <b>資料來源 · {state.actual_source?sourceLabels[state.actual_source]:'等待資料'}</b>
      {children}
      {refresh && <button type="button" disabled={state.request_status==='loading'} onClick={refresh}>重新取得資料</button>}
      {manualUpdate && <button type="button" disabled={state.request_status==='loading'} onClick={manualUpdate}>手動更新資料</button>}
    </div>
    <div role="status" data-request={state.request_status}>
      <p>{statusLabels[state.request_status]}</p>
      <p>車位資料時效 · {counts.size
        ? [...counts].map(([label,count])=>label+' '+count+' 場').join('／')
        : '車位新鮮度未判定'}</p>
      {state.manualUpdate && <p data-update={state.manualUpdate.phase}>{updateLabels[state.manualUpdate.phase]}
        {state.manualUpdate.error && ' · '+state.manualUpdate.error.message}</p>}
      {state.actual_source!==state.requested_source && <p>請求來源 · {sourceLabels[state.requested_source]}</p>}
      {state.fallback_reason==='history_after_failure' && <p>歷史資料備援</p>}
      {state.historical && <p>非即時資料，僅供展示 · 歷史快照時間　<time dateTime={state.data?.generated_at}>{state.data?.generated_at}</time></p>}
      {state.fallback_reason==='retained_after_failure' && <p>保留上次成功取得的資料</p>}
      {state.last_success_at && <p>前端最後成功取得時間 · <time dateTime={state.last_success_at}>{state.last_success_at}</time></p>}
      {state.requested_source==='remote_api' && <p>oneM2M CIN 建立時間 · 正式 API 未提供</p>}
      {(state.error || state.configurationError) && <p>{state.error?.message ?? state.configurationError}</p>}
    </div>
  </div>
}

export function ParkingData({config,children}:{config:DataConfig;children?:ReactNode}){
  const [controller]=useState(()=>createParkingDataController(config))
  const [feeController]=useState(()=>createFeeDataController(config))
  const [stream]=useState(()=>createSharedSseController(config,controller,feeController))
  const sync=useSyncExternalStore(stream.subscribe,stream.getSnapshot,stream.getSnapshot)
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot)
  const fees=useSyncExternalStore(feeController.subscribe,feeController.getSnapshot,feeController.getSnapshot)
  const [now,setNow]=useState(Date.now)
  const tracksTime=state.actual_source==='mock_api'||state.actual_source==='remote_api'
  useEffect(()=>tracksTime?subscribeFreshnessClock(setNow,document):undefined,[tracksTime])
  const freshness=useMemo(()=>state.data && state.actual_source
    ? snapshotFreshness(state.data,state.actual_source,now) : new Map<string,FreshnessResult>(),
  [state.data,state.actual_source,now])
  useEffect(()=>{
    stream.start()
    return stream.stop
  },[stream])
  const panel=<DataStatus state={state} freshness={freshness} refresh={config.baseUrl?()=>void stream.refreshParking():undefined}
    manualUpdate={controller.canManuallyUpdate?()=>void stream.manualUpdate():undefined}>{children}<SseStatus state={sync}/></DataStatus>
  const feePanel=<FeeDataStatus state={fees} refresh={feeController.canRefresh?()=>void stream.refreshFees():undefined}/>
  if(!state.data) return <main>{panel}{feePanel}</main>
  return <FreshnessContext.Provider value={freshness}>
    <ParkingList data={state.data} source={state.actual_source==='local_legacy'?'legacy':tracksTime?'live':'sample'}
      sourceLabel={state.actual_source?sourceLabels[state.actual_source]:undefined} simulated={state.actual_source==='mock_api'} dataPanel={panel}
      feeRecords={fees.last_valid_snapshot?.fees??emptyFees} feePanel={feePanel}
      mockFees={fees.actual_source==='mock_api'}
      requireConfirmedFees={fees.actual_source==='mock_api'||fees.actual_source==='remote_api'}/>
  </FreshnessContext.Provider>
}
