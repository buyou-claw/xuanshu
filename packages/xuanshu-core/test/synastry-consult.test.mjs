import http from 'node:http'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendMessage,
  BAZI_PROFILES_SCHEMA,
  BAZI_SNAPSHOT_SCHEMA,
  buildLlmHistory,
  buildSynastryComparison,
  buildTurnContext,
  createCangStore,
  createPuStore,
  createRecipeStore,
  createSession,
  deleteBaziProfile,
  ensureBuiltinProviders,
  getSessionDetail,
  listSessions,
  openXuanshuDb,
  runBestOfRound,
  saveProvider,
  SCHEMA_VERSION,
  writeBaziSnapshot,
} from '../src/index.mjs'

const cleanups = []
afterEach(async () => {
  while (cleanups.length) {
    try { await cleanups.pop()() } catch { /* ignore */ }
  }
})

function makeTempDir(prefix = 'xs-syn-consult-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeRichSnapshot({ id, label, relation, gender = '男', date, time, place, longitude, latitude, pillars }) {
  return {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id, label, relation },
    birth: { date, time, gender, place, longitude, latitude, zone: 'Asia/Shanghai', timeAlg: 0 },
    pillars,
    pattern: '食神格',
    dayMasterDesc: `日主${pillars.day[0]}`,
    basis: {
      clock: time,
      trueSolar: `${date} ${time}:12`,
      timeAlgLabel: '真太阳时（经度 + 均时差校正）',
    },
    horosa: { ready: true, version: '0.57.0' },
  }
}

function seedTwoProfiles(dataDir) {
  const self = makeRichSnapshot({
    id: 'self',
    label: '本人',
    relation: '本人',
    date: '1994-05-18',
    time: '09:40',
    place: '浙江 · 杭州',
    longitude: 120.1551,
    latitude: 30.2741,
    pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
  })
  const partner = makeRichSnapshot({
    id: 'partner',
    label: '林晚',
    relation: '伴侣',
    gender: '女',
    date: '1996-08-12',
    time: '14:20',
    place: '上海',
    longitude: 121.4737,
    latitude: 31.2304,
    pillars: { year: '丙子', month: '丙申', day: '庚午', hour: '癸未' },
  })
  writeBaziSnapshot(dataDir, self)
  const profDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profDir, { recursive: true })
  writeFileSync(join(profDir, 'self.json'), `${JSON.stringify(self, null, 2)}\n`, 'utf8')
  writeFileSync(join(profDir, 'partner.json'), `${JSON.stringify(partner, null, 2)}\n`, 'utf8')
  writeFileSync(
    join(profDir, 'index.json'),
    `${JSON.stringify({
      schema: BAZI_PROFILES_SCHEMA,
      activeId: 'self',
      profiles: [
        { id: 'self', label: '本人', relation: '本人', updatedAt: self.generatedAt },
        { id: 'partner', label: '林晚', relation: '伴侣', updatedAt: partner.generatedAt },
      ],
    }, null, 2)}\n`,
    'utf8',
  )
}

async function startCapturingOpenAi() {
  const requests = []
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const body = JSON.parse(raw || '{}')
    requests.push(body)
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    const userText = body.messages?.[body.messages.length - 1]?.content || ''
    const content = body.response_format?.type === 'json_object'
      ? JSON.stringify({ recommendedId: (userText.match(/id=(cand-[a-z0-9]+)/) || [])[1] || '', reason: '清晰' })
      : '收到合盘依据，以下为分析要点。'
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => srv.close(resolve)))
  return { baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, requests }
}

