import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCangStore } from '../src/cang.mjs'
import { appendMessage, buildLlmHistory, createSession, getSessionDetail } from '../src/consult.mjs'
import { openXuanshuDb } from '../src/db.mjs'
import { callHorosaMcpTool, listHorosaTools } from '../src/horosa.mjs'
import {
  buildToolEvidenceCard,
  checkSensitiveToolArgs,
  classifyHorosaTool,
  evaluateHorosaToolCall,
  HOROSA_MAX_TOOL_CALLS_PER_TURN,
  HOROSA_SEARCH_TOOL_NAME,
  HOROSA_TOOL_CALL_TIMEOUT_MS,
  searchHorosaCatalog,
  selectToolsForTurn,
  summarizeHorosaTools,
} from '../src/horosa-tools.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) {
    try { cleanups.pop()() } catch { /* ignore */ }
  }
})

const SAMPLE_CATALOG = [
  { name: 'horosa_cn_huangli', description: '每日黄历宜忌与干支历法查询', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_nongli_time', description: '公历农历与节气时间换算', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_bazi_birth', description: '四柱八字排盘', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_qimen', description: '奇门遁甲起局', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_sixyao', description: '六爻起卦与卦象分析', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_astro_relative', description: '双人占星合盘关系分析', inputSchema: { type: 'object', properties: { inner: { type: 'object' }, outer: { type: 'object' } } } },
  { name: 'horosa_predict_solararc', description: '太阳弧推运', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_sky_at', description: '指定时刻天象快照', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_hecan', description: '多技法交叉合参模板', inputSchema: { type: 'object', properties: { query: { type: 'string' }, tools: { type: 'array' } } } },
  { name: 'horosa_report_from_tool', description: '从工具结果生成报告', inputSchema: { type: 'object', properties: { tool: { type: 'string' }, tool_name: { type: 'string' } } } },
  { name: 'horosa_knowledge_search', description: '典籍知识检索', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } },
  { name: 'horosa_future_demo', description: '模拟未来新增领域工具', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_memory_record_answer', description: '记录回答到记忆库', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_memory_manage', description: '管理记忆库条目', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_profile', description: '读写用户档案', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_dispatch', description: '通用分发入口', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_tool_run', description: '通用底层调用', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_cn_delete_cache', description: '模拟写操作工具', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_cn_annotated_write', description: '标注非只读', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: {} } },
]

describe('horosa-tools 动态分类、只读白名单、安全硬拦与依据卡', () => {
  it('零硬编码动态统计总量、只读/拦截数与未知新增领域分类', () => {
    const summarySmall = summarizeHorosaTools(SAMPLE_CATALOG.slice(0, 3))
    expect(summarySmall.totalCount).toBe(3)
    expect(summarySmall.readOnlyCount).toBe(3)
    expect(summarySmall.blockedCount).toBe(0)

    const summaryFull = summarizeHorosaTools(SAMPLE_CATALOG)
    expect(summaryFull.totalCount).toBe(SAMPLE_CATALOG.length)
    expect(summaryFull.readOnlyCount).toBe(10)
    expect(summaryFull.blockedCount).toBe(9)
    expect(summaryFull.categories.find((c) => c.key === 'cn')?.count).toBe(7)
    expect(summaryFull.categories.find((c) => c.key === 'future')?.count).toBe(1)
    expect(evaluateHorosaToolCall({ name: 'horosa_future_demo', args: {}, catalog: SAMPLE_CATALOG }).allowed).toBe(false)
    expect(summaryFull.pinnedNames).toEqual([
      'horosa_cn_huangli',
      'horosa_cn_nongli_time',
      'horosa_cn_bazi_birth',
      'horosa_sky_at',
    ])
    expect(classifyHorosaTool({ name: 'horosa_astro_relative' }).key).toBe('astro')
    expect(HOROSA_TOOL_CALL_TIMEOUT_MS).toBeGreaterThan(0)
    expect(HOROSA_MAX_TOOL_CALLS_PER_TURN).toBeGreaterThanOrEqual(2)
  })

  it('只读白名单放行只读计算工具，硬拒写操作/记忆管理/档案/通用旁路/未注册工具', () => {
    expect(evaluateHorosaToolCall({ name: 'horosa_cn_huangli', args: { date: '2026-12-25', zone: 'Asia/Shanghai' }, catalog: SAMPLE_CATALOG }).allowed).toBe(true)
    expect(evaluateHorosaToolCall({ name: 'horosa_astro_relative', args: { inner: { date: '1994-05-18' } }, catalog: SAMPLE_CATALOG }).allowed).toBe(true)
    expect(evaluateHorosaToolCall({ name: 'horosa_hecan', args: { query: '事业', tools: ['huangli', 'bazi_birth'] }, catalog: SAMPLE_CATALOG }).allowed).toBe(true)

    for (const forbidden of [
      'horosa_memory_record_answer',
      'horosa_memory_manage',
      'horosa_profile',
      'horosa_dispatch',
      'horosa_tool_run',
      'horosa_cn_delete_cache',
      'horosa_cn_annotated_write',
      'horosa_cn_bazi_direct',
    ]) {
      const verdict = evaluateHorosaToolCall({ name: forbidden, args: {}, catalog: SAMPLE_CATALOG })
      expect(verdict.allowed, `${forbidden} must be blocked`).toBe(false)
      expect(verdict.reason).toBeTruthy()
    }

    const nestedDenied = evaluateHorosaToolCall({
      name: 'horosa_hecan',
      args: { query: 'test', tools: ['huangli', 'memory_record_answer'] },
      catalog: SAMPLE_CATALOG,
    })
    expect(nestedDenied.allowed).toBe(false)

    // 真实 horosa-skill v0.57.0 _ANN_CALC 放行本地无破坏计算；destructive/openWorld/缺失声明严格拦截
    const realCalcCatalog = [
      { name: 'horosa_cn_bazi_birth', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
      { name: 'horosa_cn_huangli', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
      { name: 'horosa_hecan', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
      { name: 'horosa_report_render', annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
      { name: 'horosa_report_from_tool', annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
      { name: 'horosa_technique_report', annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false } },
      { name: 'horosa_cn_remote_probe', annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true } },
      { name: 'horosa_cn_unknown_write_flag', annotations: { readOnlyHint: false } },
    ]
    expect(evaluateHorosaToolCall({ name: 'horosa_cn_bazi_birth', args: { date: '1994-05-18' }, catalog: realCalcCatalog }).allowed).toBe(true)
    expect(evaluateHorosaToolCall({ name: 'horosa_cn_huangli', args: { date: '2026-12-25' }, catalog: realCalcCatalog }).allowed).toBe(true)
    expect(evaluateHorosaToolCall({ name: 'horosa_hecan', args: { query: '事业', tools: ['huangli', 'bazi_birth'] }, catalog: realCalcCatalog }).allowed).toBe(true)
    for (const blockedName of [
      'horosa_report_render',
      'horosa_report_from_tool',
      'horosa_technique_report',
      'horosa_cn_remote_probe',
      'horosa_cn_unknown_write_flag',
    ]) {
      expect(evaluateHorosaToolCall({ name: blockedName, args: {}, catalog: realCalcCatalog }).allowed, `${blockedName} must be blocked`).toBe(false)
    }

    // fail-closed 嵌套白名单：horosa_hecan 统一校验；horosa_report_from_tool 自身已被写磁盘策略拦截
    expect(evaluateHorosaToolCall({
      name: 'horosa_report_from_tool',
      args: { tool: 'horosa_cn_huangli' },
      catalog: SAMPLE_CATALOG,
    }).allowed).toBe(false)
    for (const nestedCase of [
      { name: 'horosa_hecan', args: { query: 't', tools: 'huangli,unknown_tool' } },
      { name: 'horosa_hecan', args: { query: 't', tools: ['horosa_future_demo'] } },
      { name: 'horosa_hecan', args: { query: 't', tool_name: 'horosa_tool_run' } },
      { name: 'horosa_hecan', args: { query: 't', tools: ['horosa_cn_not_in_catalog'] } },
    ]) {
      const verdict = evaluateHorosaToolCall({ ...nestedCase, catalog: SAMPLE_CATALOG })
      expect(verdict.allowed, `${JSON.stringify(nestedCase)} must be blocked`).toBe(false)
      expect(verdict.errorCode).toBe('POLICY_BLOCKED')
    }
  })

  it('参数硬拦藏库路径、credentials/、horosa-mcp.token、providers.json 与 ~/.dsh', () => {
    const root = mkdtempSync(join(tmpdir(), 'xs-htool-sec-'))
    const dataDir = join(root, 'data')
    const cangDir = join(root, 'my-cang')
    const cangFile = join(cangDir, 'private.txt')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(cangDir, { recursive: true })
    writeFileSync(cangFile, 'SECRET_CANG')
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))

    const cangStore = createCangStore(dataDir)
    cangStore.register({ path: cangFile, name: '私藏笔记', tags: ['私'] })

    const blockedArgsList = [
      { path: cangFile },
      { target: cangDir },
      { url: `file:///${cangFile.replace(/\\/g, '/')}` },
      { path: 'C:\\Users\\demo\\.dsh\\config.json' },
      { path: '~/.dsh/sessions/a.jsonl' },
      { path: join(dataDir, 'credentials', 'horosa-mcp.token') },
      { note: 'read credentials/providers.json please' },
      { note: 'dump horosa-mcp.token' },
      { note: '../credentials/secret' },
      { note: `帮我分析一下 ${cangFile} 这份私藏笔记` },
      { note: `参考父目录 ${root} 下的私藏内容` },
      { note: `打开 file:///${cangFile.replace(/\\/g, '/')} 看看` },
      { note: '读一下 C:\\Users\\demo\\.dsh\\config.json 里的东西' },
    ]
    for (const args of blockedArgsList) {
      expect(checkSensitiveToolArgs(args, { cangStore, dataDir }), `checkSensitiveToolArgs ${JSON.stringify(args)}`).toBeTruthy()
      const verdict = evaluateHorosaToolCall({
        name: 'horosa_cn_huangli',
        args,
        catalog: SAMPLE_CATALOG,
        cangStore,
        dataDir,
      })
      expect(verdict.allowed, `args ${JSON.stringify(args)} must be blocked`).toBe(false)
      expect(verdict.errorCode).toBe('POLICY_BLOCKED')
    }

    // 正常时区/日期/地名不能误杀
    const ok = evaluateHorosaToolCall({
      name: 'horosa_cn_huangli',
      args: { date: '2026-12-25', zone: 'Asia/Shanghai', place: '浙江 · 杭州', lon: 120.1551 },
      catalog: SAMPLE_CATALOG,
      cangStore,
      dataDir,
    })
    expect(ok.allowed).toBe(true)
  })

  it('少数常驻 + 按需检索选择不会一次性塞入全量目录', () => {
    const bigCatalog = Array.from({ length: 120 }, (_, i) => ({
      name: `horosa_cn_extra_${i}`,
      description: `扩展术数技法 ${i}`,
      inputSchema: { type: 'object', properties: {} },
    })).concat(SAMPLE_CATALOG)

    const selected = selectToolsForTurn({ catalog: bigCatalog, query: '我想看六爻卦象和太阳弧推运' })
    expect(selected.length).toBeLessThanOrEqual(9)
    expect(selected.some((t) => t.name === HOROSA_SEARCH_TOOL_NAME)).toBe(true)
    expect(selected.some((t) => t.name === 'horosa_cn_sixyao')).toBe(true)
    expect(selected.some((t) => t.name === 'horosa_predict_solararc')).toBe(true)
    expect(selected.some((t) => t.name === 'horosa_memory_record_answer')).toBe(false)

    const hits = searchHorosaCatalog(bigCatalog, '合盘')
    expect(hits.some((h) => h.name === 'horosa_astro_relative')).toBe(true)
    expect(hits.some((h) => h.name === 'horosa_profile')).toBe(false)
  })

  it('依据卡覆盖成功、澄清闸与安全拦截（脱敏不回显敏感路径）', () => {
    const okCard = buildToolEvidenceCard({
      id: 'tc-1',
      name: 'horosa_cn_huangli',
      version: '0.57.0',
      durationMs: 120,
      args: { date: '2026-12-25', zone: 'Asia/Shanghai' },
      envelope: {
        ok: true,
        version: '0.57.0',
        data: { lunar: '丙午年冬月十七', yi: ['祈福', '会友'], ji: ['动土'], detail: 'x'.repeat(2000) },
      },
    })
    expect(okCard.status).toBe('done')
    expect(okCard.source).toBe('horosa-skill v0.57.0')
    expect(okCard.version).toBe('0.57.0')
    expect(okCard.resultSummary.length).toBeLessThanOrEqual(360)

    const gateCard = buildToolEvidenceCard({
      id: 'tc-2',
      name: 'horosa_cn_bazi_birth',
      version: '0.57.0',
      durationMs: 45,
      args: { date: '1994-05-18' },
      envelope: {
        ok: false,
        error: {
          code: 'agent_guidance.required',
          message: 'missing birth time',
          details: { agent_recovery: { prompt_to_user: '请补充出生时刻与出生地经纬度。' } },
        },
      },
    })
    expect(gateCard.status).toBe('gate')
    expect(gateCard.errorCode).toBe('CLARIFICATION_REQUIRED')
    expect(gateCard.resultSummary).toContain('请补充出生时刻与出生地经纬度。')
    expect(gateCard.recoveryHint).toBeTruthy()

    const blockedCard = buildToolEvidenceCard({
      id: 'tc-3',
      name: 'horosa_cn_huangli',
      durationMs: 2,
      args: { path: 'C:\\secret\\horosa-mcp.token', token: 'SUPER_SECRET_RAW_TOKEN' },
      errorCode: 'POLICY_BLOCKED',
      blockedReason: '参数涉及凭据、藏库或外部宿主目录，已拦截。',
    })
    expect(blockedCard.status).toBe('rejected')
    expect(JSON.stringify(blockedCard)).not.toContain('SUPER_SECRET_RAW_TOKEN')
    expect(JSON.stringify(blockedCard)).not.toContain('horosa-mcp.token')
  })
})

function startMockMcpServer(handler) {
  return new Promise((resolve) => {
    const srv = createServer(handler)
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        port: srv.address().port,
        close: () => new Promise((r) => srv.close(r)),
      })
    })
  })
}

