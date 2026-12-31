import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ParkingData } from './components/ParkingData'
import { resolveDataConfig } from './services/parkingDataController'
import './style.css'

function App(){
  const [search,setSearch]=useState(window.location.search)
  useEffect(()=>{
    const update=()=>setSearch(window.location.search)
    window.addEventListener('popstate',update)
    return ()=>window.removeEventListener('popstate',update)
  },[])
  const allowMock=import.meta.env.DEV || ['127.0.0.1','localhost','[::1]'].includes(window.location.hostname)
  const allowRemote=!import.meta.env.DEV || import.meta.env.VITE_REMOTE_PROXY_READY==='true'
  const config=resolveDataConfig(search,{allowMock,allowRemote,defaultRemote:true,baseUrl:import.meta.env.VITE_API_BASE_URL,
    remoteOrigin:window.location.origin,remoteRefresh:import.meta.env.DEV && import.meta.env.VITE_REMOTE_REFRESH_READY==='true'})
  function selectSource(source:'remote'|'mock') {
    const next=new URL(window.location.href)
    next.searchParams.delete('snapshot')
    next.searchParams.set('source',source)
    if(next.search===search) return
    window.history.pushState(null,'',next)
    setSearch(next.search)
  }
  return <ParkingData key={JSON.stringify(config)} config={config}>
    <div className="source-switch" role="group" aria-label="切換資料來源">
      <button type="button" aria-pressed={config.requested_source==='remote_api'}
        onClick={()=>selectSource('remote')}>即時停車資訊</button>
      <button type="button" aria-pressed={config.requested_source==='mock_api'} disabled={!allowMock}
        onClick={()=>selectSource('mock')}>展示模式</button>
    </div>
  </ParkingData>
}

createRoot(document.getElementById('root')!).render(<App/>)
