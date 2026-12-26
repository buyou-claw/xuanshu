import { createServer } from 'node:http'

function readArgValue(name) {
  const idx = process.argv.indexOf(name)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return null
}

const host = process.env.HOROSA_SKILL_HOST || readArgValue('--host') || '127.0.0.1'
const port = Number(process.env.HOROSA_SKILL_PORT || readArgValue('--port') || 0)
const token = String(process.env.HOROSA_MCP_TOKEN || '').trim()

const server = createServer((req, res) => {
  if (token && req.headers.authorization !== `Bearer ${token}`) {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'unauthorized' }))
    return
  }

  if (req.url !== '/mcp') {
    res.writeHead(404)
    res.end('not found')
    return
  }

  if (req.method === 'GET') {
    res.writeHead(405, { allow: 'POST' })
    res.end()
    return
  }

  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'GET, POST' })
    res.end()
    return
  }

  let body = ''
  req.setEncoding('utf8')
  req.on('data', (chunk) => { body += chunk })
  req.on('end', () => {
    let rpc = null
    try { rpc = JSON.parse(body) } catch { /* ignore */ }
    if (!rpc || typeof rpc !== 'object') {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'parse error' } }))
      return
    }
    if (rpc.method === 'initialize') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'mcp-session-id': `stub-session-${process.pid}`,
      })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'stub-horosa', version: '0.57.0-stub' },
        },
      }))
      return
    }
    if (rpc.method === 'notifications/initialized') {
      res.writeHead(202)
      res.end()
      return
    }
    if (rpc.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? 2,
        result: {
          tools: [
            {
              name: 'horosa_cn_huangli',
              description: 'stub huangli',
              inputSchema: { type: 'object', properties: {} },
              annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
            },
          ],
        },
      }))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id ?? null, error: { code: -32601, message: 'method not found' } }))
  })
})

function shutdown() {
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 500).unref()
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)

server.listen(port, host, () => {
  process.stdout.write(`stub-horosa listening http://${host}:${server.address().port}/mcp\n`)
})
