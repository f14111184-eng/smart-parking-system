import { z } from 'zod'
import { appConfig } from '../config/appConfig'
import { assessAvailability } from '../services/availability'

const text = z.string().refine(s => !/^(null|none)?$/i.test(s.trim()), '缺少有效文字')
const latitude = z.number().min(-90).max(90)
const longitude = z.number().min(-180).max(180)
const count = z.int().nonnegative()
const timestamp = z.iso.datetime({ offset: true })
const lot = z.object({
  parking_uid: text.refine(id => id === id.trim()),
  parking_name: text,
  parking_type: text,
  address: text,
  phone: text.nullish(),
  latitude, longitude,
  coordinate_valid: z.literal(true),
  regular_car_spaces: count.nullable(),
  total_car_spaces: count.nullable(),
  available_spaces: z.union([count, z.literal(-1), z.null()])
    .transform(n => n === -1 ? null : n),
  availability_type: text,
  data_status: text,
  tdx_carpark_id: text,
  data_collect_time: timestamp.nullable(),
  source_update_time: z.string().nullable().optional(),
  source_update_interval: z.int().nullable().optional(),
  basic_data_fetched_at: timestamp.nullish(),
  basic_data_normalized_at: timestamp.nullish(),
  charge_fee_raw: z.string().nullable(),
  charge_time: z.string().nullable(),
  distance_to_ncku_m: z.number().nonnegative(),
  source: z.object({ basic_data: z.literal('SOA'), availability: z.literal('TDX') }),
  basic_data_updated_at: z.iso.datetime({ local: true, offset: true }).nullable(),
}).transform(row => {
  const availability = assessAvailability(row)
  return { ...row, availability, vehicleTypeConfirmed: availability.kind === 'car' }
})

export const snapshotSchema = z.object({
  schema_version: z.literal(appConfig.schemaVersion),
  generated_at: timestamp,
  availability_fetched_at: timestamp.nullish(),
  availability_status: text.nullish(),
  availability_source_update_time: z.string().nullish(),
  availability_source_update_interval: z.int().nullish(),
  area: z.object({
    name: text, center_latitude: latitude, center_longitude: longitude,
    search_radius_m: z.number().positive(),
  }),
  parking_count: count,
  data_sources: z.array(text).refine(a => a.includes('SOA') && a.includes('TDX')),
  parking_lots: z.array(lot),
}).superRefine(({ parking_count, parking_lots }, ctx) => {
  if (parking_count !== parking_lots.length)
    ctx.addIssue({ code: 'custom', path: ['parking_count'], message: '筆數不符' })
  const ids = new Set<string>()
  parking_lots.forEach(({ parking_uid }, i) => {
    if (ids.has(parking_uid))
      ctx.addIssue({ code: 'custom', path: ['parking_lots', i, 'parking_uid'], message: 'UID 重複' })
    ids.add(parking_uid)
  })
})

export function parseParking(input: unknown) {
  return snapshotSchema.safeParse(input)
}
