import { z } from 'zod'

const iso = z.iso.datetime({offset:true})
export function instant(value:string) {
  // Reject normalized invalid dates, sub-millisecond loss and ambiguous offsets.
  value = value.replace(/(T\d{2}:\d{2})(?=Z|[+-])/, '$1:00')
  if (value.startsWith('0000') || !iso.safeParse(value).success || /\.\d{4}|-00:00$/.test(value)) return NaN
  const offset = value.match(/[+-](\d\d):(\d\d)$/)
  if (offset && (+offset[1] > 14 || +offset[2] > 59 || (+offset[1] === 14 && +offset[2]))) return NaN
  return Date.parse(value)
}

const taipei = new Intl.DateTimeFormat('en-GB', {
  timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
})
export function local(ms:number) {
  const parts = Object.fromEntries(taipei.formatToParts(ms).map(p=>[p.type, p.value]))
  const date = new Date(0)
  date.setUTCFullYear(+parts.year, +parts.month-1, +parts.day)
  return {day:date.getTime()/86400000,
    midnight:parts.hour+parts.minute+parts.second === '000000' && ms%1000 === 0}
}
