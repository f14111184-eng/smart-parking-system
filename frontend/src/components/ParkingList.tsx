import { lazy, useContext, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { DistanceContext, useLocation } from './Location'
import { FeeContext, FeeResult, useFees } from './FeePanel'
import type { FeeRecord } from '../fee/types'
import { RecommendationContext, RecommendationDetails, useRecommendation } from './Recommendation'
import { FreshnessContext, LotFreshness } from './Freshness'
import { formatDistance } from '../services/distance'
import { ParkingNavigation } from './ParkingNavigation'
const ParkingMap = lazy(() => import('./ParkingMap'))
import type { ParkingLot, ParkingSnapshot } from '../types/parking'
import { appConfig } from '../config/appConfig'

function time(value: string | null) {
  return value ? <time dateTime={value}>{value.replace('T', ' ')}</time> : '未知'
}

export function LotDetails({ lot }: { lot: ParkingLot }) {
  const distances = useContext(DistanceContext)
  const meters = distances?.meters.get(lot.parking_uid) ?? lot.distance_to_ncku_m
  const fee = lot.charge_fee_raw
  const { kind, remaining, capacity, warnings } = lot.availability
  const label = { total: 'TDX 總剩餘車位', car: '汽車剩餘車位', unknown: '剩餘車位' }[kind]
  return <>
    <h2>{lot.parking_name}</h2>
    <RecommendationDetails uid={lot.parking_uid}/>
    <p className="address">{lot.address}</p>
    <p className="distance">距離{distances?.basis ?? '成大中心'}：{formatDistance(meters)}（直線距離）</p>
    <div className="stats">
      <div>{label}<strong>{remaining ?? '未知'}</strong></div>
      <div>{kind === 'total' ? '一般汽車容量' : '汽車容量（樣本）'}<strong>{capacity ?? '未知'}</strong></div>
    </div>
    {warnings.map(message => <small key={message}>{message}</small>)}
    <LotFreshness uid={lot.parking_uid}/>
    <FeeResult uid={lot.parking_uid}/>
    <h3>原始收費費率</h3>
    <p className="fee">{fee && !/^(null|none)?$/i.test(fee.trim()) ? fee : '費率未知'}</p>
    <footer>資料蒐集時間　{time(lot.data_collect_time)}</footer>
  </>
}

export function ParkingCard({ lot, selected, onSelect }: {
  lot: ParkingLot; selected?: boolean; onSelect?: () => void
}) {
  return <article className={selected ? 'selected' : undefined} onClick={onSelect}>
    <LotDetails lot={lot}/>
    <ParkingNavigation lot={lot}/>
    <button type="button" aria-pressed={!!selected} aria-label={'在地圖查看 ' + lot.parking_name}>
      {selected ? '已選取 · 返回地圖' : '在地圖查看'} ↗
    </button>
  </article>
}

export function ParkingList({ data, source='sample', sourceLabel, simulated=false, dataPanel, feeRecords, feePanel, requireConfirmedFees, mockFees }: {
  data:ParkingSnapshot; source?:'sample'|'legacy'|'live'; sourceLabel?:string; simulated?:boolean; dataPanel?:ReactNode
  feeRecords?:FeeRecord[]; feePanel?:ReactNode; requireConfirmedFees?:boolean; mockFees?:boolean
}) {
  const { area, parking_lots } = data
  const [selected, setSelected] = useState<string | null>(null)
  const [fullList, setFullList] = useState(false)
  const [focus, setFocus] = useState<ParkingLot | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { controls, fix, result } = useLocation(data)
  const fees = useFees(parking_lots,feeRecords,requireConfirmedFees,mockFees)
  const freshness=useContext(FreshnessContext)
  const ranking = useRecommendation(data,source,result,fees.value.results,simulated,freshness)
  const rankedLots = [...ranking.byUid.keys()].map(uid => parking_lots.find(lot => lot.parking_uid === uid)!)
  const shown = parking_lots.find(lot => lot.parking_uid === selected) ?? rankedLots[0]
  useEffect(()=>{
    if(selected && !parking_lots.some(lot=>lot.parking_uid===selected)){
      setSelected(null)
      setFocus(null)
    }
  },[selected,parking_lots])
  return <RecommendationContext.Provider value={ranking.byUid}><FeeContext.Provider value={fees.value}><DistanceContext.Provider value={result}><main>
    <header><b><i>P</i> 臺南停車場推薦系統</b><span>{sourceLabel??appConfig.mode}</span></header>
    {dataPanel}
    <h1>{area.name}</h1>
    <p>資料範圍 · 中心半徑 {area.search_radius_m.toLocaleString('zh-TW')} 公尺</p>
    <aside><b>{simulated?'模擬資料 · 非即時資料':source==='live'?'請參考各場站資料時效':'非即時資料'}</b>　未涵蓋區域內所有停車場。</aside>
    {controls}
    {feePanel}
    {fees.panel}
    {ranking.panel}
    <div ref={frame}>
      {typeof window !== 'undefined' && <Suspense fallback="載入地圖中…">
        <ParkingMap fix={fix} data={data} focus={focus} selected={selected} onSelect={setSelected} sourceLabel={sourceLabel}/>
      </Suspense>}
    </div>
    <div className="summary"><b>停車場清單 · {data.parking_count} 筆</b>
      {parking_lots.length > 0 && <button type="button" className="list-order" onClick={()=>setFullList(!fullList)}>
        {fullList ? '使用推薦選單' : '查看完整清單'}
      </button>}
      {fullList && ranking.sortControl}
      <small>{data.data_sources.join(' / ')}　快照 {time(data.generated_at)}</small>
    </div>
    {!parking_lots.length && <p>目前沒有停車場資料。</p>}
    {!fullList && shown && <div className="ranking-picker">
      <b id="ranking-picker-title">推薦停車場</b>
      <div className="ranking-picker-options" role="group" aria-labelledby="ranking-picker-title">
        {rankedLots.map(lot=>{
          const row = ranking.byUid.get(lot.parking_uid)!
          const title = row.rank == null ? (row.eligible ? '無法排名' : '不參與排名') : `第 ${row.rank} 名 · ${row.total_score?.toFixed(2)} 分`
          return <div className="ranking-picker-row" key={lot.parking_uid}>
            <button type="button" aria-pressed={shown.parking_uid===lot.parking_uid}
              onClick={()=>{setFocus(null);setSelected(lot.parking_uid)}}>{title}｜{lot.parking_name}</button>
            <ParkingNavigation lot={lot}/>
          </div>
        })}
      </div>
    </div>}
    <section>{(fullList ? ranking.displayed : shown ? [shown] : []).map(lot => <ParkingCard key={lot.parking_uid} lot={lot}
      selected={selected === lot.parking_uid} onSelect={() => {
        setSelected(lot.parking_uid)
        setFocus({...lot})
        frame.current?.scrollIntoView({block:'center'})
      }}/>)}</section>
  </main></DistanceContext.Provider></FeeContext.Provider></RecommendationContext.Provider>
}
