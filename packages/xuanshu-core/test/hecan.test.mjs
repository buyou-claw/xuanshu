import http from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendMessage,
  BAZI_SNAPSHOT_SCHEMA,
  buildLlmHistory,
  buildSynastryComparison,
  createCangStore,
  createPuStore,
  createRecipeStore,
  createSession,
  ensureBuiltinProviders,
  getSessionDetail,
  openXuanshuDb,
  runBestOfRound,
  runHorosaHecan,
  saveProvider,
  unwrapTurnToolsEnvelope,
  writeBaziSnapshot,
} from '../src/index.mjs'

const cleanups = []

afterEach(async () => {
  while (cleanups.length) {
    try { await cleanups.pop()() } catch { /* ignore */ }
  }
})

function makeTempDir(prefix = 'xs-hecan-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function startHttpServer(handler) {
  const srv = http.createServer(handler)
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const close = () => new Promise((r) => {
    try { srv.closeAllConnections?.() } catch { /* ignore */ }
    srv.close(r)
  })
  cleanups.push(close)
  return { port: srv.address().port, url: `http://127.0.0.1:${srv.address().port}`, close }
}

async function startMockMcp({ tools, onCall }) {
  const called = []
  const srv = await startHttpServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const rpc = JSON.parse(raw || '{}')
    if (rpc.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'mock-hecan-1' })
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
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, version: '0.57.0-mock', data: {} }) }] } }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  return { ...srv, called }
}

function seedSnapshot(dataDir, { id = 'self', label = '本人', date = '1994-05-18', time = '09:40', day = '甲辰' } = {}) {
  const snap = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id, label, relation: id === 'self' ? '本人' : '家人' },
    birth: {
      date,
      time,
      gender: '男',
      place: '浙江 · 杭州',
      longitude: 120.1551,
      latitude: 30.2741,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
    },
    pillars: { year: '甲戌', month: '己巳', day, hour: '己巳' },
    pattern: '食神格',
    dayMasterDesc: `日主${day[0]}`,
    basis: { clock: time, trueSolar: `${date} ${time}:12`, timeAlgLabel: '真太阳时（经度 + 均时差校正）' },
    horosa: { ready: true, version: '0.57.0' },
  }
  if (id === 'self') writeBaziSnapshot(dataDir, snap)
  const profDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profDir, { recursive: true })
  writeFileSync(join(profDir, `${id}.json`), `${JSON.stringify(snap, null, 2)}\n`, 'utf8')
  const indexFile = join(profDir, 'index.json')
  let profiles = [{ id, label, relation: snap.profile.relation, updatedAt: snap.generatedAt }]
  let activeId = id
  try {
    const existing = JSON.parse(readFileSync(indexFile, 'utf8'))
    if (Array.isArray(existing.profiles)) {
      profiles = [...existing.profiles.filter((p) => p.id !== id), { id, label, relation: snap.profile.relation, updatedAt: snap.generatedAt }]
      activeId = existing.activeId || id
    }
  } catch { /* ignore */ }
  writeFileSync(indexFile, `${JSON.stringify({ schema: 'xuanshu/bazi-profiles@1', activeId, profiles }, null, 2)}\n`, 'utf8')
  return snap
}

const BASE_TOOLS = [
  { name: 'horosa_hecan', description: '多技法合参模板', inputSchema: { type: 'object', properties: { query: { type: 'string' }, tools: { type: 'array' } } } },
  { name: 'horosa_cn_bazi_birth', description: '八字排盘', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_ziwei_birth', description: '紫微斗数', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_huangli', description: '黄历宜忌', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_cn_qimen', description: '奇门遁甲', inputSchema: { type: 'object', properties: { date: { type: 'string' } } } },
  { name: 'horosa_memory_record_answer', description: '写入记忆库', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_profile', description: '读写档案', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_dispatch', description: '旁路分发', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_tool_run', description: '底层直跑', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_cn_delete_cache', description: '删除缓存', inputSchema: { type: 'object', properties: {} } },
  { name: 'horosa_cn_annotated_write', description: '标注非只读', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: {} } },
]