describe('xuanshu-core · SQLite v2→v3 迁移与合盘会话自足持久化', () => {
  it('从真实 v2 老库无缝升级到 v3 不丢数据，并新增 synastry_json 列', () => {
    const dbPath = join(makeTempDir('xs-db-v2-'), 'xuanshu.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'consult', title TEXT NOT NULL,
        checked_pus_json TEXT NOT NULL DEFAULT '[]', mounted_items_json TEXT NOT NULL DEFAULT '[]',
        unread INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        tool_calls_json TEXT, approval_json TEXT, status TEXT NOT NULL DEFAULT 'done', created_at TEXT NOT NULL
      );
      CREATE TABLE context_snapshots (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, message_id TEXT,
        baseplate_included INTEGER NOT NULL DEFAULT 0, digao_included INTEGER NOT NULL DEFAULT 0,
        pus_json TEXT NOT NULL DEFAULT '[]', mounts_json TEXT NOT NULL DEFAULT '[]',
        kept_chars INTEGER NOT NULL DEFAULT 0, budget_chars INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
      CREATE TABLE bestof_runs (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_message_id TEXT NOT NULL,
        lanes_json TEXT NOT NULL, judge_mode TEXT, judge_reason TEXT,
        adopted_candidate_id TEXT, rejected INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'running', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE kv_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE VIRTUAL TABLE messages_fts USING fts5(content, content='messages', content_rowid='rowid');
      INSERT INTO schema_migrations VALUES (1, 'v2-initial-schema', '2026-12-01T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (2, 'v2-kv-settings', '2026-12-02T00:00:00.000Z');
      INSERT INTO sessions VALUES ('sess-old', 'consult', '旧会话', '[]', '[]', 0, 0, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
      INSERT INTO messages VALUES ('msg-old', 'sess-old', 'user', '旧消息内容', NULL, NULL, 'done', '2026-12-10T00:00:00.000Z');
      INSERT INTO context_snapshots VALUES ('ctx-old', 'sess-old', 'msg-old', 1, 1, '[]', '[]', 0, 8000, '2026-12-10T00:00:00.000Z');
      INSERT INTO kv_settings VALUES ('exclude_rules', '*.log', '2026-12-10T00:00:00.000Z');
    `)
    raw.close()

    const migrated = openXuanshuDb({ dbPath })
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(3)
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION)
    expect(
      migrated.db.prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version = 3').get().count,
    ).toBe(1)
    expect(migrated.db.prepare('SELECT title FROM sessions WHERE id = ?').get('sess-old').title).toBe('旧会话')
    expect(migrated.db.prepare('SELECT content FROM messages WHERE id = ?').get('msg-old').content).toBe('旧消息内容')
    expect(migrated.db.prepare('SELECT value FROM kv_settings WHERE key = ?').get('exclude_rules').value).toBe('*.log')

    const detail = getSessionDetail(migrated.db, 'sess-old')
    expect(detail.synastry).toBeNull()
    expect(detail.messages).toHaveLength(1)
    expect(detail.messages[0].contextSnapshot.synastry).toBeUndefined()
    migrated.close()
  })

  it('合盘开问不插入伪造 user 消息；追问与多 AI 合参均注入依据；删档并重启后仍完整可读', async () => {
    const dataDir = makeTempDir('xs-syn-full-')
    const dbPath = join(dataDir, 'xuanshu.db')
    seedTwoProfiles(dataDir)
    const mockLlm = await startCapturingOpenAi()

    const synRes = await buildSynastryComparison(dataDir, ['self', 'partner'], { useHorosa: false, nowYear: 2026 })
    expect(synRes.ok).toBe(true)

    const h1 = openXuanshuDb({ dbPath })
    ensureBuiltinProviders(h1.db)
    saveProvider(h1.db, dataDir, {
      name: 'CaptureMock',
      protocol: 'OpenAI 兼容',
      baseUrl: mockLlm.baseUrl,
      model: 'mock-gpt',
      apiKey: 'sk-test-synastry',
      isDefault: true,
    })
    const puStore = createPuStore(dataDir)
    const recipeStore = createRecipeStore(dataDir)
    const cangStore = createCangStore(dataDir)

    const sess = createSession(h1.db, { synastry: synRes.synastry })
    expect(sess.title).toContain('本人')
    expect(sess.title).toContain('林晚')
    // 绝不伪造 role === 'user' 的消息
    expect(sess.messages).toHaveLength(0)
    expect(sess.synastry.participants).toHaveLength(2)
    expect(listSessions(h1.db).find((s) => s.id === sess.id).hasSynastry).toBe(true)
    expect(buildLlmHistory(sess)).toEqual([])

    const turnCtx = buildTurnContext({
      db: h1.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      synastry: sess.synastry,
    })
    expect(turnCtx.systemPrompt).toContain('本次合盘对照依据')
    expect(turnCtx.systemPrompt).toContain('林晚')
    expect(turnCtx.systemPrompt).toContain('庚午')
    expect(turnCtx.snapshot.synastry.id).toBe(synRes.synastry.id)

    appendMessage(h1.db, { sessionId: sess.id, role: 'user', content: '我们合作分工怎么安排更好？' })
    appendMessage(h1.db, {
      sessionId: sess.id,
      role: 'assistant',
      content: '建议先明确决策权边界。',
      contextSnapshot: turnCtx.snapshot,
    })

    // 多 AI 合参两路均收到合盘依据
    await runBestOfRound({
      db: h1.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      sessionId: sess.id,
      prompt: '从风险与长期看该如何磨合？',
      laneCount: 2,
    })
    const laneRequests = mockLlm.requests.filter((r) => !r.response_format)
    expect(laneRequests).toHaveLength(2)
    for (const req of laneRequests) {
      const sysMsg = req.messages.find((m) => m.role === 'system')?.content || ''
      expect(sysMsg).toContain('本次合盘对照依据')
      expect(sysMsg).toContain('林晚')
      expect(sysMsg).toContain('庚午')
    }
    h1.close()

    // 删除非本人命盘档案并重启 SQLite
    deleteBaziProfile(dataDir, 'partner')
    const h2 = openXuanshuDb({ dbPath })
    const reloaded = getSessionDetail(h2.db, sess.id)
    expect(reloaded.synastry.participants).toHaveLength(2)
    expect(reloaded.synastry.participants.map((p) => p.label)).toEqual(['本人', '林晚'])
    expect(reloaded.messages[0].role).toBe('user')
    expect(reloaded.messages[0].content).toBe('我们合作分工怎么安排更好？')
    expect(reloaded.messages[1].contextSnapshot.synastry.participants[1].pillars.day).toBe('庚午')
    expect(reloaded.messages[3].contextSnapshot.synastry.participants[1].label).toBe('林晚')

    // 删档后仍可继续装配追问上下文而不报错
    const followupCtx = buildTurnContext({
      db: h2.db,
      dataDir,
      puStore,
      recipeStore,
      cangStore,
      synastry: reloaded.synastry,
    })
    expect(followupCtx.systemPrompt).toContain('林晚')
    expect(followupCtx.systemPrompt).toContain('庚午')
    h2.close()
  })
})
