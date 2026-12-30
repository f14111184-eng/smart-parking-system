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
  const allowMock=import.meta.env.DEV
  const allowRemote=import.meta.env.DEV && import.meta.env.VITE_REMOTE_PROXY_READY==='true'
  const config=resolveDataConfig(search,{allowMock,allowRemote,baseUrl:import.meta.env.VITE_API_BASE_URL,
    remoteOrigin:window.location.origin,remoteRefresh:import.meta.env.VITE_REMOTE_REFRESH_READY==='true'})
  const source=config.requested_source.replace('local_','').replace('_api','')
  return <ParkingData key={JSON.stringify(config)} config={config}>
    {allowMock && <label>切換資料來源 <select value={source} onChange={event=>{
      const next=new URL(window.location.href)
      next.searchParams.delete('snapshot')
      next.searchParams.set('source',event.target.value)
      window.history.pushState(null,'',next)
      setSearch(next.search)
    }}>
      <option value="sample">新版歷史快照</option>
      <option value="legacy">舊版歷史快照</option>
      <option value="mock">Mock API</option>
      {(allowRemote||source==='remote') && <option value="remote">正式後端 API</option>}
    </select></label>}
  </ParkingData>
}

createRoot(document.getElementById('root')!).render(<App/>)
