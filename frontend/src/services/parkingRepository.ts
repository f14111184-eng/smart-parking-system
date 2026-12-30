import legacy from '../parking_live.json'
import sample from '../parking_sample.json'
import { parseParking } from '../adapters/parkingAdapter'

export function loadParking(source: 'sample' | 'legacy' = 'sample') {
  return parseParking(source === 'legacy' ? legacy : sample)
}
