/**
 * 玄枢 v2 本地 HTTP 服务（node:http 零重依赖，默认仅绑定 127.0.0.1）。
 *
 * 启动顺序硬门：
 *   1. 解析并校验隔离 home —— 指向真实 ~/.dsh 立即抛 HomeIsolationError，不建任何目录或文件；
 *   2. 创建 <dataDir> 与可读子目录（pu / cang / digao / bazi / skills）；
 *   3. 幂等初始化嵌入式 SQLite（schema_migrations + FTS5）；
 *   4. 挂载 /api/health、/api/meta 与可选的静态前端产物（SPA 回落 + 路径穿越拦截）。
 */
import http from 'node:http'
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import {
  APP_ID,
  APP_NAME,
  APP_VERSION,
  DATA_SUBDIRS,
  DEFAULT_HOST,
  DEFAULT_SERVER_PORT,
  HOROSA_PORT,
  NAV_ITEMS,
  openXuanshuDb,
  resolveDataDir,
  resolveXuanshuHome,
} from '@xuanshu/core'

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

function safeStaticPath(distDir, rawPathname) {
  let decoded
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return { status: 400 }
  }
  const normalizedRoot = resolve(distDir)
  const relativePath = decoded.replace(/^\/+/, '')
  const candidate = resolve(normalizedRoot, relativePath)
  const prefix = normalizedRoot.endsWith(sep) ? normalizedRoot : normalizedRoot + sep
  if (candidate !== normalizedRoot && !candidate.startsWith(prefix)) {
    return { status: 403 }
  }
  return { status: 200, path: candidate }
}

/**
 * 创建并启动玄枢 v2 本地服务。
 */
export async function createXuanshuServer({
  home: explicitHome,
  host = DEFAULT_HOST,
  port = DEFAULT_SERVER_PORT,
  dev = false,
  webDistDir,
  env = process.env,
  homedirPath,
  realHome,
} = {}) {
  // 1. 隔离 home 硬门（先于任何磁盘写入）
  const resolved = resolveXuanshuHome({ explicitHome, env, homedirPath, realHome })
  const dataDir = resolveDataDir({ home: resolved.home, env, homedirPath, realHome })

  // 2. 建立可读文件目录
  mkdirSync(dataDir, { recursive: true })
  for (const subdir of DATA_SUBDIRS) {
    mkdirSync(join(dataDir, subdir), { recursive: true })
  }

  // 3. 幂等初始化 SQLite
  const dbPath = join(dataDir, 'xuanshu.db')
  const dbHandle = openXuanshuDb({ dbPath })

  const startedAt = new Date().toISOString()

  const server = http.createServer((req, res) => {
    const method = req.method || 'GET'
    const url = new URL(req.url || '/', `http://${host}:${port}`)
    const pathname = url.pathname

    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        app: APP_ID,
        name: APP_NAME,
        version: APP_VERSION,
        mode: dev ? 'dev' : 'prod',
        home: resolved.home,
        homeSource: resolved.source,
        dataDir,
        dbPath,
        schemaVersion: dbHandle.schemaVersion,
        ftsEnabled: dbHandle.ftsEnabled,
        isolatedFromDsh: true,
        horosaPort: HOROSA_PORT,
        startedAt,
        timestamp: new Date().toISOString(),
      })
    }

    if (pathname === '/api/meta' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        app: APP_ID,
        name: APP_NAME,
        version: APP_VERSION,
        mode: dev ? 'dev' : 'prod',
        navItems: NAV_ITEMS,
        slots: {
          models: 'T02',
          horosa: 'T03',
          cang: 'T04',
          pu: 'T05',
          consult: 'T06',
          shijiDigao: 'T07',
          mounts: 'T08',
          bestOf: 'T09',
          sediment: 'T10',
          touch: 'T11',
          backupDesktop: 'T12',
          workshop: 'T13',
        },
      })
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, {
        ok: false,
        error: 'NOT_FOUND',
        message: `未找到接口：${method} ${pathname}`,
      })
    }

    if (webDistDir && existsSync(webDistDir)) {
      const checked = safeStaticPath(webDistDir, pathname)
      if (checked.status === 403) {
        return sendJson(res, 403, { ok: false, error: 'FORBIDDEN', message: '拒绝越界路径访问。' })
      }
      if (checked.status === 400) {
        return sendJson(res, 400, { ok: false, error: 'BAD_REQUEST', message: '无效的路径编码。' })
      }

      let filePath = checked.path
      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        if (extname(pathname) !== '') {
          return sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: '静态资源不存在。' })
        }
        filePath = join(resolve(webDistDir), 'index.html')
      }

      if (existsSync(filePath)) {
        const mime = MIME_TYPES[extname(filePath).toLowerCase()] || 'application/octet-stream'
        res.writeHead(200, { 'content-type': mime })
        res.end(readFileSync(filePath))
        return
      }
    }

    sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: '玄枢 v2 前端产物未构建或未指定静态目录。' })
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(port, host, () => {
      server.removeListener('error', rejectListen)
      resolveListen()
    })
  })

  const address = server.address()
  const actualPort = typeof address === 'object' && address ? address.port : port
  const baseUrl = `http://${host}:${actualPort}`

  let closed = false
  return {
    host,
    port: actualPort,
    url: baseUrl,
    home: resolved.home,
    dataDir,
    dbPath,
    schemaVersion: dbHandle.schemaVersion,
    ftsEnabled: dbHandle.ftsEnabled,
    async close() {
      if (closed) return
      closed = true
      await new Promise((resolveClose) => server.close(() => resolveClose()))
      dbHandle.close()
    },
  }
}
