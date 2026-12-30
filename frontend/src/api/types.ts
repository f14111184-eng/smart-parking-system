export type RequestTiming = { started_at:string; completed_at:string }
export type ApiErrorCode = 'network'|'timeout'|'cancelled'|'http_4xx'|'http_5xx'|
  'http_status'|'non_json'|'invalid_json'|'schema_validation'|'unsupported_version'|'publication_rejected'
export type ApiFailure = {
  code:ApiErrorCode
  message:string
  http_status?:number
  issues?:{path:string;message:string}[]
}
export type ApiResult =
  | {ok:true; body:unknown; timing:RequestTiming}
  | {ok:false; error:ApiFailure; timing:RequestTiming}
export type ParkingApiClient = {getParking(signal?:AbortSignal):Promise<ApiResult>}
