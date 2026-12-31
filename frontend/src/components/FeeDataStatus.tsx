import type { FeeDataState } from '../services/feeDataController'

export function FeeDataStatus({state,refresh}:{state:FeeDataState;refresh?:()=>void}){
  const snapshot=state.last_valid_snapshot
  return <div className="fee-data-status">
    <div className="data-controls">
      <b>費率來源 · {state.actual_source==='mock_api'?'Mock 費率資料（測試資料）':
        state.actual_source==='remote_api'?'正式後端費率':state.actual_source==='local_draft'?'本地費率草案':'等待費率資料'}</b>
      {refresh&&<button type="button" disabled={state.loading} onClick={refresh}>重新取得費率</button>}
    </div>
    <div role="status" data-fee-request={state.loading?'loading':state.request_status}>
      {state.loading?<p>費率資料取得中</p>:state.request_status==='error'?<p>費率取得失敗 · {state.error?.message}</p>:
        state.request_status==='success'?<p>費率快照已取得。費率有效性依停車時段與各場站規則判定，與車位時效分開。</p>:null}
      {state.fallback_reason==='local_after_failure'&&<p>使用本地備援草案</p>}
      {state.fallback_reason==='retained_after_failure'&&<p>使用最後有效快照</p>}
      {snapshot&&<p>{snapshot.fees.length===0?'無費率資料':snapshot.fees.length+' 筆費率規則'}
        {snapshot.schema_version&&' · '+snapshot.schema_version}</p>}
      {state.publication?.order==='unconfirmed'&&<p>發布版本順序未確認</p>}
      {state.last_success_at&&<p>最後成功取得費率 · <time dateTime={state.last_success_at}>{state.last_success_at}</time></p>}
    </div>
  </div>
}
