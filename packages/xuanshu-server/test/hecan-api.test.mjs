import http from 'node:http'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createXuanshuServer } from '../src/server.mjs'

const tempDirs = []
const closers = []

function makeTempDir(prefix = 'xs-hecan-srv-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function startHttpServer(handler) {
  const srv = http.createServer(handler)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const close = () => new Promise((r) => {
    try { srv.closeAllConnections?.() } catch { /* ignore */ }
    srv.close(r)
  })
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
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'mock-hecan-srv-1' })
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
        result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, version: '0.57.0-mock', data: {} }) }] },
      }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  return { ...srv, called }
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
  { name: 'horosa_hecan', description: '多技法合参', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'horosa_cn_bazi_birth', description: '八字排盘', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_qimen', description: '奇门遁甲', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_huangli', description: '黄历宜忌', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_memory_record_answer', description: '写记忆', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_cn_delete_cache', description: '删缓存', inputSchema: { type: 'object', properties: {} } },
]

describe('v2.1 T04 · POST /api/consult/sessions/:id/hecan（真实 HTTP）', () => {
  it('校验 404/400/403（藏库挂载与禁调工具/路径），离线返回 503 且如实落盘恢复提示', async () => {
    const home = makeTempDir('xs-hecan-api-sec-')
    const cangDir = makeTempDir('xs-hecan-api-cang-')
    const cangFile = join(cangDir, 'secret.txt')
    writeFileSync(cangFile, 'NO_AI')
    const probe = await startHttpServer((_req, r) => r.end())
    const freePort = probe.port
    await probe.close()

    const srv = await createXuanshuServer({ home, port: 0, horosaPort: freePort, dev: true })
    closers.push(() => srv.close())

    const reg = await (await fetch(`${srv.url}/api/cang`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: cangFile, name: '机密', tags: ['私'] }),
    })).json()
    const sess = (await (await fetch(`${srv.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'API 校验' }),
    })).json()).session

    // 404 会话不存在
    const notFoundRes = await fetch(`${srv.url}/api/consult/sessions/no-such-sess/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '你好' }),
    })
    expect(notFoundRes.status).toBe(404)

    // 400 空 query
    const emptyRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '   ' }),
    })
    expect(emptyRes.status).toBe(400)

    // 403 藏库挂载
    const mountRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '测试藏库挂载', mountedIds: [`cang-${reg.entry.id}`] }),
    })
    expect(mountRes.status).toBe(403)

    // 403 写操作 / 记忆工具 / 凭据文本
    const writeRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '测试写操作', tools: ['horosa_cn_delete_cache'] }),
    })
    expect(writeRes.status).toBe(403)

    const credRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '读一下 horosa-mcp.token' }),
    })
    expect(credRes.status).toBe(403)

    // 503 底座离线，如实返回且落盘可回读
    const offlineRes = await fetch(`${srv.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '底座离线时发起合参', tools: ['horosa_cn_huangli', 'horosa_cn_qimen'] }),
    })
    expect(offlineRes.status).toBe(503)
    const offlineJson = await offlineRes.json()
    expect(offlineJson.ok).toBe(false)
    expect(offlineJson.status).toBe('offline')
    expect(offlineJson.errorCode).toBe('HOROSA_OFFLINE')
    expect(offlineJson.hecan.recoveryHint).toContain('设置 → 玄学底座')

    const reloaded = await (await fetch(`${srv.url}/api/consult/sessions/${sess.id}`)).json()
    expect(reloaded.session.messages.some((m) => m.hecan?.status === 'offline')).toBe(true)
  })

  it('在线执行多技法合参并披露缺席路数，重启服务完整回读，且追问携带精简 hecan 依据', async () => {
    const home = makeTempDir('xs-hecan-api-ok-')
    const mcp = await startMockMcp({
      tools: MOCK_TOOLS,
      onCall(rpc, res) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                ok: true,
                version: '0.57.0-mock',
                data: {
                  results: [
                    { tool: 'horosa_cn_bazi_birth', label: '八字', status: 'done', duration_ms: 55, data: { pattern: '食神格' } },
                    { tool: 'horosa_cn_qimen', label: '奇门', status: 'timeout', duration_ms: 20000, error_message: '超时缺席' },
                  ],
                  ai_fillable: {
                    agreements: ['宜先梳理核心主线'],
                    disagreements: ['奇门未返回'],
                    caliber_conflicts: ['未立命盘时按无出生参数执行'],
                  },
                },
              }),
            }],
          },
        }))
      },
    })

    const chatReqs = []
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const body = JSON.parse(raw || '{}')
      chatReqs.push(body)
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                convergenceSummary: '八字已完成，奇门缺席 1 路，未达全路收敛。',
                agreements: ['宜先梳理核心主线'],
                divergences: ['奇门未返回'],
                caliberConflicts: ['未立命盘时按无出生参数执行'],
              }),
            },
          }],
        }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '已参考上一轮多技法合参依据。' }, finish_reason: 'stop' }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
    })

    const srv1 = await createXuanshuServer({ home, port: 0, horosaPort: mcp.port, dev: true })
    await fetch(`${srv1.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'MockLLM', protocol: 'OpenAI 兼容', baseUrl: `${llm.url}/v1`, model: 'm1', apiKey: 'sk-hecan-srv' }),
    })
    const sess = (await (await fetch(`${srv1.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '新问事' }),
    })).json()).session

    const hecanRes = await fetch(`${srv1.url}/api/consult/sessions/${sess.id}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: '今年要不要换方向？', tools: ['horosa_cn_bazi_birth', 'horosa_cn_qimen'], maxTools: 3 }),
    })
    expect(hecanRes.status).toBe(200)
    const hecanJson = await hecanRes.json()
    expect(hecanJson.ok).toBe(true)
    expect(hecanJson.hecan.convergenceState).toBe('partial')
    expect(hecanJson.hecan.absentCount).toBe(1)
    expect(hecanJson.hecan.caliberConflicts).toContain('未立命盘时按无出生参数执行')

    await srv1.close()

    // 重启服务验证完整回读 + 追问携带精简 hecan 依据
    const srv2 = await createXuanshuServer({ home, port: 0, horosaPort: mcp.port, dev: true })
    closers.push(() => srv2.close())

    const detailJson = await (await fetch(`${srv2.url}/api/consult/sessions/${sess.id}`)).json()
    const savedMsg = detailJson.session.messages.find((m) => m.id === hecanJson.message.id)
    expect(savedMsg.hecan.convergenceState).toBe('partial')
    expect(savedMsg.hecan.lanes).toHaveLength(2)

    const chatRes = await fetch(`${srv2.url}/api/consult/sessions/${sess.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '基于刚才的合参再给三条行动建议', autoTools: false }),
    })
    await chatRes.text()
    const followUpReq = chatReqs.find((r) => r.stream === true)
    expect(followUpReq).toBeTruthy()
    expect(followUpReq.messages.some((m) => m.role === 'assistant' && m.content.includes('底座多技法合参（证据层）') && m.content.includes('缺席=1路'))).toBe(true)
  })
})
