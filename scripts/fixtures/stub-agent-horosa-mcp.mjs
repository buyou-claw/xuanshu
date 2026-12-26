/**
 * Combined offline loopback MCP stub for `scripts/verify-agent-cli.mjs`.
 *
 * Covers every tool exercised by the end-to-end Agent CLI journey:
 *   - Read-only: `horosa_cn_bazi_birth`, `horosa_astro_relative`, `horosa_cn_huangli`, `horosa_cn_qimen`
 *   - Blocked (destructive/write): `horosa_report_render`, `horosa_memory_record_answer`
 *
 * Supports optional `HOROSA_MCP_TOKEN` Bearer auth checks and never echoes the token.
 */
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
    name: 'horosa_cn_bazi_birth',
    description: '四柱八字排盘',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { date: { type: 'string' }, time: { type: 'string' } } },
  },
  {
    name: 'horosa_astro_relative',
    description: '双人关系盘与合盘对照',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { inner: { type: 'object' }, outer: { type: 'object' } } },
  },
  {
    name: 'horosa_cn_huangli',
    description: '每日黄历宜忌与干支历法查询',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { date: { type: 'string' }, zone: { type: 'string' } }, required: ['date'] },
  },
  {
    name: 'horosa_cn_qimen',
    description: '奇门遁甲起局',
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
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

const SAMPLE_BY_DATE = {
  '1994-05-18': {
    trueSolar: '1994-05-18 09:44:13',
    pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
    lunar: '一九九四年四月初八',
    pattern: '食神格',
    strength: '日主木：身弱（同党印比 23.1% · 异党 76.9%）',
  },
  '1996-08-12': {
    trueSolar: '1996-08-12 14:21:05',
    pillars: { year: '丙子', month: '丙申', day: '戊午', hour: '己未' },
    lunar: '一九九六年六月廿八',
    pattern: '食神格',
    strength: '日主土：中和偏旺（同党印比 56.0% · 异党 44.0%）',
  },
}

function makeBaziExportText(args) {
  const sample = SAMPLE_BY_DATE[args.date] || {
    trueSolar: `${args.date} ${String(args.time || '12:00:00').slice(0, 8)}`,
    pillars: { year: '甲子', month: '丙寅', day: '戊辰', hour: '庚申' },
    lunar: '测试农历',
    pattern: '正官格',
    strength: '日主土：中和',
  }
  return [
    '[起盘信息]',
    `命造：${args.gender === '0' ? '坤造' : '乾造'}`,
    `农历：${sample.lunar}`,
    `钟表时间：${args.date} ${args.time}　真太阳时：${sample.trueSolar}`,
    '[四柱与三元]',
    '| 柱 | 干支 | 藏干 | 十神 | 纳音 | 纳音长生 | 星运 | 自坐 | 空亡 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    `| 年柱 | ${sample.pillars.year} | 戊才 | 比·才 | 山头火 | 墓 | 养 | 养 | 申酉 |`,
    `| 月柱 | ${sample.pillars.month} | 丙食 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |`,
    `| 日柱 | ${sample.pillars.day} | 戊才 | 日元·才 | 覆灯火 | 冠带 | 衰 | 衰 | 寅卯 |`,
    `| 时柱 | ${sample.pillars.hour} | 丙食 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |`,
    '[五行力量]',
    '| 五行 | 占比 |',
    '| --- | --- |',
    '| 木 | 20.0% |',
    '| 火 | 25.0% |',
    '| 土 | 30.0% |',
    '| 金 | 15.0% |',
    '| 水 | 10.0% |',
    sample.strength,
    '[格局·用神]',
    `格局：${sample.pattern}（测试口径）`,
  ].join('\n')
}

function makeHuangliExportText(date) {
  return [
    `日期：${date}`,
    '农历：二〇二六年冬月十八',
    '干支：丙午年 庚子月 乙酉日',
    '建除十二神：成日（good）',
    '黄黑道值神：金匮（黄道）',
    '冲煞：冲兔（(己卯)兔）煞东',
    '宜：祈福、订盟、纳采、修造',
    '忌：开仓、出货财',
  ].join('\n')
}

function handleToolCall(name, args = {}) {
  if (name === 'horosa_cn_bazi_birth') {
    if (String(args.clarification_notes || '').includes('TRIGGER_GATE')) {
      return {
        ok: false,
        version: '0.57.0',
        error: {
          code: 'agent_guidance.required',
          message: '需要确认口径',
          details: {
            agent_recovery: {
              prompt_to_user: '请先确认是否使用真太阳时及夏令时口径',
            },
          },
        },
      }
    }
    return {
      ok: true,
      tool: 'bazi_birth',
      version: '0.57.0',
      data: {
        export_snapshot: { export_text: makeBaziExportText(args) },
      },
    }
  }
  if (name === 'horosa_astro_relative') {
    const innerName = args.inner?.name || 'inner'
    const outerName = args.outer?.name || 'outer'
    return {
      ok: true,
      tool: 'horosa_astro_relative',
      version: '0.57.0',
      data: {
        summary: `双人关系盘已计算（${innerName} × ${outerName}）。\n对比口径已透传（${args.inner?.zone || ''} / ${args.outer?.zone || ''}）。`,
        export_snapshot: { export_text: `双人关系盘摘要：${innerName} × ${outerName}` },
      },
    }
  }
  if (name === 'horosa_cn_huangli') {
    const date = args.date || '2026-12-26'
    return {
      ok: true,
      tool: 'horosa_cn_huangli',
      version: '0.57.0',
      data: {
        date,
        ganzhi: '丙午年 庚子月 乙酉日',
        yi: ['祈福', '订盟', '纳采', '修造'],
        ji: ['开仓', '出货财'],
        export_snapshot: { export_text: makeHuangliExportText(date) },
      },
    }
  }
  if (name === 'horosa_cn_qimen') {
    return {
      ok: true,
      tool: 'horosa_cn_qimen',
      version: '0.57.0',
      data: { summary: '奇门阳遁三局：值符天任，宜守正待机。' },
    }
  }
  return {
    ok: false,
    version: '0.57.0',
    error: { code: 'UNKNOWN_TOOL', message: `stub 不支持工具：${name}` },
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
        'mcp-session-id': `stub-agent-session-${process.pid}`,
      })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? 1,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'stub-agent-horosa', version: '0.57.0' },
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
      const envelope = handleToolCall(rpc.params?.name, rpc.params?.arguments)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id ?? 3,
        result: { content: [{ type: 'text', text: JSON.stringify(envelope) }] },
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
  process.stdout.write(`stub-agent-horosa listening http://${host}:${server.address().port}/mcp\n`)
})
