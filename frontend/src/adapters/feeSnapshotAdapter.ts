import { z } from 'zod'
import { draftSchema } from '../fee/schema'
import type { ApiFailure } from '../api/types'

export const feeSnapshotVersion='fee-snapshot-0.1-draft'
const schema=z.strictObject({
  schema_version:z.literal(feeSnapshotVersion),
  generated_at:z.iso.datetime({offset:true}),
  fees:draftSchema,
})
export type FeeSnapshot=z.output<typeof schema>
export function parseFeeSnapshot(input:unknown):{ok:true;data:FeeSnapshot}|{ok:false;error:ApiFailure}{
  if(input && typeof input==='object' && 'schema_version' in input &&
    typeof input.schema_version==='string' && input.schema_version.trim() && input.schema_version!==feeSnapshotVersion){
    return {ok:false,error:{code:'unsupported_version',message:'不支援的 FeeData 快照版本'}}
  }
  const parsed=schema.safeParse(input)
  return parsed.success?{ok:true,data:parsed.data}:{ok:false,error:{
    code:'schema_validation',message:'FeeData 快照驗證失敗',
    issues:parsed.error.issues.map(i=>({path:i.path.join('.'),message:i.message})),
  }}
}