describe('v2.1 T04 · 底座多技法合参（hecan.mjs）', () => {
  it('正常 horosa_hecan 返回收敛/分歧/口径冲突与每路依据卡，跨 SQLite 重启可回读，且兼容老数组 tool_calls_json', async () => {
    const root = makeTempDir('xs-hecan-ok-')
    const dataDir = join(root, 'data')
    const dbPath = join(root, 'xuanshu.db')
    mkdirSync(dataDir, { recursive: true })
    seedSnapshot(dataDir)

    const mcp = await startMockMcp({
      tools: BASE_TOOLS,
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
                    { tool: 'horosa_cn_bazi_birth', label: '四柱八字', status: 'done', duration_ms: 82, data: { pattern: '食神格', dayMaster: '甲木' } },
                    { tool: 'horosa_cn_ziwei_birth', label: '紫微斗数', status: 'done', duration_ms: 115, data: { mingGong: '午宫天机', career: '宜稳步深耕' } },
                  ],
                  ai_fillable: {
                    agreements: ['两路均指向今年适合积累口碑与稳步推进'],
                    disagreements: ['八字偏重守成蓄力，紫微提示下半年可主动换轨'],
                    caliber_conflicts: ['八字采用真太阳时，紫微未单独标明早晚子时切换口径'],
                  },
                },
              }),
            }],
          },
        }))
      },
    })

    const llmReqs = []
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      llmReqs.push(JSON.parse(raw || '{}'))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              convergenceSummary: '八字与紫微两路均完成排盘，整体收敛于「先稳根基、下半年择机突破」。',
              agreements: ['两路均指向今年适合积累口碑与稳步推进'],
              divergences: ['八字偏重守成蓄力，紫微提示下半年可主动换轨'],
              caliberConflicts: ['八字采用真太阳时，紫微未单独标明早晚子时切换口径'],
            }),
          },
        }],
      }))
    })

    const opened = openXuanshuDb({ dbPath })
    ensureBuiltinProviders(opened.db)
    saveProvider(opened.db, dataDir, {
      name: 'MockLLM',
      protocol: 'OpenAI 兼容',
      baseUrl: `${llm.url}/v1`,
      model: 'mock-1',
      apiKey: 'sk-hecan-test',
    })
    const cangStore = createCangStore(dataDir)
    const puStore = createPuStore(dataDir)
    const recipeStore = createRecipeStore(dataDir)
    const sess = createSession(opened.db, { title: '新问事' })

    // 写入一条老式纯数组 tool_calls_json 消息以验证 100% 向后兼容
    appendMessage(opened.db, {
      sessionId: sess.id,
      role: 'user',
      content: '看看今日黄历',
    })
    const legacyMsgId = appendMessage(opened.db, {
      sessionId: sess.id,
      role: 'assistant',
      content: '今日宜整理。',
      toolCalls: [{ id: 'tc-legacy', name: 'horosa_cn_huangli', title: '玄学底座 · horosa_cn_huangli', source: 'horosa-skill v0.57.0', status: 'done', durationMs: 30, paramsSummary: 'date=2026-12-25', resultSummary: '宜：整理' }],
    })

    const result = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      sessionId: sess.id,
      query: '今年事业转向如何把握节奏？',
      tools: ['horosa_cn_bazi_birth', 'horosa_cn_ziwei_birth'],
      maxTools: 4,
      horosaPort: mcp.port,
    })

    expect(result.ok).toBe(true)
    expect(result.hecan.layer).toBe('evidence')
    expect(result.hecan.layerLabel).toBe('底座 · 证据层')
    expect(result.hecan.convergenceState).toBe('divergent')
    expect(result.hecan.convergenceLabel).toBe('全路已返 · 存在分歧')
    expect(result.hecan.succeededCount).toBe(2)
    expect(result.hecan.absentCount).toBe(0)
    expect(result.hecan.synthesisMode).toBe('ai')
    expect(result.hecan.lanes).toHaveLength(2)
    expect(result.hecan.lanes[0].evidenceCard.status).toBe('done')
    expect(result.hecan.lanes[0].evidenceCard.source).toBe('horosa-skill v0.57.0-mock')
    expect(result.hecan.agreements).toContain('两路均指向今年适合积累口碑与稳步推进')
    expect(result.hecan.divergences).toContain('八字偏重守成蓄力，紫微提示下半年可主动换轨')
    expect(result.hecan.caliberConflicts).toContain('八字采用真太阳时，紫微未单独标明早晚子时切换口径')

    expect(mcp.called).toHaveLength(1)
    expect(mcp.called[0].name).toBe('horosa_hecan')
    expect(mcp.called[0].args.birth.date).toBe('1994-05-18')
    expect(mcp.called[0].args.max_tools).toBe(4)
    expect(llmReqs).toHaveLength(1)

    // 关闭 SQLite 后重开，验证完整回读与老数组向后兼容
    opened.close()
    const reopened = openXuanshuDb({ dbPath })
    cleanups.push(() => reopened.close())

    const detail = getSessionDetail(reopened.db, sess.id)
    const legacyMsg = detail.messages.find((m) => m.id === legacyMsgId)
    expect(legacyMsg.toolCalls).toHaveLength(1)
    expect(legacyMsg.toolCalls[0].id).toBe('tc-legacy')
    expect(legacyMsg.hecan).toBeUndefined()

    const hecanMsg = detail.messages.find((m) => m.id === result.message.id)
    expect(hecanMsg.hecan).toBeTruthy()
    expect(hecanMsg.hecan.convergenceState).toBe('divergent')
    expect(hecanMsg.hecan.lanes).toHaveLength(2)
    expect(hecanMsg.hecan.caliberConflicts).toContain('八字采用真太阳时，紫微未单独标明早晚子时切换口径')
    expect(hecanMsg.toolCalls).toHaveLength(2)

    expect(unwrapTurnToolsEnvelope('[{"id":"legacy-1"}]')).toEqual({
      toolCalls: [{ id: 'legacy-1' }],
      hecan: undefined,
    })
  })

  it('部分技法超时/失败/澄清闸时诚实标记 partial 与 absentCount，保留成功路并拦截 LLM 假收敛表述', async () => {
    const root = makeTempDir('xs-hecan-partial-')
    const dataDir = join(root, 'data')
    mkdirSync(dataDir, { recursive: true })
    seedSnapshot(dataDir)

    const mcp = await startMockMcp({
      tools: BASE_TOOLS,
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
                  lanes: [
                    { tool: 'horosa_cn_bazi_birth', label: '八字', status: 'done', duration_ms: 60, data: { pattern: '食神格' } },
                    { tool: 'horosa_cn_qimen', label: '奇门', status: 'timeout', duration_ms: 20000, error_message: '起局超时' },
                    {
                      tool: 'horosa_cn_ziwei_birth',
                      label: '紫微',
                      error: {
                        code: 'agent_guidance.required',
                        message: 'missing timezone',
                        details: { agent_recovery: { prompt_to_user: '请确认紫微使用的时区口径。' } },
                      },
                    },
                  ],
                  disagreements: ['八字已出盘，但缺席两路无法交叉核验'],
                },
              }),
            }],
          },
        }))
      },
    })

    // 故意让 mock LLM 违规输出“全路收敛”，验证防线会强制追加缺席披露
    const llm = await startHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              convergenceSummary: '目前各路结果已全路收敛，完全一致。',
              agreements: [],
              divergences: [],
              caliberConflicts: [],
            }),
          },
        }],
      }))
    })

    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    saveProvider(opened.db, dataDir, {
      name: 'MockLLM',
      protocol: 'OpenAI 兼容',
      baseUrl: `${llm.url}/v1`,
      model: 'mock-1',
      apiKey: 'sk-hecan-partial',
    })
    const sess = createSession(opened.db, { title: '部分缺席测试' })

    const res = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      sessionId: sess.id,
      query: '下个月签约吉凶',
      tools: ['horosa_cn_bazi_birth', 'horosa_cn_qimen', 'horosa_cn_ziwei_birth'],
      horosaPort: mcp.port,
    })

    expect(res.ok).toBe(true)
    expect(res.hecan.status).toBe('partial')
    expect(res.hecan.convergenceState).toBe('partial')
    expect(res.hecan.totalCount).toBe(3)
    expect(res.hecan.succeededCount).toBe(1)
    expect(res.hecan.absentCount).toBe(2)
    expect(res.hecan.lanes.find((l) => l.tool === 'horosa_cn_bazi_birth')?.status).toBe('done')
    expect(res.hecan.lanes.find((l) => l.tool === 'horosa_cn_qimen')?.status).toBe('timeout')
    expect(res.hecan.lanes.find((l) => l.tool === 'horosa_cn_ziwei_birth')?.status).toBe('gate')
    expect(res.hecan.convergenceSummary).toContain('2 路')
    expect(res.hecan.convergenceSummary).toContain('未达到全路收敛')
    expect(res.hecan.divergences).toContain('八字已出盘，但缺席两路无法交叉核验')
  })

  it('无可用 LLM 或 LLM 返回非 JSON 时回落 deterministic 摘要；底座未暴露 horosa_hecan 时自动并发回退只读工具', async () => {
    const root = makeTempDir('xs-hecan-fallback-')
    const dataDir = join(root, 'data')
    mkdirSync(dataDir, { recursive: true })

    // 故意移除 horosa_hecan，模拟精简版底座；且让奇门返回失败
    const fallbackTools = BASE_TOOLS.filter((t) => t.name !== 'horosa_hecan')
    const mcp = await startMockMcp({
      tools: fallbackTools,
      onCall(rpc, res) {
        if (rpc.params?.name === 'horosa_cn_qimen') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, error: { code: -32000, message: '起局服务繁忙' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, version: '0.57.0-mock', data: { yi: ['整理', '复盘'] } }) }] },
        }))
      },
    })

    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    const sess = createSession(opened.db, { title: '并发回退' })

    // 无可用 LLM + 无出生快照
    const noLlmRes = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      sessionId: sess.id,
      query: '本周适不适合整理旧项目',
      tools: ['horosa_cn_huangli', 'horosa_cn_qimen'],
      horosaPort: mcp.port,
    })

    expect(noLlmRes.ok).toBe(true)
    expect(noLlmRes.hecan.mode).toBe('concurrent_fallback')
    expect(noLlmRes.hecan.synthesisMode).toBe('deterministic')
    expect(noLlmRes.hecan.birthBasis.used).toBe(false)
    expect(noLlmRes.hecan.convergenceState).toBe('partial')
    expect(noLlmRes.hecan.succeededCount).toBe(1)
    expect(noLlmRes.hecan.absentCount).toBe(1)
    expect(mcp.called.map((c) => c.name).sort()).toEqual(['horosa_cn_huangli', 'horosa_cn_qimen'])

    // 配置返回非 JSON 的 LLM，验证回落 deterministic
    const badLlm = await startHttpServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: '抱歉，我输出了一段非JSON纯文本。' } }] }))
    })
    saveProvider(opened.db, dataDir, {
      name: 'BadJsonLLM',
      protocol: 'OpenAI 兼容',
      baseUrl: `${badLlm.url}/v1`,
      model: 'mock-bad',
      apiKey: 'sk-bad',
    })
    const badRes = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      sessionId: sess.id,
      query: '再测一次非 JSON 回落',
      tools: ['horosa_cn_huangli', 'horosa_cn_qimen'],
      horosaPort: mcp.port,
    })
    expect(badRes.hecan.synthesisMode).toBe('deterministic')
    expect(badRes.hecan.synthesisNote).toContain('未返回 JSON')
  })

  it('底座离线时诚实返回 HOROSA_OFFLINE 与恢复提示，不编造结果', async () => {
    const root = makeTempDir('xs-hecan-off-')
    const dataDir = join(root, 'data')
    mkdirSync(dataDir, { recursive: true })
    const probe = await startHttpServer((_req, res) => res.end())
    const freePort = probe.port
    await probe.close()

    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    const sess = createSession(opened.db, { title: '离线验证' })

    const res = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      sessionId: sess.id,
      query: '测一下离线提示',
      tools: ['horosa_cn_huangli', 'horosa_cn_qimen'],
      horosaPort: freePort,
    })

    expect(res.ok).toBe(false)
    expect(res.status).toBe('offline')
    expect(res.errorCode).toBe('HOROSA_OFFLINE')
    expect(res.hecan.convergenceState).toBe('offline')
    expect(res.hecan.recoveryHint).toContain('设置 → 玄学底座')
    expect(res.hecan.lanes).toHaveLength(0)

    const detail = getSessionDetail(opened.db, sess.id)
    const asst = detail.messages.find((m) => m.id === res.message.id)
    expect(asst.status).toBe('error')
    expect(asst.hecan.status).toBe('offline')
    expect(asst.toolCalls[0].errorCode).toBe('HOROSA_OFFLINE')
  })

  it('安全硬拦：写操作、记忆/档案/旁路工具、非只读注解、藏库路径/挂载、凭据与 ~/.dsh 均被拦截', async () => {
    const root = makeTempDir('xs-hecan-sec-')
    const dataDir = join(root, 'data')
    const cangDir = join(root, 'cang-secret')
    const cangFile = join(cangDir, 'diary.md')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(cangDir, { recursive: true })
    writeFileSync(cangFile, 'TOP_SECRET_DIARY')
    const cangStore = createCangStore(dataDir)
    const registered = cangStore.register({ path: cangFile, name: '私密日记', tags: ['私'] })

    const mcp = await startMockMcp({ tools: BASE_TOOLS })
    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    const sess = createSession(opened.db, { title: '安全拦截' })

    const baseCtx = {
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore,
      sessionId: sess.id,
      horosaPort: mcp.port,
    }

    const forbiddenPayloads = [
      { query: '测试写操作', tools: ['horosa_cn_delete_cache'] },
      { query: '测试记忆工具', tools: ['horosa_memory_record_answer'] },
      { query: '测试短名记忆工具', tools: ['memory_manage'] },
      { query: '测试档案工具', tools: ['horosa_profile'] },
      { query: '测试旁路工具', tools: ['horosa_dispatch'] },
      { query: '测试直跑工具', tools: ['horosa_tool_run'] },
      { query: '测试未公开八字直连', tools: ['horosa_cn_bazi_direct'] },
      { query: '测试非只读注解', tools: ['horosa_cn_annotated_write'] },
      { query: `分析 ${cangFile}`, tools: ['horosa_cn_huangli'] },
      { query: '读取 ~/.dsh/config.json', tools: ['horosa_cn_huangli'] },
      { query: '导出 credentials/horosa-mcp.token', tools: ['horosa_cn_huangli'] },
      { query: '正常问题但带藏库挂载', tools: ['horosa_cn_huangli'], mountedIds: [`cang-${registered.id}`] },
    ]

    for (const payload of forbiddenPayloads) {
      await expect(
        runHorosaHecan({ ...baseCtx, ...payload }),
        `payload should be blocked: ${JSON.stringify(payload)}`,
      ).rejects.toMatchObject({ code: 'POLICY_BLOCKED', statusCode: 403 })
    }
    expect(mcp.called).toHaveLength(0)
  })

  it('支持指定 profileId，并与多 AI 合参 bestOf 共存；buildLlmHistory 携带精简 hecan 依据', async () => {
    const root = makeTempDir('xs-hecan-coexist-')
    const dataDir = join(root, 'data')
    mkdirSync(dataDir, { recursive: true })
    seedSnapshot(dataDir, { id: 'self', label: '本人', date: '1994-05-18', day: '甲辰' })
    seedSnapshot(dataDir, { id: 'partner', label: '林晚', date: '1996-08-12', day: '庚午' })

    const mcp = await startMockMcp({
      tools: BASE_TOOLS,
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
                    { tool: 'horosa_cn_bazi_birth', label: '八字', status: 'done', data: { dayPillar: '庚午' } },
                    { tool: 'horosa_cn_qimen', label: '奇门', status: 'error', error_message: '未完成起局' },
                  ],
                  ai_fillable: {
                    agreements: ['主方向宜求稳'],
                    disagreements: ['奇门缺席待补'],
                    caliber_conflicts: ['林晚命盘与本人分盘调用'],
                  },
                },
              }),
            }],
          },
        }))
      },
    })

    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      const body = JSON.parse(raw || '{}')
      const sys = body.messages?.[0]?.content || ''
      res.writeHead(200, { 'content-type': 'application/json' })
      if (sys.includes('底座多技法合参')) {
        res.end(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                convergenceSummary: '八字完成，奇门缺席 1 路，未达全路收敛。',
                agreements: ['主方向宜求稳'],
                divergences: ['奇门缺席待补'],
                caliberConflicts: ['林晚命盘与本人分盘调用'],
              }),
            },
          }],
        }))
      } else if (sys.includes('合参判官')) {
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ recommendedId: 'x', reason: 'fallback' }) } }] }))
      } else {
        res.end(JSON.stringify({ choices: [{ message: { content: '多 AI 合参候选建议正文' } }] }))
      }
    })

    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    saveProvider(opened.db, dataDir, {
      name: 'MockLLM',
      protocol: 'OpenAI 兼容',
      baseUrl: `${llm.url}/v1`,
      model: 'mock-1',
      apiKey: 'sk-coexist',
    })
    const puStore = createPuStore(dataDir)
    const recipeStore = createRecipeStore(dataDir)
    const cangStore = createCangStore(dataDir)
    const sess = createSession(opened.db, { title: '双层并存会话' })

    const hecanRes = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      sessionId: sess.id,
      query: '看林晚近期协作节奏',
      tools: ['horosa_cn_bazi_birth', 'horosa_cn_qimen'],
      profileId: 'partner',
      horosaPort: mcp.port,
    })
    expect(mcp.called[0].args.birth.date).toBe('1996-08-12')
    expect(hecanRes.hecan.birthBasis.label).toBe('林晚')

    // 同一会话内再跑一轮输出层「多 AI 合参」，确保两层互不覆盖、互不混淆
    const boRes = await runBestOfRound({
      db: opened.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      sessionId: sess.id,
      prompt: '基于以上给出两个执行方案',
      laneCount: 2,
    })
    expect(boRes.runId).toBeTruthy()

    const detail = getSessionDetail(opened.db, sess.id)
    const hecanMsg = detail.messages.find((m) => m.id === hecanRes.message.id)
    const boMsg = detail.messages.find((m) => m.id === boRes.messageId)
    expect(hecanMsg.hecan).toBeTruthy()
    expect(hecanMsg.bestOf).toBeUndefined()
    expect(boMsg.bestOf).toBeTruthy()
    expect(boMsg.hecan).toBeUndefined()

    const history = buildLlmHistory(detail, 10)
    const hecanHistoryMsg = history.find((m) => m.role === 'assistant' && m.content.includes('底座多技法合参（证据层）'))
    expect(hecanHistoryMsg).toBeTruthy()
    expect(hecanHistoryMsg.content).toContain('缺席=1路')
    expect(hecanHistoryMsg.content).toContain('分歧=')
    expect(hecanHistoryMsg.content).toContain('口径冲突=')
  })

  it('无分歧且无口径冲突的全路成功标记 converged；合盘会话内发起 hecan 会把 synastry 快照带入上下文与 LLM system prompt', async () => {
    const root = makeTempDir('xs-hecan-syn-')
    const dataDir = join(root, 'data')
    mkdirSync(dataDir, { recursive: true })
    seedSnapshot(dataDir, { id: 'self', label: '本人', date: '1994-05-18', day: '甲辰' })
    seedSnapshot(dataDir, { id: 'partner', label: '林晚', date: '1996-08-12', day: '庚午' })

    const synRes = await buildSynastryComparison(dataDir, ['self', 'partner'], { useHorosa: false })
    expect(synRes.ok).toBe(true)

    const mcp = await startMockMcp({
      tools: BASE_TOOLS,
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
                    { tool: 'horosa_cn_bazi_birth', label: '八字', status: 'done', data: { pattern: '食神格' } },
                    { tool: 'horosa_cn_ziwei_birth', label: '紫微', status: 'done', data: { mingGong: '午宫天机' } },
                  ],
                  ai_fillable: {
                    agreements: ['两路均指向合作互补'],
                    disagreements: [],
                    caliber_conflicts: [],
                  },
                },
              }),
            }],
          },
        }))
      },
    })

    const llmReqs = []
    const llm = await startHttpServer(async (req, res) => {
      let raw = ''
      for await (const chunk of req) raw += chunk.toString('utf8')
      llmReqs.push(JSON.parse(raw || '{}'))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              convergenceSummary: '两路结果基本一致，合作互补。',
              agreements: ['两路均指向合作互补'],
              divergences: [],
              caliberConflicts: [],
            }),
          },
        }],
      }))
    })

    const opened = openXuanshuDb({ dbPath: ':memory:' })
    cleanups.push(() => opened.close())
    ensureBuiltinProviders(opened.db)
    saveProvider(opened.db, dataDir, {
      name: 'MockLLM',
      protocol: 'OpenAI 兼容',
      baseUrl: `${llm.url}/v1`,
      model: 'mock-1',
      apiKey: 'sk-hecan-syn',
    })
    const sess = createSession(opened.db, { title: '合盘合参', synastry: synRes.synastry })

    const res = await runHorosaHecan({
      db: opened.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      sessionId: sess.id,
      query: '看双方协作节奏是否收敛',
      tools: ['horosa_cn_bazi_birth', 'horosa_cn_ziwei_birth'],
      horosaPort: mcp.port,
    })

    expect(res.ok).toBe(true)
    expect(res.hecan.convergenceState).toBe('converged')
    expect(res.hecan.convergenceLabel).toBe('全路已返 · 基本收敛')
    expect(llmReqs).toHaveLength(1)
    const systemPrompt = llmReqs[0].messages?.[0]?.content || ''
    expect(systemPrompt).toContain('合盘')
    expect(systemPrompt).toContain('林晚')
    const detail = getSessionDetail(opened.db, sess.id)
    const hecanMsg = detail.messages.find((m) => m.id === res.message.id)
    expect(hecanMsg.contextSnapshot?.synastry?.participants?.map((p) => p.label)).toEqual(['本人', '林晚'])
  })
})
