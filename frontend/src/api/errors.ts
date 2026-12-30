import type { ApiFailure } from './types'

export function httpFailure(status:number):ApiFailure {
  const code = status>=500 && status<600 ? 'http_5xx' :
    status>=400 && status<500 ? 'http_4xx' : 'http_status'
  return {code,http_status:status,message:`API 回傳 HTTP ${status}`}
}
