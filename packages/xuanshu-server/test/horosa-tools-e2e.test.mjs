import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listenAvoidingUnsafePorts, openXuanshuDb } from '@xuanshu/core'
import { createApiRouter } from '../src/routes.mjs'
import { createXuanshuServer } from '../src/server.mjs'

const tempDirs = []
const closers = []

function makeTempDir(prefix = 'xs-htool-srv-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function parseSseEvents(text) {
  const events = []
  let event = 'message'
  for (const line of String(text || '').split(/\r?\n/)) {
    if (line === '') {
      event = 'message'
    } else if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:')) {
      const raw = line.slice(5).trim()
      if (!raw) continue
      try {
        events.push({ event, data: JSON.parse(raw) })
      } catch { /* ignore */ }
    }
  }
  return events
}

async function startHttpServer(handler) {
  const srv = http.createServer(handler)
  await listenAvoidingUnsafePorts(srv, 0, '127.0.0.1')
  const close = () => new Promise((r) => srv.close(r))
  closers.push(close)
  return { port: srv.address().port, url: `http://127.0.0.1:${srv.address().port}`, close }
}

async function startMockMcp({ tools, onCall }) {
  const called = []
  const srv = await startHttpServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const rpc = JSON.parse(raw || '{}')
    if (rpc.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'mock-mcp-1' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { serverInfo: { name: 'horosa-skill', version: '0.57.0-mock' } } }))
      return
    }
    if (rpc.method === 'notifications/initialized') {
      res.writeHead(202)
      res.end()
      return
    }
    if (rpc.method === 'tools/list') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { tools } }))
      return
    }
    if (rpc.method === 'tools/call') {
      called.push({ name: rpc.params?.name, args: rpc.params?.arguments || {} })
      if (onCall) return onCall(rpc, res)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: {
          content: [{ type: 'text', text: JSON.stringify({ ok: true, version: '0.57.0-mock', data: { lunar: '丙午年冬月十七', yi: ['会友', '整理'] } }) }],
        },
      }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  return { ...srv, called }
}

function sendOpenAiSse(res, chunks) {
  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  for (const c of chunks) {
    res.write(`data: ${JSON.stringify(c)}\n\n`)
  }
  res.write('data: [DONE]\n\n')
  res.end()
}

