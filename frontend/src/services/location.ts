import { validPoint, type Point } from './distance'

export type Fix = Point & { accuracy: number; timestamp: number }
type Failure = 'denied' | 'unavailable' | 'timeout' | 'unsupported' | 'insecure'
export type LocationState =
  | { status: 'idle' | 'locating' | Failure; fix?: undefined }
  | { status: 'retrying'; fix?: undefined }
  | { status: 'success'; fix: Fix }

export function createTracker(publish: (state: LocationState) => void) {
  let active: { api: Geolocation; id?: number } | undefined
  function dispose() {
    const session = active
    active = undefined
    if (session?.id !== undefined) session.api.clearWatch(session.id)
  }
  function start(secure: boolean, api?: Geolocation) {
    if (active) return
    if (!secure) return publish({status:'insecure'})
    if (!api?.watchPosition || !api.clearWatch) return publish({status:'unsupported'})
    const session = { api }
    active = session
    let received = false
    function fail(status: Failure) {
      if (active !== session) return
      dispose()
      publish({status})
    }
    publish({status:'locating'})
    try {
      // The first watch callback provides the initial fix too.
      const id = api.watchPosition(({coords, timestamp}) => {
        if (active !== session) return
        const { latitude, longitude, accuracy } = coords
        if (!validPoint(coords) || !Number.isFinite(accuracy) || accuracy < 0 ||
            !Number.isFinite(timestamp)) return fail('unavailable')
        received = true
        publish({status:'success', fix:{latitude, longitude, accuracy, timestamp}})
      }, e => {
        if (active !== session) return
        // A provider switch can briefly interrupt an established watch.
        if (received && e.code === 2) publish({status:'retrying'})
        else fail(e.code === 1 ? 'denied' : e.code === 3 ? 'timeout' : 'unavailable')
      },
      { enableHighAccuracy:true, timeout:15000, maximumAge:0 })
      if (active === session) active.id = id
      else api.clearWatch(id)
    } catch {
      fail('unavailable')
    }
  }
  return { start, dispose, stop() { dispose(); publish({status:'idle'}) } }
}
