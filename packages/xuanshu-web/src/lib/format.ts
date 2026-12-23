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
