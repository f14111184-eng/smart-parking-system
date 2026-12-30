import { createContext, useContext, useMemo, useState } from 'react'
import { choices, initialPlan, preview, scenarioBasis, stay, type Option, type Plan, type Preview } from '../services/feePreview'
import type { ParkingLot } from '../types/parking'
import type { FeeRecord } from '../fee/types'

export const FeeContext = createContext<{plan:Plan; results:Map<string,Preview>; mockFees?:boolean} | null>(null)

export function useFees(lots:ParkingLot[],records?:FeeRecord[],requireConfirmed=false,mockFees=false) {
  const [settings,setSettings] = useState(()=>initialPlan())
  const currentBasis=useMemo(()=>scenarioBasis(lots,settings.vehicle,records),[lots,settings.vehicle,records])
  const [basis,setBasis]=useState(currentBasis)
  let plan=settings
  if(basis!==currentBasis){
    setBasis(currentBasis)
    if(settings.enabled.length){
      plan={...settings,enabled:[]}
      setSettings(plan)
    }
  }
  const set=setSettings
  const period = stay(plan)
  const results = useMemo(()=>new Map(lots.map(l=>[l.parking_uid,preview(l,plan,records,requireConfirmed)])),
    [lots,plan,records,requireConfirmed])
  const panel = <div className="planner">
    <div className="plan-top">
      <h2>臨停費用</h2>
      <div className="modes" role="group" aria-label="估價模式">
        {[false,true].map(trial=><button key={String(trial)} aria-pressed={plan.trial===trial}
          onClick={()=>{if(plan.trial!==trial)set({...plan,trial,enabled:[]})}}>
          {trial?'條件式參考估價':'嚴格估價'}</button>)}
      </div>
    </div>
    <div className="fields">
      <div className="fee-vehicle">車種 <b>小型車</b></div>
      <label>抵達日期<input type="date" value={plan.date} onChange={e=>set({...plan,date:e.target.value})}/></label>
      <label>抵達時間<input type="time" value={plan.time} onChange={e=>set({...plan,time:e.target.value})}/></label>
      <label>停車長度（分鐘）<input type="number" min={1} max={527040} step={1} value={plan.minutes}
        onChange={e=>set({...plan,minutes:e.target.value})}/></label>
    </div>
    <div className="modes duration-presets" role="group" aria-label="快速停車時間">
      {[30, 60, 120, 180].map(minutes => <button type="button" key={minutes}
        aria-pressed={Number(plan.minutes) === minutes}
        onClick={() => set({...plan, minutes: String(minutes)})}>{minutes} 分鐘</button>)}
    </div>
    <div className="departure" role="status">{period?
      <>預計離場 <b>{period.departure}</b> · {period.overnight?'跨日':'當日'} <span>台灣時間</span></>:
      '請填入有效日期、時間及 1 至 527040 的整數分鐘'}</div>
    {plan.trial ? <fieldset>
      <legend>逐項確認參考估價的假設</legend>
      <p>接受本次停車所需的假設後才顯示參考金額。實際金額可能因費率有效期、收費時段、進位或優惠而高於或低於參考金額。切換模式會清空假設。</p>
      <div className="options">{(Object.keys(choices) as Option[]).map(key=>{
        return <label key={key}><input type="checkbox" checked={plan.enabled.includes(key)}
          onChange={e=>set({...plan,enabled:e.target.checked?[...plan.enabled,key]:plan.enabled.filter(k=>k!==key)})}/>
          {choices[key]}</label>
      })}</div>
      <button className="reset" onClick={()=>set({...plan,enabled:[]})}>清除假設</button>
    </fieldset> : <small>只採用已確認規則。全天收費仍可能有分時及平假日價差。</small>}
    <div className="fee-count">{lots.length} 座停車場 · {plan.trial?'可條件式參考估價':'可嚴格估價'} {
      [...results.values()].filter(r=>plan.trial?r.trial?.scenario_fee_twd!=null:r.strict?.estimated_fee_twd!=null).length} 座</div>
  </div>
  return {panel,value:{plan,results,mockFees}}
}

const reasons: Record<string,string> = {
  validity:'費率有效期',vehicle_type:'適用車種',uniform_full_period:'分時及平假日價差',
  daily_cap_twd:'每日上限',derived_rate:'半小時折算', 'first.rounding':'首段進位',
  'subsequent.rounding':'續段進位',midnight_policy:'跨日重置',midnight_exit:'午夜離場計費',
  timed_day_split:'跨日分段',cap_reset:'上限重置',unsupported_conditions:'特殊計費條件',
  confirmed_fee_record:'費率規則尚未確認',
}
const parts:Record<string,string>={first:'首段',subsequent:'續段',entry:'按次',cap_adjustment:'上限調整'}

export function FeeResult({uid}:{uid:string}) {
  const context=useContext(FeeContext)
  const r=context?.results.get(uid)
  if(!r || !context) return null
  const {plan}=context
  const result=plan.trial?r.trial:r.strict
  const amount=plan.trial?result?.scenario_fee_twd:result?.estimated_fee_twd
  const missing=(result ?? r.strict)?.missing_conditions.map(k=>reasons[k]??k)
  const status=amount==null?'unavailable':plan.trial?'reference':'strict'
  const title=status==='unavailable'?'無法估價':status==='reference'?'條件式參考估價':'嚴格估價'
  return <div className={'quote'+(plan.trial?' trial':'')} data-estimate-status={status}>
    {context.mockFees&&<small>Mock 測試費率</small>}
    <div>SOA · {r.allDay?'全天收費':'收費時間待確認'} · {r.unmarked
      ? plan.trial && r.trial?.assumptions.applies_to === 'small_car' ? '假設適用小型車' : '費率適用車種未確認'
      : r.error ? '小型車查詢' : '小型車'}</div>
    <b>{title}{amount!=null?'　NT$ '+amount:''}</b>
    {plan.trial && <div>非正式報價 · 禁止用於推薦</div>}
    {status==='reference' && result && <>
      <div>實際收費可能高於或低於參考金額。</div>
      <ul>{Object.keys(result.assumptions).map(k=><li key={k}>假設 · {choices[k as Option] ?? k}</li>)}</ul>
    </>}
    {r.error || r.validity || (plan.trial&&!result?'請先確認所需假設'+(missing?.length?'，尚缺 '+missing.join('、'):''):missing?.length?'尚缺 '+missing.join('、'):null)}
    {result && <details onClick={e=>e.stopPropagation()}>
      <summary>計算依據與限制</summary>
      {result.calculation_breakdown.map(line=><div key={line.part}>{parts[line.part]??line.part} {line.units} × {line.unit_twd} ＝ {line.subtotal_twd} 元</div>)}
      {status!=='reference' && Object.keys(result.assumptions).map(k=><div key={k}>假設 · {choices[k as Option] ?? k}</div>)}
      {result.warnings.map(w=><div key={w}>{w}</div>)}
    </details>}
  </div>
}