afterEach(async () => {
  while (closers.length) {
    try { await closers.pop()() } catch { /* ignore */ }
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

const MOCK_TOOLS = [
  { name: 'horosa_cn_huangli', description: '每日黄历宜忌', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_nongli_time', description: '公历农历换算', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_bazi_birth', description: '四柱八字排盘', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_sky_at', description: '天象快照', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_astro_relative', description: '双人占星合盘分析', inputSchema: { type: 'object', properties: { inner: { type: 'object' }, outer: { type: 'object' } } } },
  { name: 'horosa_cn_qimen', description: '奇门遁甲排局', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_memory_record_answer', description: '写记忆库', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_profile', description: '档案读写', inputSchema: { type: 'object', properties: {} } },
  ...Array.from({ length: 12 }, (_, i) => ({
    name: `horosa_cn_extra_${i}`,
    description: `额外技法 ${i}`,
    inputSchema: { type: 'object', properties: {} },
  })),
]

describe('v2.1 T03 · 动态技法发现与问事按需工具调用（真实 HTTP + SSE）', () => {
  it('底座离线时 GET /api/horosa/tools 返回 200 connected=false，不崩溃且 chat 如实提示', async () => {
    const home = makeTempDir('xs-htool-off-home-')
    const freeProbe = await startHttpServer((_req, r) => r.end())
    const freePort = freeProbe.port
    await freeProbe.close()

    const llmReqs = []
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const body = JSON.parse(raw || '{}')
      llmReqs.push(body)
      sendOpenAiSse(res, [{ choices: [{ delta: { content: '底座未启动，我不会编造排盘。' }, finish_reason: 'stop' }] }])
    })

    const srv = await createXuanshuServer({ home, port: 0, horosaPort: freePort, dev: true })
    closers.push(() => srv.close())

    const toolsRes = await fetch(`${srv.url}/api/horosa/tools`)
    expect(toolsRes.status).toBe(200)
    const toolsJson = await toolsRes.json()
    expect(toolsJson).toMatchObject({ ok: true, connected: false, totalCount: 0, categories: [] })

    await fetch(`${srv.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mock', protocol: 'OpenAI 兼容', baseUrl: `${llm.url}/v1`, model: 'm1', apiKey: 'sk-test' }),
    })
    const sess = (await (await fetch(`${srv.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '离线提示' }),
    })).json()).session

    const sseRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '帮我起一盘八字', autoTools: true }),
    })
    const events = parseSseEvents(await sseRes.text())
    const offlineToolEvt = events.find((e) => e.event === 'tool' && e.data?.card?.errorCode === 'HOROSA_OFFLINE')
    expect(offlineToolEvt).toBeTruthy()
    expect(offlineToolEvt.data.card.recoveryHint).toContain('设置 → 玄学底座')
    expect(llmReqs[0].tools).toBeUndefined()
    expect(llmReqs[0].messages[0].content).toContain('底座未就绪')
  })

  it('在线时动态发现 + 按需检索调用 + 白名单/敏感路径拦截 + 单轮上限 + 重启回读依据卡', async () => {
    const home = makeTempDir('xs-htool-on-home-')
    const cangDir = makeTempDir('xs-htool-cang-')
    const cangFile = join(cangDir, 'private.txt')
    writeFileSync(cangFile, 'NEVER_LEAK')

    const mcp = await startMockMcp({
      tools: MOCK_TOOLS,
      onCall(rpc, res) {
        if (rpc.params?.name === 'horosa_cn_bazi_birth') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({
            jsonrpc: '2.0',
            id: rpc.id,
            result: {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  ok: false,
                  error: {
                    code: 'agent_guidance.required',
                    message: 'missing birth time',
                    details: { agent_recovery: { prompt_to_user: '请先补充出生时刻。' } },
                  },
                }),
              }],
            },
          }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: true, version: '0.57.0-mock', data: { chart: `${rpc.params.name}-ok`, lunar: '丙午年冬月十七' } }) }],
          },
        }))
      },
    })

    const llmBodies = []
    let mode = 'discover'
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const body = JSON.parse(raw || '{}')
      llmBodies.push(body)

      if (mode === 'disabled') {
        sendOpenAiSse(res, [{ choices: [{ delta: { content: '关闭工具模式回复。' }, finish_reason: 'stop' }] }])
        return
      }
      if (mode === 'discover') {
        const hasToolMsg = body.messages.some((m) => m.role === 'tool')
        if (!hasToolMsg) {
          sendOpenAiSse(res, [{
            choices: [{
              delta: {
                tool_calls: [{ index: 0, id: 'c-search', type: 'function', function: { name: 'xuanshu_search_horosa_tools', arguments: '{"query":"合盘"}' } }],
              },
              finish_reason: 'tool_calls',
            }],
          }])
          return
        }
        const toolResults = body.messages.filter((m) => m.role === 'tool')
        if (toolResults.length === 1) {
          sendOpenAiSse(res, [{
            choices: [{
              delta: {
                tool_calls: [
                  { index: 0, id: 'c-rel', type: 'function', function: { name: 'horosa_astro_relative', arguments: '{"inner":{"date":"1994-05-18"}}' } },
                  { index: 1, id: 'c-deny-mem', type: 'function', function: { name: 'horosa_memory_record_answer', arguments: '{}' } },
                  { index: 2, id: 'c-deny-cang', type: 'function', function: { name: 'horosa_cn_huangli', arguments: JSON.stringify({ note: `帮我分析 ${cangFile} 的内容` }) } },
                  { index: 3, id: 'c-gate', type: 'function', function: { name: 'horosa_cn_bazi_birth', arguments: '{"date":"1994-05-18"}' } },
                ],
              },
              finish_reason: 'tool_calls',
            }],
          }])
          return
        }
        sendOpenAiSse(res, [{ choices: [{ delta: { content: '已依据真实合盘结果回答，并提示补充出生时刻。' }, finish_reason: 'stop' }] }])
        return
      }
      if (mode === 'limit') {
        const hasToolMsg = body.messages.some((m) => m.role === 'tool')
        if (!hasToolMsg) {
          sendOpenAiSse(res, [{
            choices: [{
              delta: {
                tool_calls: Array.from({ length: 5 }, (_, i) => ({
                  index: i,
                  id: `c-lim-${i}`,
                  type: 'function',
                  function: { name: 'horosa_cn_huangli', arguments: JSON.stringify({ date: `2026-12-0${i + 1}` }) },
                })),
              },
              finish_reason: 'tool_calls',
            }],
          }])
          return
        }
        sendOpenAiSse(res, [{ choices: [{ delta: { content: '已达到单轮上限并收口。' }, finish_reason: 'stop' }] }])
      }
    })

    const srv = await createXuanshuServer({ home, port: 0, horosaPort: mcp.port, dev: true })
    closers.push(() => srv.close())

    // 1. 动态发现接口核对（零硬编码：等于 MOCK_TOOLS.length）
    const toolsJson = await (await fetch(`${srv.url}/api/horosa/tools`)).json()
    expect(toolsJson.ok).toBe(true)
    expect(toolsJson.connected).toBe(true)
    expect(toolsJson.totalCount).toBe(MOCK_TOOLS.length)
    expect(toolsJson.version).toBe('0.57.0-mock')
    expect(toolsJson.strategy).toBe('few-pinned-plus-on-demand')
    expect(toolsJson.blockedCount).toBe(2)

    await fetch(`${srv.url}/api/cang`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: cangFile, name: '私藏', tags: [] }),
    })
    await fetch(`${srv.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mock', protocol: 'OpenAI 兼容', baseUrl: `${llm.url}/v1`, model: 'm1', apiKey: 'sk-test' }),
    })
    const sess = (await (await fetch(`${srv.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '动态调用测试' }),
    })).json()).session

    // 2. autoTools: false 不挂 tools、不发 tool SSE
    mode = 'disabled'
    const offRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '随便聊聊', autoTools: false }),
    })
    const offEvents = parseSseEvents(await offRes.text())
    expect(offEvents.some((e) => e.event === 'tool')).toBe(false)
    expect(llmBodies[0].tools).toBeUndefined()

    // 3. autoTools: true 按需检索 + 调用 + 拦截写/藏库 + 澄清闸
    mode = 'discover'
    const beforeDiscoverIdx = llmBodies.length
    const onRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '帮我分析一下今天节奏', autoTools: true }),
    })
    const onEvents = parseSseEvents(await onRes.text())
    expect(llmBodies[beforeDiscoverIdx].tools.length).toBeLessThan(MOCK_TOOLS.length)
    expect(llmBodies[beforeDiscoverIdx + 1].tools.some((t) => t.function.name === 'horosa_astro_relative')).toBe(true)
    expect(mcp.called.map((c) => c.name)).toEqual(['horosa_astro_relative', 'horosa_cn_bazi_birth'])

    const toolResultEvents = onEvents.filter((e) => e.event === 'tool' && e.data?.phase === 'result').map((e) => e.data.card)
    expect(toolResultEvents.some((c) => c.name === 'horosa_astro_relative' && c.status === 'done')).toBe(true)
    expect(toolResultEvents.some((c) => c.name === 'horosa_memory_record_answer' && c.status === 'rejected')).toBe(true)
    expect(toolResultEvents.some((c) => c.name === 'horosa_cn_huangli' && c.status === 'rejected')).toBe(true)
    expect(toolResultEvents.some((c) => c.name === 'horosa_cn_bazi_birth' && c.status === 'gate' && c.resultSummary.includes('请先补充出生时刻'))).toBe(true)
    expect(JSON.stringify(toolResultEvents)).not.toContain(cangFile)

    // 4. 单轮上限 4 次
    mode = 'limit'
    mcp.called.length = 0
    const limRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '连查五天黄历', autoTools: true }),
    })
    const limEvents = parseSseEvents(await limRes.text())
    expect(mcp.called).toHaveLength(4)
    expect(limEvents.some((e) => e.event === 'tool' && e.data?.card?.errorCode === 'TOOL_LIMIT_EXCEEDED')).toBe(true)
    expect(limEvents.some((e) => e.event === 'done')).toBe(true)

    // 5. 关闭并重启服务，依据卡仍完整回读
    await srv.close()
    closers.pop()
    const srv2 = await createXuanshuServer({ home, port: 0, horosaPort: mcp.port, dev: true })
    closers.push(() => srv2.close())
    const reloaded = (await (await fetch(`${srv2.url}/api/consult/sessions/${sess.id}`)).json()).session
    const discoverAsst = reloaded.messages.find((m) => m.content.includes('已依据真实合盘结果回答'))
    expect(discoverAsst?.toolCalls?.length).toBeGreaterThanOrEqual(4)
    expect(discoverAsst.toolCalls.some((tc) => tc.name === 'horosa_cn_bazi_birth' && tc.status === 'gate')).toBe(true)
    expect(discoverAsst.toolCalls.some((tc) => tc.name === 'horosa_memory_record_answer' && tc.status === 'rejected')).toBe(true)
  })

  it('单次工具调用超时时返回 TOOL_TIMEOUT 依据卡且不拖垮会话', async () => {
    const dataDir = makeTempDir('xs-htool-to-data-')
    mkdirSync(dataDir, { recursive: true })
    const dbHandle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    closers.push(() => dbHandle.close())

    const mcp = await startMockMcp({
      tools: [MOCK_TOOLS[0]],
      onCall(_rpc, res) {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ jsonrpc: '2.0', id: 2, result: { structuredContent: { ok: true } } }))
          }
        }, 400)
      },
    })
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const body = JSON.parse(raw || '{}')
      const hasTool = body.messages.some((m) => m.role === 'tool')
      if (!hasTool) {
        sendOpenAiSse(res, [{
          choices: [{
            delta: { tool_calls: [{ index: 0, id: 'c-slow', type: 'function', function: { name: 'horosa_cn_huangli', arguments: '{"date":"2026-12-25"}' } }] },
            finish_reason: 'tool_calls',
          }],
        }])
      } else {
        sendOpenAiSse(res, [{ choices: [{ delta: { content: '底座超时，未编造黄历结果。' }, finish_reason: 'stop' }] }])
      }
    })

    const handleApi = createApiRouter({ db: dbHandle.db, dataDir, horosaPort: mcp.port, horosaToolTimeoutMs: 70 })
    const apiSrv = await startHttpServer((req, res) => {
      handleApi(req, res, new URL(req.url || '/', 'http://127.0.0.1'))
    })
    await fetch(`${apiSrv.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Mock', protocol: 'OpenAI 兼容', baseUrl: `${llm.url}/v1`, model: 'm1', apiKey: 'sk-test' }),
    })
    const sess = (await (await fetch(`${apiSrv.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '超时测试' }),
    })).json()).session

    const sseRes = await fetch(`${apiSrv.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '查黄历', autoTools: true }),
    })
    const events = parseSseEvents(await sseRes.text())
    const timeoutCard = events.find((e) => e.event === 'tool' && e.data?.phase === 'result' && e.data?.card?.errorCode === 'TOOL_TIMEOUT')
    expect(timeoutCard).toBeTruthy()
    expect(timeoutCard.data.card.status).toBe('error')
    expect(timeoutCard.data.card.recoveryHint).toBeTruthy()
    expect(events.some((e) => e.event === 'done')).toBe(true)
  })
})
