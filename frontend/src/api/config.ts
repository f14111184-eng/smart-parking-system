export const defaultTimeoutMs = 10_000

export function normalizeBaseUrl(value: string | undefined): string {
  const raw=value?.trim() ?? ''
  if (!/^https?:\/\//i.test(raw) || /[?#\\]/.test(raw)) {
    throw new TypeError('VITE_API_BASE_URL 必須為 HTTP 或 HTTPS URL，且不含查詢或片段')
  }
  const url=new URL(raw)
  if (url.username || url.password) throw new TypeError('API Base URL 不可包含帳密')
  return url.href.replace(/\/+$/,'')
}

export function configuredBaseUrl(value = import.meta.env?.VITE_API_BASE_URL): string {
  return normalizeBaseUrl(value)
}
