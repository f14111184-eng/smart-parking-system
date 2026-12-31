import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer, useMap } from 'react-leaflet'
import { mapModel } from '../services/mapModel'
import type { ParkingSnapshot, ParkingLot } from '../types/parking'
import { LotDetails } from './ParkingList'
import { ParkingNavigation } from './ParkingNavigation'

import type { Fix } from '../services/location'

function UserPosition({fix}: {fix: Fix}) {
  const map = useMap()
  const point: [number, number] = [fix.latitude, fix.longitude]
  return <>
    <Circle center={point} radius={fix.accuracy} interactive={false}
      className="gps-accuracy" pathOptions={{color:'#215bdd',weight:1,fillOpacity:0.14}}/>
    <CircleMarker center={point} radius={8} interactive={false}
      className="gps-point" pathOptions={{color:'white',weight:3,fillColor:'#215bdd',fillOpacity:1}}/>
    <button type="button" className="recenter" onClick={e => {
      e.stopPropagation()
      map.closePopup()
      map.setView(point, Math.max(16, map.getZoom()), {animate:false})
    }}>定位至我的位置</button>
  </>
}

type Props = {
  fix?: Fix
  data: ParkingSnapshot
  focus: ParkingLot | null
  selected?: string | null
  onSelect: (id: string) => void
  sourceLabel?: string
}

function Layers({data, focus, selected, onSelect, sourceLabel}: Props) {
  const map = useMap()
  const pins = useRef(new Map<string,L.Marker>())
  const initialData = useRef(data)
  const {center, radius, lots} = mapModel(data)
  useEffect(() => {
    const {center, radius, lots} = mapModel(initialData.current)
    const origin = L.latLng(center)
    const bounds = origin.toBounds(2 * radius)
    for (const lot of lots) {
      const dy = Math.abs(lot.latitude - origin.lat)
      const dx = Math.abs(lot.longitude - origin.lng)
      bounds.extend([origin.lat + dy, origin.lng + dx])
      bounds.extend([origin.lat - dy, origin.lng - dx])
    }
    map.invalidateSize({pan:false})
    map.setView(center, map.getBoundsZoom(bounds, false, L.point(86,86)), {animate:false})
    const observer = new ResizeObserver(()=>map.invalidateSize({pan:false}))
    observer.observe(map.getContainer())
    return () => observer.disconnect()
  }, [map])

  useEffect(() => {
    for (const [uid, pin] of pins.current) {
      if (uid !== selected && pin.isPopupOpen()) pin.closePopup()
    }
  }, [selected])

  useEffect(() => {
    if (!focus) return
    const pin = pins.current.get(focus.parking_uid)
    if (!pin) return
    map.setView(pin.getLatLng(), Math.max(16,map.getZoom()), {animate:false})
    pin.openPopup()
  }, [map, focus])

  return <>
    <Circle center={center} radius={radius} interactive={false}
      pathOptions={{color:'#087875',weight:2,dashArray:'6 5',fillOpacity:0.07}}/>
    <CircleMarker center={center} radius={7} interactive={false}
      pathOptions={{color:'white',weight:3,fillColor:'#b04b14',fillOpacity:1}}/>
    {lots.map(lot => {
      const id = lot.parking_uid
      const point = L.latLng(lot.latitude, lot.longitude)
      // Offset the label toward the outside of a close pair, keeping its tip on the point.
      const near = lots.find(other => other !== lot && point.distanceTo([other.latitude,other.longitude]) < 200)
      const offset = near ? (near.longitude > lot.longitude ? -16 : 16) : 0
      const icon = L.divIcon({ className:'parking-pin', iconSize:[30,30],
        iconAnchor:[15-offset,35], popupAnchor:[offset,-34],
        html:'<span>P</span><i style="left:' + (12-offset) + 'px"></i>' })
      return <Marker key={id} position={point} icon={icon} title={lot.parking_name}
        ref={pin => { if (pin) pins.current.set(id,pin); else pins.current.delete(id) }}
        eventHandlers={{ click: () => onSelect(id) }}>
        <Popup minWidth={200} maxWidth={Math.min(320,map.getSize().x - 68)} maxHeight={225}
          autoPanPaddingTopLeft={[5,84]}>
          <div className="popup-info"><b>{sourceLabel??'離線測試 · 非即時資料'}</b>
            <ParkingNavigation lot={lot}/>
            <LotDetails lot={lot}/>
          </div>
        </Popup>
      </Marker>
    })}
  </>
}

export default function ParkingMap(props: Props) {
  const [failed,setFailed] = useState(false)
  return <div className="map-frame" aria-label="停車場地圖">
    <MapContainer center={mapModel(props.data).center} zoom={13} zoomSnap={0.25}
      scrollWheelZoom={false} className="parking-map">
      <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        eventHandlers={{tileerror: () => setFailed(true)}}/>
      <Layers {...props}/>
      {props.fix && <UserPosition fix={props.fix}/>}
    </MapContainer>
    <div className="legend"><b>P</b> 停車場　<span>●</span> 資料中心　<span>┄</span> 覆蓋範圍{props.fix && <span className="gps-key">　● 我的位置與精度圈</span>}</div>
    {failed && <small role="status">部分底圖載入失敗，仍可使用標記與下方清單。</small>}
  </div>
}
