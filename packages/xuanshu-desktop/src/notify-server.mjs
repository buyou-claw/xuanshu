/**
 * 桌面壳回环通知端点：仅监听 127.0.0.1，Bearer 定长鉴权，点击默认导航回「今日」（/）。
 */
import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

const NOTIFY_PATH = '/v1/notify'
const MAX_BODY_BYTES = 64 * 1024

function tokenMatches(header, token) {
  if (typeof header !== 'string' || typeof token !== 'string' || !token) return false
  const m = /^Bearer\s+(.+)$/iu.exec(header.trim())
  if (!m) return false
  const a = Buffer.from(m[1], 'utf8')
  const b = Buffer.from(token, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

function sendJson(res, status, body) {
  if (res.headersSent) return
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

export function createDesktopNotifyServer({
  token,
  showNotification,
  onNavigateToday = () => {},
  host = '127.0.0.1',
  port = 0,
} = {}) {
  if (typeof token !== 'string' || !token.trim()) throw new Error('通知端点需要非空 Bearer 令牌')
  if (typeof showNotification !== 'function') throw new Error('通知端点需要 showNotification 适配器')
  if (host !== '127.0.0.1' && host !== 'localhost') throw new Error('通知端点仅允许绑定本机回环地址')

  const server = createServer((req, res) => {
    let pathname = '/'
    try { pathname = new URL(req.url ?? '/', `http://${host}`).pathname } catch { /* ignore */ }
    if (pathname !== NOTIFY_PATH) {
      sendJson(res, 404, { ok: false, error: 'not-found' })
      req.resume()
      return
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
      req.resume()
      return
    }
    if (!tokenMatches(req.headers.authorization, token)) {
      sendJson(res, 401, { ok: false, error: 'unauthorized' })
      req.resume()
      return
    }
    const chunks = []
    let bytes = 0
    let done = false
    req.on('data', (chunk) => {
      if (done) return
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        done = true
        sendJson(res, 400, { ok: false, error: 'payload-too-large' })
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      let payload
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {
        sendJson(res, 400, { ok: false, error: 'invalid-json' })
        return
      }
      const title = typeof payload?.title === 'string' ? payload.title.trim() : ''
      if (!title) {
        sendJson(res, 400, { ok: false, error: 'missing-title' })
        return
      }
      const normalized = {
        title: title.slice(0, 120),
        body: typeof payload?.body === 'string' ? payload.body.slice(0, 400) : '',
        targetRoute: '/',
      }
      try {
        const result = showNotification(normalized, { onClick: () => onNavigateToday(normalized) })
        if (result?.shown === true) {
          sendJson(res, 200, { ok: true, delivered: true })
        } else {
          sendJson(res, 200, { ok: true, delivered: false, reason: result?.reason || 'failed' })
        }
      } catch (err) {
        sendJson(res, 200, { ok: true, delivered: false, reason: 'failed', detail: err instanceof Error ? err.message : String(err) })
      }
    })
  })

  return {
    listen() {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          const addr = server.address()
          const actualPort = typeof addr === 'object' && addr ? addr.port : port
          resolve({ url: `http://${host}:${actualPort}`, port: actualPort })
        })
      })
    },
    close() {
      return new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      })
    },
  }
}
