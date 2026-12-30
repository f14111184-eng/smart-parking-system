import type { FeeSnapshot } from '../adapters/feeSnapshotAdapter'

export function canonicalFeeContent(value:unknown):string {
  if(Array.isArray(value)) return '['+value.map(canonicalFeeContent).join(',')+']'
  if(value!==null && typeof value==='object'){
    const fields=Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0)
    return '{'+fields.map(([key,item])=>JSON.stringify(key)+':'+canonicalFeeContent(item)).join(',')+'}'
  }
  return JSON.stringify(value)
}

export function feeContent(snapshot:FeeSnapshot){
  return canonicalFeeContent(snapshot.fees.map(canonicalFeeContent).sort())
}

// Only use metadata verified against an agreed publisher contract.
export type TrustedPublication={publisher:string;sequence:number}
export function decideFeeSnapshot(previous:FeeSnapshot|null,incoming:FeeSnapshot,
  previousVersion?:TrustedPublication,incomingVersion?:TrustedPublication){
  const sameContent=previous!==null && feeContent(previous)===feeContent(incoming)
  const content=!previous?'first':!sameContent?'changed':
    previous.generated_at===incoming.generated_at?'identical':'regenerated'
  const comparable=previousVersion && incomingVersion && previousVersion.publisher!=='' &&
    previousVersion.publisher===incomingVersion.publisher &&
    [previousVersion.sequence,incomingVersion.sequence].every(n=>Number.isSafeInteger(n)&&n>=0)
  const order=!comparable?'unconfirmed':incomingVersion.sequence<previousVersion.sequence?'older':
    incomingVersion.sequence>previousVersion.sequence?'newer':sameContent?'same':'conflict'
  return {content,order,accept:order!=='older'&&order!=='conflict'} as const
}