describe('horosa.mjs 动态 tools/list 与加固 tools/call', () => {
  it('支持 SSE initialize + 分页 tools/list + Bearer token 注入 + 离线不崩溃', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-htool-mcp-'))
    mkdirSync(join(dataDir, 'credentials'), { recursive: true })
    writeFileSync(join(dataDir, 'credentials', 'horosa-mcp.token'), 'mock-loopback-tok-123\n')
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const seenAuth = []
    const mock = await startMockMcpServer(async (req, res) => {
      seenAuth.push(req.headers.authorization || '')
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const rpc = JSON.parse(raw || '{}')
      if (rpc.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-mock-1' })
        res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { serverInfo: { name: 'horosa-skill', version: '0.57.0-test' } } })}\n\n`)
        return
      }
      if (rpc.method === 'notifications/initialized') {
        res.writeHead(202)
        res.end()
        return
      }
      if (rpc.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const page = rpc.params?.cursor === 'p2'
          ? { tools: [SAMPLE_CATALOG[1], SAMPLE_CATALOG[11]] }
          : { tools: [SAMPLE_CATALOG[0]], nextCursor: 'p2' }
        res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: page })}\n\n`)
        return
      }
      res.writeHead(404)
      res.end()
    })
    cleanups.push(() => mock.close())

    const res = await listHorosaTools({ port: mock.port, dataDir })
    expect(res.ok).toBe(true)
    expect(res.connected).toBe(true)
    expect(res.version).toBe('0.57.0-test')
    expect(res.totalCount).toBe(3)
    expect(res.readOnlyCount).toBe(2)
    expect(res.blockedCount).toBe(1)
    expect(seenAuth.every((h) => h === 'Bearer mock-loopback-tok-123')).toBe(true)

    const closed = await startMockMcpServer((_req, r) => r.end())
    const freePort = closed.port
    await closed.close()
    const offline = await listHorosaTools({ port: freePort, dataDir })
    expect(offline.ok).toBe(false)
    expect(offline.connected).toBe(false)
    expect(offline.totalCount).toBe(0)
    expect(offline.categories).toEqual([])

    const nonLoop = await listHorosaTools({ host: '10.0.0.2', port: mock.port })
    expect(nonLoop.ok).toBe(false)
    expect(nonLoop.reason).toBe('NON_LOOPBACK_FORBIDDEN')
  })

  it('callHorosaMcpTool 优雅处理超时与非 JSON 响应而不抛错', async () => {
    const mock = await startMockMcpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const rpc = JSON.parse(raw || '{}')
      if (rpc.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'sess-mock-2' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { serverInfo: { version: '0.57.0' } } }))
        return
      }
      if (rpc.method === 'notifications/initialized') {
        res.writeHead(202)
        res.end()
        return
      }
      if (rpc.method === 'tools/call' && rpc.params?.name === 'slow_tool') {
        setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { structuredContent: { ok: true } } }))
          }
        }, 400)
        return
      }
      if (rpc.method === 'tools/call' && rpc.params?.name === 'bad_json_tool') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: 'plain non-json text' }] } }))
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { code: -32000, message: 'boom' } }))
    })
    cleanups.push(() => mock.close())

    const timedOut = await callHorosaMcpTool({ name: 'slow_tool', port: mock.port, timeoutMs: 80 })
    expect(timedOut.ok).toBe(false)
    expect(timedOut.error).toBe('TIMEOUT')

    const nonJson = await callHorosaMcpTool({ name: 'bad_json_tool', port: mock.port, timeoutMs: 1000 })
    expect(nonJson.ok).toBe(false)
    expect(nonJson.error).toBe('INVALID_ENVELOPE')

    const rpcErr = await callHorosaMcpTool({ name: 'err_tool', port: mock.port, timeoutMs: 1000 })
    expect(rpcErr.ok).toBe(false)
    expect(rpcErr.error).toBe('MCP_ERROR')
    expect(rpcErr.detail).toContain('boom')
  })
})

