export function normalizeFee(raw: string | null) {
  return (raw ?? '').normalize('NFKC')
    .replace(/\s+/gu,'')
    .replace(/(\d),(?=\d{3}(?:,\d{3})*元)/g,'$1')
    .replace(/元\/(?:小)?時/g,'元/時')
    .replace(/每小時(\d+)元/g,'$1元/時')
    .replace(/[。；;]/g,'.')
}
