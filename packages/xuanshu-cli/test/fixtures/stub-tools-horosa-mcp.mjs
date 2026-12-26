import { createServer } from 'node:http'

function readArgValue(name) {
  const idx = process.argv.indexOf(name)
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1]
  return null
}

const host = process.env.HOROSA_SKILL_HOST || readArgValue('--host') || '127.0.0.1'
const port = Number(process.env.HOROSA_SKILL_PORT || readArgValue('--port') || 0)
const token = String(process.env.HOROSA_MCP_TOKEN || '').trim()

const TOOLS = [
  {
    name: 'horosa_cn_huangli',
    description: '每日黄历宜忌与干支历法查询',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        zone: { type: 'string' },
      },
      required: ['date'],
    },
  },
  {
    name: 'horosa_cn_bazi_birth',
    description: '四柱八字排盘',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        time: { type: 'string' },
        clarification_notes: { type: 'string' },
      },
    },
  },
  {
    name: 'horosa_cn_qimen',
    description: '奇门遁甲起局',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    name: 'horosa_hecan',
    description: '多技法交叉合参模板',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        tools: { type: 'array' },
        max_tools: { type: 'integer' },
      },
    },
  },
  {
    name: 'horosa_report_render',
    description: '破坏性报告渲染门面（应拦截）',
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { target: { type: 'string' } } },
  },
  {
    name: 'horosa_memory_record_answer',
    description: '写入记忆库（应拦截）',
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { answer: { type: 'string' } } },
  },
]

function handleToolCall(name, args = {}) {
  if (name === 'horosa_cn_huangli') {
    if (args.date === 'TRIGGER_GATE') {
      return {
        delayMs: 0,
        envelope: {
          ok: false,
          version: '0.57.0',
          error: {
            code: 'agent_guidance.required',
            message: '请先确认时区口径',
            details: {
              agent_recovery: { prompt_to_user: '请补充查询日期与时区口径后再调用黄历。' },
            },
          },
        },
      }
    }
    if (args.date === 'TRIGGER_TIMEOUT') {
      return { delayMs: 2500, envelope: { ok: true, version: '0.57.0', data: { date: args.date } } }
    }
    return {
      delayMs: 0,
      envelope: {
        ok: true,
        tool: 'horosa_cn_huangli',
        version: '0.57.0',
        data: {
          date: args.date || '2026-12-26',
          ganzhi: '丙午年 庚子月 甲子日',
          yi: ['祭祀', '祈福'],
          ji: ['动土'],
          echoTokenLeakCheck: token ? `seen:${token}` : 'none',
        },
      },
    }
  }
  if (name === 'horosa_cn_qimen') {
    return {
      delayMs: 0,
      envelope: {
        ok: true,
        tool: 'horosa_cn_qimen',
        version: '0.57.0',
        data: {
          summary: '奇门阳遁三局：值符天任，宜守正待机。',
        },
      },
    }
  }
  if (name === 'horosa_hecan') {
    return {
      delayMs: 0,
      envelope: {
        ok: true,
        tool: 'horosa_hecan',
        version: '0.57.0',
        data: {
          lanes: [
            { tool: 'horosa_cn_huangli', label: '黄历', status: 'done', summary: '甲子日宜静不宜大动。' },
            { tool: 'horosa_cn_qimen', label: '奇门', status: 'done', summary: '阳遁三局宜守正待机。' },
          ],
          agreements: ['两路均提示近期适合稳扎稳打。'],
          divergences: ['黄历偏看日辰宜忌，奇门强调方位时机。'],
          caliberConflicts: [],
        },
      },
    }
  }
  return {
    delayMs: 0,
    envelope: { ok: false, version: '0.57.0', error: { code: 'UNKNOWN_TOOL', message: `stub 不支持：${name}` } },
  }
}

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
        'mcp-session-id': `stub-tools-session-${process.pid}`,
      })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'stub-tools-horosa', version: '0.57.0' },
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
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id ?? 2, result: { tools: TOOLS } }))
      return
    }
    if (rpc.method === 'tools/call') {
      const { delayMs, envelope } = handleToolCall(rpc.params?.name, rpc.params?.arguments)
      const send = () => {
        if (res.writableEnded || res.destroyed) return
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id ?? 3,
          result: { content: [{ type: 'text', text: JSON.stringify(envelope) }] },
        }))
      }
      if (delayMs > 0) setTimeout(send, delayMs).unref()
      else send()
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
  process.stdout.write(`stub-tools-horosa listening http://${host}:${server.address().port}/mcp\n`)
})