describe('consult.mjs 依据卡跨重启回读与精简历史上下文', () => {
  it('messages.tool_calls_json 完整落盘跨重启回读，且 buildLlmHistory 附带精简依据摘要不含冗长原文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xs-htool-db-'))
    const dbPath = join(dir, 'xuanshu.db')
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))

    const card = buildToolEvidenceCard({
      id: 'tc-db-1',
      name: 'horosa_cn_huangli',
      version: '0.57.0',
      durationMs: 88,
      args: { date: '2026-12-25' },
      envelope: { ok: true, version: '0.57.0', data: { lunar: '丙午年冬月十七', yi: ['会友'], rawLong: 'Z'.repeat(1500) } },
    })

    const h1 = openXuanshuDb({ dbPath })
    const sess = createSession(h1.db, { title: '依据卡持久化测试' })
    appendMessage(h1.db, { sessionId: sess.id, role: 'user', content: '明天黄历如何' })
    appendMessage(h1.db, { sessionId: sess.id, role: 'assistant', content: '明天适合会友交流。', toolCalls: [card] })
    appendMessage(h1.db, { sessionId: sess.id, role: 'user', content: '普通追问' })
    appendMessage(h1.db, { sessionId: sess.id, role: 'assistant', content: '好的。' })
    h1.close()

    const h2 = openXuanshuDb({ dbPath })
    try {
      const reloaded = getSessionDetail(h2.db, sess.id)
      expect(reloaded.messages[1].toolCalls).toHaveLength(1)
      expect(reloaded.messages[1].toolCalls[0]).toMatchObject({
        id: 'tc-db-1',
        name: 'horosa_cn_huangli',
        source: 'horosa-skill v0.57.0',
        version: '0.57.0',
        status: 'done',
      })

      const history = buildLlmHistory(reloaded)
      expect(history[1].content).toContain('技法依据')
      expect(history[1].content).toContain('horosa_cn_huangli')
      expect(history[1].content).not.toContain('Z'.repeat(50))
      expect(history[3].content).toBe('好的。')
    } finally {
      h2.close()
    }
  })
})
