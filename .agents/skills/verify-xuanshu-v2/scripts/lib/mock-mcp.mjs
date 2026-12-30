import http from 'node:http'
import { listenAvoidingUnsafePorts } from '../../../../../packages/xuanshu-core/src/net.mjs'

export const MOCK_HOROSA_VERSION = '0.57.0-mock'

export const MOCK_HOROSA_TOOLS = Object.freeze([
  {
    name: 'horosa_cn_huangli',
    description: '每日黄历宜忌与干支流日骨架',
    inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'YYYY-MM-DD' } } },
  },
  {
    name: 'horosa_cn_nongli_time',
    description: '公历农历换算与节气查询',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    name: 'horosa_cn_bazi_birth',
    description: '四柱八字排盘与真太阳时校正',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string' },
        time: { type: 'string' },
        zone: { type: 'string' },
        lat: { type: 'string' },
        lon: { type: 'string' },
        gender: { type: 'string' },
        timeAlg: { type: 'integer' },
      },
    },
  },
  {
    name: 'horosa_sky_at',
    description: '指定时刻天象快照',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    name: 'horosa_astro_relative',
    description: '双人占星关系盘合盘分析',
    inputSchema: { type: 'object', properties: { inner: { type: 'object' }, outer: { type: 'object' } } },
  },
  {
    name: 'horosa_cn_qimen',
    description: '奇门遁甲排局（只读演示）',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    name: 'horosa_cn_liuyao',
    description: '六爻卦象参考（只读演示）',
    inputSchema: { type: 'object', properties: { date: { type: 'string' } } },
  },
  {
    name: 'horosa_memory_record_answer',
    description: '写入底座记忆库（写操作，应被玄枢拦截）',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'horosa_profile',
    description: '底座档案读写（管理操作，应被玄枢拦截）',
    inputSchema: { type: 'object', properties: {} },
  },
])

function baziForDate(date, time = '09:40:00') {
  const presets = {
    '1998-11-23': {
      year: { ganzi: '戊寅', shishen: '偏财', canggan: ['甲', '丙', '戊'], nayin: '城头土' },
      month: { ganzi: '癸亥', shishen: '正印', canggan: ['壬', '甲'], nayin: '大海水' },
      day: { ganzi: '甲午', shishen: '日主', canggan: ['丁', '己'], nayin: '沙中金' },
      time: { ganzi: '辛未', shishen: '正官', canggan: ['己', '丁', '乙'], nayin: '路旁土' },
    },
    '1995-03-09': {
      year: { ganzi: '乙亥', shishen: '偏财', canggan: ['壬', '甲'], nayin: '山头火' },
      month: { ganzi: '己卯', shishen: '偏印', canggan: ['乙'], nayin: '城头土' },
      day: { ganzi: '辛未', shishen: '日主', canggan: ['己', '丁', '乙'], nayin: '路旁土' },
      time: { ganzi: '壬辰', shishen: '伤官', canggan: ['戊', '乙', '癸'], nayin: '长流水' },
    },
  }
  const fourColumns = presets[date] || {
    year: { ganzi: '甲戌', shishen: '比肩', canggan: ['戊', '辛', '丁'], nayin: '山头火' },
    month: { ganzi: '己巳', shishen: '正财', canggan: ['丙', '庚', '戊'], nayin: '大林木' },
    day: { ganzi: '甲辰', shishen: '日主', canggan: ['戊', '乙', '癸'], nayin: '覆灯火' },
    time: { ganzi: '己巳', shishen: '正财', canggan: ['丙', '庚', '戊'], nayin: '大林木' },
  }
  const hhmmss = /^\d{2}:\d{2}:\d{2}$/.test(time) ? time : `${String(time || '09:40').slice(0, 5)}:00`
  return {
    ok: true,
    version: MOCK_HOROSA_VERSION,
    data: {
      bazi: { fourColumns },
      snapshot_text: `真太阳时：${date || '2000-01-01'} ${hhmmss}\n来源：mock-horosa-mcp`,
    },
  }
}

function huangliForDate(date = '2026-12-25') {
  const exportText = [
    `日期：${date}`,
    '农历：丙午年冬月十七',
    '干支：丙午 庚子 甲申',
    '宜：梳理旧案、书面沟通、会友、复核清单',
    '忌：仓促拍板、口头大额承诺',
    '建除十二神：执（平）',
    '黄黑道值神：青龙（吉）',
    '冲煞：冲虎煞南',
  ].join('\n')
  return {
    ok: true,
    version: MOCK_HOROSA_VERSION,
    data: {
      date,
      lunar: '丙午年冬月十七',
      yi: ['梳理旧案', '书面沟通', '会友'],
      ji: ['仓促拍板', '口头大额承诺'],
      export_snapshot: { export_text: exportText },
    },
  }
}

export async function startMockHorosaMcp({ tools = MOCK_HOROSA_TOOLS } = {}) {
  const called = []
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname
    if (pathname !== '/mcp') {
      res.writeHead(404)
      res.end()
      return
    }
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST', 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: 'Use POST for JSON-RPC MCP requests' }))
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    let rpc = {}
    try {
      rpc = JSON.parse(raw || '{}')
    } catch {
      res.writeHead(400)
      res.end()
      return
    }

    if (rpc.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'mcp-session-id': 'mock-horosa-session-1' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          protocolVersion: '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'horosa-skill', version: MOCK_HOROSA_VERSION },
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
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools } }))
      return
    }
    if (rpc.method === 'tools/call') {
      const name = rpc.params?.name || ''
      const args = rpc.params?.arguments || {}
      called.push({ name, args })
      let envelope
      if (name === 'horosa_cn_bazi_birth') {
        envelope = baziForDate(args.date, args.time)
      } else if (name === 'horosa_cn_huangli') {
        envelope = huangliForDate(args.date)
      } else if (name === 'horosa_astro_relative') {
        envelope = {
          ok: true,
          version: MOCK_HOROSA_VERSION,
          data: {
            summary: '双人关系盘对照：日主互动明显，重大决定建议提前书面确认。',
            export_snapshot: {
              export_text: '双人关系盘对照：日主互动明显，重大决定建议提前书面确认。\n参考口径：基于 mock 底座只读关系盘输出。',
            },
          },
        }
      } else if (name === 'horosa_cn_qimen') {
        envelope = {
          ok: true,
          version: MOCK_HOROSA_VERSION,
          data: {
            chart: '阴遁三局',
            summary: '奇门局示：宜收口确定事项、重视书面记录。',
          },
        }
      } else {
        envelope = {
          ok: true,
          version: MOCK_HOROSA_VERSION,
          data: { tool: name, summary: `${name} 只读演示结果已返回。` },
        }
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(envelope) }],
        },
      }))
      return
    }
    res.writeHead(404)
    res.end()
  })

  await listenAvoidingUnsafePorts(server, 0, '127.0.0.1')
  const port = server.address().port
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    called,
    tools,
    version: MOCK_HOROSA_VERSION,
    close: () => new Promise((resolveClose) => {
      try { server.closeAllConnections?.() } catch { /* ignore */ }
      server.close(() => resolveClose())
    }),
  }
}
