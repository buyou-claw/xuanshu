import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createCangStore } from '../src/cang.mjs'
import { buildLlmHistory, buildTurnContext, createSession, appendMessage, getSessionDetail } from '../src/consult.mjs'
import { backupDataDir, getDataOverview } from '../src/data.mjs'
import { openXuanshuDb } from '../src/db.mjs'
import { createPuStore } from '../src/pu.mjs'
import { commitSediment } from '../src/sediment.mjs'
import { decideBestOf } from '../src/bestof.mjs'
import { addProject, listShiji, removeProject, scanProjectsIntoShiji, setExcludeRules } from '../src/shiji-digao.mjs'
import { createRecipeStore } from '../src/recipes.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) {
    const fn = cleanups.pop()
    try { fn() } catch { /* ignore */ }
  }
})

describe('v2 安全边界与隔离不变量', () => {
  it('藏库拒收谱目录内路径，并阻止 AI 接触藏库文件', () => {
    const root = mkdtempSync(join(tmpdir(), 'xs-sec-cang-'))
    const dataDir = join(root, 'data')
    const outsideDir = join(root, 'private')
    mkdirSync(join(dataDir, 'pus', 'work'), { recursive: true })
    mkdirSync(outsideDir, { recursive: true })
    const puFile = join(dataDir, 'pus', 'work', 'body.md')
    const secretFile = join(outsideDir, 'diary.txt')
    writeFileSync(puFile, 'pu body')
    writeFileSync(secretFile, 'PRIVATE_MARKER')
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))

    const cang = createCangStore(dataDir)
    expect(cang.validatePath(puFile).valid).toBe(false)
    expect(cang.validatePath(dataDir).valid).toBe(false)
    expect(cang.validatePath(root).valid).toBe(false)
    expect(cang.validatePath('relative/path.txt').valid).toBe(false)
    expect(cang.register({ path: secretFile, name: '私密日记', tags: ['私'] }).valid).toBe(true)
    expect(cang.isBlockedForAi(secretFile)).toBe(true)
    expect(cang.isBlockedForAi(join(dataDir, 'cang', 'registry.jsonl'))).toBe(true)
    expect(cang.isBlockedForAi(puFile)).toBe(false)

    // 扫描目录硬拒与已登记藏库重叠的路径（防止经事记/底稿旁路进 AI）
    const dbHandle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    try {
      expect(() => addProject(dbHandle.db, { name: '偷渡藏库', path: outsideDir }, { cangStore: cang })).toThrow(/藏库/)
    } finally {
      dbHandle.close()
    }
  })

  it('备份返回 8 品类、排除 credentials/ 与 horosa/、不跟随符号链接并生成准确 SHA256SUMS', () => {
    const root = mkdtempSync(join(tmpdir(), 'xs-sec-backup-'))
    const dataDir = join(root, 'data')
    const backupTarget = join(root, 'backups')
    const outsideFile = join(root, 'outside.txt')
    mkdirSync(join(dataDir, 'pus', 'demo'), { recursive: true })
    mkdirSync(join(dataDir, 'credentials'), { recursive: true })
    mkdirSync(join(dataDir, 'horosa'), { recursive: true })
    mkdirSync(join(dataDir, 'runtime'), { recursive: true })
    writeFileSync(join(dataDir, 'pus', 'demo', 'body.md'), '# hello\n')
    writeFileSync(join(dataDir, 'credentials', 'providers.json'), '{"secret":"DO_NOT_COPY"}')
    writeFileSync(join(dataDir, 'credentials', 'horosa-mcp.token'), 'TOKEN_DO_NOT_COPY')
    writeFileSync(join(dataDir, 'horosa', 'serve.log'), 'log line')
    writeFileSync(join(dataDir, 'runtime', 'horosa-lease.json'), '{"pid":123}')
    writeFileSync(join(dataDir, 'runtime', 'horosa-keeper.log'), 'keeper log')
    const liveHandle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    cleanups.push(() => { try { liveHandle.close() } catch { /* ignore */ } })
    const sess = createSession(liveHandle.db, { title: 'WAL实时快照测试' })
    appendMessage(liveHandle.db, { sessionId: sess.id, role: 'user', content: 'wal_uncheckpointed_marker_42' })
    writeFileSync(outsideFile, 'EXTERNAL_LINK_TARGET')
    let symlinkCreated = false
    try {
      symlinkSync(outsideFile, join(dataDir, 'pus', 'demo', 'linked.txt'), 'file')
      symlinkCreated = true
    } catch { /* 无权限创建文件符号链接时跳过该断言 */ }
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))

    const overview = getDataOverview(dataDir)
    expect(overview.categories).toHaveLength(8)
    expect(overview.categories.some((c) => c.name === '凭据与密钥' && c.sizeLabel === '已排除')).toBe(true)
    expect(overview.categories.some((c) => c.name === '底座日志与缓存')).toBe(true)

    const result = backupDataDir({ dataDir, targetDir: backupTarget })
    expect(existsSync(join(result.backupRoot, 'credentials', 'providers.json'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'credentials', 'horosa-mcp.token'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'horosa', 'serve.log'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'runtime', 'horosa-lease.json'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'runtime', 'horosa-keeper.log'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'xuanshu.db-wal'))).toBe(false)
    expect(existsSync(join(result.backupRoot, 'xuanshu.db-shm'))).toBe(false)
    if (symlinkCreated) {
      expect(existsSync(join(result.backupRoot, 'pus', 'demo', 'linked.txt'))).toBe(false)
    }
    expect(() => backupDataDir({ dataDir, targetDir: join(dataDir, 'nested-backup') })).toThrow(/不能位于数据目录内部/)

    const sums = readFileSync(result.shaFile, 'utf8').trim().split('\n')
    expect(sums.length).toBe(result.copiedCount)
    for (const line of sums) {
      const [hash, rel] = line.split('  ')
      expect(rel).not.toMatch(/credentials|horosa|runtime/)
      const actual = createHash('sha256').update(readFileSync(join(result.backupRoot, rel))).digest('hex')
      expect(actual).toBe(hash)
    }

    const restoredDb = openXuanshuDb({ dbPath: join(result.backupRoot, 'xuanshu.db') })
    try {
      const msg = restoredDb.db.prepare("SELECT content FROM messages WHERE content = 'wal_uncheckpointed_marker_42'").get()
      expect(msg?.content).toBe('wal_uncheckpointed_marker_42')
    } finally {
      restoredDb.close()
    }
  })

  it('谱写入与沉淀写入硬拒未确认请求', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-sec-pu-'))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const puStore = createPuStore(dataDir)
    expect(() => puStore.save({ title: '测试谱', body: '内容' }, { confirmed: false })).toThrow(/确认/)
    expect(() => commitSediment({ db: handle.db, puStore, draftId: 'sed-missing', confirmed: false })).toThrow(/确认/)
    expect(() => puStore.remove('../cang')).toThrow(/越界|无效/)
    expect(() => puStore.remove('_BASE')).toThrow(/只读|底座/)
    expect(() => puStore.read('..%2Fcang')).toThrow(/越界|无效/)
    expect(() => puStore.save({ slug: '_BASE', title: '覆盖尝试', body: 'bad' }, { confirmed: true })).toThrow(/只读|底座/)
    expect(() => puStore.save({ title: '_base', body: 'bad' }, { confirmed: true })).toThrow(/_base/)
  })

  it('合参后端拒绝采用失败或空正文候选，且拒绝在全路失败时合并或对已取消轮次拍板', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-sec-bo-guard-'))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))
    const sess = createSession(handle.db, { title: '合参保护测试' })
    const now = new Date().toISOString()
    handle.db.prepare('INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, rejected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bo-fail', sess.id, 'm-x', '{}', 'done', 0, now, now)
    handle.db.prepare('INSERT INTO bestof_candidates (id, run_id, lane_index, provider_label, model_label, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('c-fail', 'bo-fail', 0, 'P1', 'M1', '', 'failed', now)
    expect(() => decideBestOf(handle.db, 'bo-fail', { action: 'adopt', candidateId: 'c-fail' })).toThrow(/失败|为空/)
    expect(() => decideBestOf(handle.db, 'bo-fail', { action: 'merge' })).toThrow(/没有成功/)

    handle.db.prepare('INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, rejected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bo-cancel', sess.id, 'm-y', '{}', 'cancelled', 0, now, now)
    expect(() => decideBestOf(handle.db, 'bo-cancel', { action: 'reject' })).toThrow(/已取消/)
  })

  it('getSessionDetail + buildLlmHistory 丢弃否决/待定合参整轮，仅透传已采用或合并稿', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-sec-bo-'))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const sess = createSession(handle.db, { title: '合参历史测试' })
    const now = new Date().toISOString()

    // 轮 1：已否决（连同提问一起剔除，不留悬空 user 消息）
    appendMessage(handle.db, { sessionId: sess.id, role: 'user', content: 'ORPHAN_REJECTED_Q' })
    const m1 = appendMessage(handle.db, { sessionId: sess.id, role: 'assistant', content: '合参占位一' })
    handle.db.prepare('INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, rejected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bo-1', sess.id, m1, '{}', 'done', 1, now, now)
    handle.db.prepare('INSERT INTO bestof_candidates (id, run_id, lane_index, provider_label, model_label, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('c-1', 'bo-1', 0, 'P1', 'M1', 'REJECTED_SECRET_DRAFT', 'done', now)

    // 轮 2：已采用 c-2b
    appendMessage(handle.db, { sessionId: sess.id, role: 'user', content: '问题二' })
    const m2 = appendMessage(handle.db, { sessionId: sess.id, role: 'assistant', content: '合参占位二' })
    handle.db.prepare('INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, adopted_candidate_id, rejected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bo-2', sess.id, m2, '{}', 'done', 'c-2b', 0, now, now)
    handle.db.prepare('INSERT INTO bestof_candidates (id, run_id, lane_index, provider_label, model_label, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('c-2a', 'bo-2', 0, 'P1', 'M1', 'UNADOPTED_LANE_A', 'done', now)
    handle.db.prepare('INSERT INTO bestof_candidates (id, run_id, lane_index, provider_label, model_label, content, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('c-2b', 'bo-2', 1, 'P2', 'M2', 'ADOPTED_WINNER_B', 'done', now)

    // 轮 3：已合并
    appendMessage(handle.db, { sessionId: sess.id, role: 'user', content: '问题三' })
    const m3 = appendMessage(handle.db, { sessionId: sess.id, role: 'assistant', content: '合参占位三' })
    handle.db.prepare('INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, rejected, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run('bo-3', sess.id, m3, JSON.stringify({ mergedContent: 'MERGED_FINAL_DRAFT' }), 'done', 0, now, now)

    const loaded = getSessionDetail(handle.db, sess.id)
    const history = buildLlmHistory(loaded)
    const joined = history.map((h) => h.content).join('\n')
    expect(joined).toContain('ADOPTED_WINNER_B')
    expect(joined).toContain('MERGED_FINAL_DRAFT')
    expect(joined).not.toContain('UNADOPTED_LANE_A')
    expect(joined).not.toContain('REJECTED_SECRET_DRAFT')
    expect(joined).not.toContain('ORPHAN_REJECTED_Q')
    expect(joined).not.toContain('合参占位一')
    // 严格交替 user / assistant（避免 Anthropic API 400）
    expect(history.map((h) => h.role)).toEqual(['user', 'assistant', 'user', 'assistant'])
  })

  it('临时挂载预算跨多挂载项强制总上限 8000 字', () => {
    const root = mkdtempSync(join(tmpdir(), 'xs-sec-budget-'))
    const dataDir = join(root, 'data')
    const ws1 = join(root, 'ws1')
    const ws2 = join(root, 'ws2')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(ws1, { recursive: true })
    mkdirSync(ws2, { recursive: true })
    writeFileSync(join(ws1, 'README.md'), 'A'.repeat(6000))
    writeFileSync(join(ws2, 'README.md'), 'B'.repeat(6000))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))

    const p1 = addProject(handle.db, { name: 'ws1', path: ws1 })
    const p2 = addProject(handle.db, { name: 'ws2', path: ws2 })
    const ctx = buildTurnContext({
      db: handle.db,
      dataDir,
      puStore: createPuStore(dataDir),
      recipeStore: createRecipeStore(dataDir),
      cangStore: createCangStore(dataDir),
      mountedIds: [`mnt-proj-${p1.id}`, `mnt-proj-${p2.id}`],
    })
    const totalKept = ctx.snapshot.mounts.reduce((s, m) => s + m.keptChars, 0)
    expect(totalKept).toBeLessThanOrEqual(8000)
  })

  it('扫描排除规则会真实跳过命中项目', () => {
    const root = mkdtempSync(join(tmpdir(), 'xs-sec-scan-'))
    const dbPath = join(root, 'xuanshu.db')
    const workspace = join(root, 'ws')
    mkdirSync(join(workspace, 'keep-app'), { recursive: true })
    mkdirSync(join(workspace, 'ignored-tmp'), { recursive: true })
    writeFileSync(join(workspace, 'keep-app', 'README.md'), '# keep')
    writeFileSync(join(workspace, 'ignored-tmp', 'README.md'), '# ignore')
    const handle = openXuanshuDb(dbPath)
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(root, { recursive: true, force: true }))

    setExcludeRules(handle.db, 'ignored-tmp\n*.log')
    const proj = addProject(handle.db, { name: 'ws', path: workspace })
    const res = scanProjectsIntoShiji(handle.db)
    const names = res.entries.map((e) => e.projectName)
    expect(names).toContain('keep-app')
    expect(names).not.toContain('ignored-tmp')

    // 移除扫描目录后，所属活跃事记必须立即冻结（不删除）
    removeProject(handle.db, proj.id)
    const afterRemove = listShiji(handle.db).find((e) => e.projectName === 'keep-app')
    expect(afterRemove?.frozen).toBe(true)
    expect(afterRemove?.deleted).toBe(false)

    // 重新添加该目录并扫描后，必须重新关联 project_id 并解冻（projectCount = 1）
    const proj2 = addProject(handle.db, { name: 'ws', path: workspace })
    scanProjectsIntoShiji(handle.db)
    const reLinked = handle.db.prepare('SELECT project_id, frozen_at FROM shiji_entries WHERE project_name = ?').get('keep-app')
    expect(reLinked.project_id).toBe(proj2.id)
    expect(reLinked.frozen_at).toBeNull()
  })

  it('配方导出后挂载列表保留原始大小写显示名称', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-sec-rec-'))
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))
    const store = createRecipeStore(dataDir)
    const draft = store.saveDraft({ name: 'QA周复盘配方' })
    expect(store.listExportedForMount()).toHaveLength(0)
    const exp = store.exportRecipe(draft.id)
    expect(exp.exportedDirty).toBe(false)
    store.saveDraft({ ...exp, skillMarkdown: `${exp.skillMarkdown}\n- 未导出修改\n` })
    expect(store.list()[0].exportedDirty).toBe(true)
    const exported = store.listExportedForMount()
    expect(exported).toHaveLength(1)
    expect(exported[0].name).toBe('QA周复盘配方')
  })

  it('删除会话时 recursive_triggers 会同步清理 messages_fts', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-sec-fts-'))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))
    const sess = createSession(handle.db, { title: 'FTS级联测试' })
    appendMessage(handle.db, { sessionId: sess.id, role: 'user', content: 'unique_fts_token_8899' })
    expect(handle.db.prepare("SELECT COUNT(*) AS c FROM messages_fts WHERE messages_fts MATCH '\"unique_fts_token_8899\"'").get().c).toBe(1)
    handle.db.prepare('DELETE FROM sessions WHERE id = ?').run(sess.id)
    expect(handle.db.prepare("SELECT COUNT(*) AS c FROM messages_fts WHERE messages_fts MATCH '\"unique_fts_token_8899\"'").get().c).toBe(0)
  })
})
