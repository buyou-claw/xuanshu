/**
 * 从 xuanshu-server stdout 中识别就绪地址（不猜测端口，只认显式回环 http URL）。
 */
const SERVER_READY_RE = /^\[xuanshu-server\]\s+已就绪：(http:\/\/(?:127\.0\.0\.1|localhost):\d+)\b/
const DEFAULT_MAX_LINE_LENGTH = 16 * 1024

export function parseServerReadyUrl(line) {
  if (typeof line !== 'string') return null
  const trimmed = line.replace(/\r$/u, '').trim()
  if (!trimmed) return null
  const match = SERVER_READY_RE.exec(trimmed)
  if (!match) return null
  try {
    const u = new URL(match[1])
    if (u.protocol !== 'http:') return null
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return null
    return `${u.protocol}//${u.host}`
  } catch {
    return null
  }
}

export function createLineScanner({ maxLineLength = DEFAULT_MAX_LINE_LENGTH } = {}) {
  let buffer = ''
  let truncated = false
  const limit = Number.isFinite(maxLineLength) && maxLineLength > 0 ? maxLineLength : DEFAULT_MAX_LINE_LENGTH

  return {
    push(chunk) {
      if (chunk === undefined || chunk === null) return []
      buffer += String(chunk)
      const lines = []
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        let line = buffer.slice(0, idx)
        if (truncated) {
          line = `${line.slice(0, Math.max(0, limit - 1))}…`
          truncated = false
        }
        lines.push(line)
        buffer = buffer.slice(idx + 1)
        idx = buffer.indexOf('\n')
      }
      if (buffer.length > limit) {
        buffer = buffer.slice(0, limit)
        truncated = true
      }
      return lines
    },
    flush() {
      if (!buffer) return []
      const line = truncated ? `${buffer.slice(0, Math.max(0, limit - 1))}…` : buffer
      buffer = ''
      truncated = false
      return [line]
    },
  }
}
