/**
 * 将 ISO UTC 时间戳格式化为本地简洁时间（YYYY-MM-DD HH:mm），非 ISO 字符串原样返回。
 */
export function formatLocalTime(value?: string | null): string {
  if (!value) return '—'
  const s = String(value).trim()
  if (!s) return '—'
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return s
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s.slice(0, 16).replace('T', ' ')
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 格式化经纬度文本，严格区分东西经（E/W）与南北纬（N/S）。
 */
export function formatManualCoordLabel(lon: number | string, lat: number | string): string {
  const parsedLon = Number(lon)
  const parsedLat = Number(lat)
  if (!Number.isFinite(parsedLon) || !Number.isFinite(parsedLat)) {
    return `${String(lon).trim()}°, ${String(lat).trim()}°`
  }
  const lonLabel = `${Math.abs(parsedLon).toFixed(2)}°${parsedLon >= 0 ? 'E' : 'W'}`
  const latLabel = `${Math.abs(parsedLat).toFixed(2)}°${parsedLat >= 0 ? 'N' : 'S'}`
  return `${lonLabel}, ${latLabel}`
}
