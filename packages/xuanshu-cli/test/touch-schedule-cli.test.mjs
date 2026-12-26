import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HOROSA_LAUNCHER_ENV,
  addSuijiEntry,
  deleteSuijiEntry,
  listSchedules,
  listTouchEntries,
  openXuanshuDb,
  resolveHorosaLeasePath,
  saveProvider,
  stopManagedHorosa,
} from '@xuanshu/core'
import { WORKTREE_ROOT, runCli, runCliInProcess } from './helpers/run-cli.mjs'

const STUB_TOUCH_SERVER = join(WORKTREE_ROOT, 'packages', 'xuanshu-cli', 'test', 'fixtures', 'stub-touch-horosa-mcp.mjs')
const STUB_LAUNCHER_JSON = JSON.stringify([process.execPath, STUB_TOUCH_SERVER])

const tempDirs = []
const servers = []
const managedDataDirs = []

function makeTempHome(prefix = 'xs-cli-touch-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function trackDataDir(home) {
  const dataDir = join(home, 'xuanshu')
  managedDataDirs.push(dataDir)
  return dataDir
}

function startHttpServer(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      servers.push(server)
      resolve({ server, port: server.address().port })
    })
  })
}

async function getFreePort() {
  const srv = createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

function readCalls(logFile) {
  if (!existsSync(logFile)) return []
  return readFileSync(logFile, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
}

function expectSingleEnvelope(res) {
  expect(res.parseError).toBeNull()
  expect(res.lines.length).toBe(1)
  expect(res.json).toBeTypeOf('object')
  expect(res.json.schema).toBe('xuanshu/cli-result@1')
}

afterEach(async () => {
  while (managedDataDirs.length) {
    await stopManagedHorosa({ dataDir: managedDataDirs.pop() }).catch(() => {})
  }
  while (servers.length) {
    const srv = servers.pop()
    await new Promise((resolve) => srv.close(() => resolve()))
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('xuanshu-cli · touch 与 schedule 命令集', () => {
  it('help 列出 touch/schedule 命令集，空 home 下 list 纯只读不建库', async () => {
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    expectSingleEnvelope(help)
    const names = help.json.data.commands.map((c) => c.name)
    expect(names).toContain('touch.rikke')
    expect(names).toContain('touch.wansheng')
    expect(names).toContain('touch.list')
    expect(names).toContain('touch.read')
    expect(names).toContain('schedule.list')
    expect(names).toContain('schedule.update')
    for (const name of names) {
      expect(name.toLowerCase()).not.toMatch(/cang|藏/)
    }

    const home = makeTempHome('xs-cli-touch-empty-')
    const dbPath = join(home, 'xuanshu', 'xuanshu.db')

    const tList = await runCli(['touch', 'list', '--home', home])
    expect(tList.exitCode).toBe(0)
    expectSingleEnvelope(tList)
    expect(tList.json.data).toEqual({ initialized: false, count: 0, items: [] })
    expect(existsSync(dbPath)).toBe(false)

    const sList = await runCliInProcess(['schedule', 'list', '--home', home])
    expect(sList.exitCode).toBe(0)
    expectSingleEnvelope(sList)
    expect(sList.json.data).toEqual({ initialized: false, count: 0, schedules: [] })
    expect(existsSync(dbPath)).toBe(false)
  })

  it('touch rikke 默认零内部 LLM 返回确定性黄历骨架，同日幂等不二次唤醒 horosa，--force 刷新，--with-ai 失败诚实回落', async () => {
    const home = makeTempHome('xs-cli-rikke-')
    const dataDir = trackDataDir(home)
    const dbPath = join(dataDir, 'xuanshu.db')
    const port = await getFreePort()
    const logFile = join(home, 'huangli-calls.jsonl')
    const stubEnv = {
      [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON,
      STUB_HOROSA_LOG_FILE: logFile,
      HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
    }

    // 1. 首次拉取：默认关闭内部 LLM，经 stub horosa_cn_huangli 返回确定性骨架
    const first = await runCli(
      ['touch', 'rikke', '--date', '2026-12-26', '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(first.exitCode).toBe(0)
    expectSingleEnvelope(first)
    expect(first.json.ok).toBe(true)
    expect(first.json.command).toBe('touch.rikke')
    expect(first.json.mode).toBe('deterministic')
    expect(first.json.data.reused).toBe(false)
    expect(first.json.data.horosaUsed).toBe(true)
    expect(first.json.data.aiRequested).toBe(false)
    expect(first.json.data.aiStatus).toBe('off')
    expect(first.json.data.aiNote).toBeNull()
    expect(first.json.data.entry.skeleton.source).toBe('horosa_cn_huangli')
    expect(first.json.data.entry.skeleton.ganzhi).toBe('丙午年 庚子月 乙酉日')
    expect(first.json.data.entry.skeleton.yi).toEqual(['祈福', '订盟', '纳采', '修造'])
    expect(first.json.data.entry.skeleton.ji).toEqual(['开仓', '出货财'])
    expect(readCalls(logFile)).toHaveLength(1)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)

    // 2. 同日二次拉取：无可用运行时也必须直接幂等复用（不唤醒 horosa、单行账本）
    const noHorosaEnv = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
      [HOROSA_LAUNCHER_ENV]: undefined,
    }
    const second = await runCliInProcess(
      ['touch', 'rikke', '--date', '2026-12-26', '--home', home, '--port', String(port), '--ephemeral'],
      { env: noHorosaEnv },
    )
    expect(second.exitCode).toBe(0)
    expectSingleEnvelope(second)
    expect(second.json.data.reused).toBe(true)
    expect(second.json.data.entry.id).toBe(first.json.data.entry.id)
    expect(readCalls(logFile)).toHaveLength(1)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)

    // 3. --force 刷新会重新调用 horosa_cn_huangli，且保持单行
    const forced = await runCliInProcess(
      ['touch', 'rikke', '--date', '2026-12-26', '--force', '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(forced.exitCode).toBe(0)
    expect(forced.json.data.reused).toBe(false)
    expect(readCalls(logFile)).toHaveLength(2)

    // 4. --with-ai 但尚未配置 provider：保留骨架且 aiStatus=off
    const aiNoProv = await runCliInProcess(
      ['touch', 'rikke', '--date', '2026-12-26', '--with-ai', '--force', '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(aiNoProv.exitCode).toBe(0)
    expect(aiNoProv.json.data.aiRequested).toBe(true)
    expect(aiNoProv.json.data.aiStatus).toBe('off')
    expect(aiNoProv.json.data.aiNote).toBeNull()
    expect(aiNoProv.json.data.aiFallbackReason).toMatch(/尚未配置/)
    expect(aiNoProv.json.data.entry.skeleton.yi).toEqual(['祈福', '订盟', '纳采', '修造'])
    expect(readCalls(logFile)).toHaveLength(3)

    // 5. --with-ai 但 provider HTTP 失败：保留骨架且 aiStatus=failed、aiNote=null、不回显密钥
    const secretKey = 'sk-super-secret-touch-test-key'
    const failingAi = await startHttpServer((req, res) => {
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'upstream unavailable' } }))
    })
    const handle = openXuanshuDb({ dbPath })
    saveProvider(handle.db, dataDir, {
      name: 'Failing Stub AI',
      protocol: 'OpenAI 兼容',
      baseUrl: `http://127.0.0.1:${failingAi.port}/v1`,
      model: 'stub-model',
      apiKey: secretKey,
      isDefault: true,
    })
    handle.close()

    const aiFailed = await runCliInProcess(
      ['touch', 'rikke', '--date', '2026-12-26', '--with-ai', '--force', '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(aiFailed.exitCode).toBe(0)
    expectSingleEnvelope(aiFailed)
    expect(aiFailed.json.data.aiRequested).toBe(true)
    expect(aiFailed.json.data.aiStatus).toBe('failed')
    expect(aiFailed.json.data.aiNote).toBeNull()
    expect(aiFailed.json.data.aiFallbackReason).toMatch(/AI 提示未成功/)
    expect(aiFailed.json.data.entry.skeleton.ganzhi).toBe('丙午年 庚子月 乙酉日')
    expect(aiFailed.stdout).not.toContain(secretKey)

    const verifyHandle = openXuanshuDb({ dbPath })
    const rows = verifyHandle.db.prepare("SELECT COUNT(*) AS c FROM touch_ledger WHERE kind = 'rikke' AND target_date = '2026-12-26'").get().c
    verifyHandle.close()
    expect(rows).toBe(1)

    // 6. 同日已有 aiStatus='off' 记录时，携带 --with-ai（不传 --force）不得静默复用旧 off 行，应触发 AI 补全
    const okAi = await startHttpServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        choices: [{ message: { content: '今日宜稳步收口，重要承诺落文字。' }, finish_reason: 'stop' }],
      }))
    })
    const okHandle = openXuanshuDb({ dbPath })
    saveProvider(okHandle.db, dataDir, {
      name: 'Ok Stub AI',
      protocol: 'OpenAI 兼容',
      baseUrl: `http://127.0.0.1:${okAi.port}/v1`,
      model: 'stub-model',
      apiKey: 'sk-ok-touch-key',
      isDefault: true,
    })
    okHandle.close()

    const offDate = '2026-12-27'
    const skeletonOnly = await runCliInProcess(
      ['touch', 'rikke', '--date', offDate, '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(skeletonOnly.exitCode).toBe(0)
    expect(skeletonOnly.json.data.aiStatus).toBe('off')

    const enriched = await runCliInProcess(
      ['touch', 'rikke', '--date', offDate, '--with-ai', '--home', home, '--port', String(port), '--ephemeral'],
      { env: stubEnv },
    )
    expect(enriched.exitCode).toBe(0)
    expectSingleEnvelope(enriched)
    expect(enriched.json.data.reused).toBe(false)
    expect(enriched.json.data.aiStatus).toBe('ok')
    expect(enriched.json.data.aiNote).toContain('今日宜稳步收口')
  })

  it('touch wansheng 仅聚合当日问事/self 随记/活跃事记与待审沉淀，绝不唤醒 horosa 且幂等', async () => {
    const home = makeTempHome('xs-cli-wansheng-')
    const dataDir = trackDataDir(home)
    const dbPath = join(dataDir, 'xuanshu.db')
    const targetDate = '2026-12-26'
    const noHorosaEnv = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
      [HOROSA_LAUNCHER_ENV]: undefined,
    }

    const handle = openXuanshuDb({ dbPath })
    handle.db.prepare(
      "INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES ('s-today', 'consult', '年底方向梳理', '2026-12-26T03:00:00.000Z', '2026-12-26T04:00:00.000Z')",
    ).run()
    handle.db.prepare(
      "INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES ('s-old', 'consult', '昨日问事', '2026-12-25T03:00:00.000Z', '2026-12-25T04:00:00.000Z')",
    ).run()
    handle.db.prepare(
      "INSERT INTO shiji_entries (id, project_name, summary, first_seen_at, last_active_at, evidence_count, created_at, updated_at) VALUES ('sj-1', 'XuanShu', 'v1.1 Agent CLI', '2026-12-20', '2026-12-26', 5, '2026-12-20T00:00:00.000Z', '2026-12-26T00:00:00.000Z')",
    ).run()
    addSuijiEntry(handle.db, { content: '晚上复核了预算表', entryDate: targetDate, profileId: 'self' })
    addSuijiEntry(handle.db, { content: '他人的私密随记', entryDate: targetDate, profileId: 'partner' })
    const deleted = addSuijiEntry(handle.db, { content: '已被删除的随记', entryDate: targetDate, profileId: 'self' })
    deleteSuijiEntry(handle.db, deleted.id)
    handle.close()

    const first = await runCliInProcess(['touch', 'wansheng', '--date', targetDate, '--home', home], { env: noHorosaEnv })
    expect(first.exitCode).toBe(0)
    expectSingleEnvelope(first)
    expect(first.json.ok).toBe(true)
    expect(first.json.command).toBe('touch.wansheng')
    expect(first.json.mode).toBe('deterministic')
    expect(first.json.data.reused).toBe(false)
    expect(first.json.data.entry.aiStatus).toBe('off')
    expect(first.json.data.entry.aiNote).toBeUndefined()
    const facts = first.json.data.entry.skeleton.facts
    expect(facts.find((f) => f.label === '当日问事')?.value).toBe('1 场')
    expect(facts.find((f) => f.label === '当日随记')?.value).toBe('1 条')
    expect(facts.find((f) => f.label === '当日随记')?.hint).toContain('晚上复核了预算表')
    expect(facts.find((f) => f.label === '当日随记')?.hint).not.toContain('他人的私密随记')
    expect(facts.find((f) => f.label === '当日随记')?.hint).not.toContain('已被删除的随记')
    expect(facts.find((f) => f.label === '活跃项目')?.value).toBe('1 个')
    expect(first.json.data.entry.skeleton.reminder).toMatch(/沉淀/)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)
    expect(existsSync(join(dataDir, 'horosa'))).toBe(false)
    expect(existsSync(join(dataDir, 'pu'))).toBe(false)

    const second = await runCliInProcess(['touch', 'wansheng', '--date', targetDate, '--home', home], { env: noHorosaEnv })
    expect(second.exitCode).toBe(0)
    expect(second.json.data.reused).toBe(true)
  })

  it('touch list/read 与 schedule list/update 共享 SQLite 表并严格校验参数', async () => {
    const home = makeTempHome('xs-cli-sched-')
    const dataDir = trackDataDir(home)
    const dbPath = join(dataDir, 'xuanshu.db')
    const noHorosaEnv = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
      [HOROSA_LAUNCHER_ENV]: undefined,
    }

    // 参数与藏库守卫校验（退出码 2）
    for (const argv of [
      ['touch', 'rikke', '--date', '2026-02-30', '--home', home],
      ['touch', 'rikke', '--with-ai', 'maybe', '--home', home],
      ['touch', 'wansheng', '--force', 'nope', '--home', home],
      ['touch', 'rikke', '--mount', 'cang-private', '--home', home],
      ['touch', 'list', '--kind', 'bogus', '--home', home],
      ['touch', 'list', '--limit', '0', '--home', home],
      ['touch', 'read', '--id', 'touch-missing', '--home', home],
      ['schedule', 'update', '--id', 'sch-rikke', '--time', '99:00', '--home', home],
      ['schedule', 'update', '--id', 'sch-rikke', '--enabled', 'yes', '--home', home],
      ['schedule', 'update', '--id', 'sch-rikke', '--timezone', 'Invalid/Zone', '--home', home],
      ['schedule', 'update', '--id', 'sch-rikke', '--home', home],
    ]) {
      const res = await runCliInProcess(argv, { env: noHorosaEnv })
      expect(res.exitCode).toBe(2)
      expectSingleEnvelope(res)
      expect(res.json.ok).toBe(false)
    }

    // 先生成一条晚省 + 一条手动日课记录
    await runCliInProcess(['touch', 'wansheng', '--date', '2026-12-26', '--home', home], { env: noHorosaEnv })
    const handle = openXuanshuDb({ dbPath })
    handle.db.prepare(`
      INSERT INTO touch_ledger
        (id, kind, target_date, title, skeleton_json, ai_note, ai_status, is_catchup, delivery_status, delivery_error, unread, created_at)
      VALUES ('touch-rikke-2026-12-25', 'rikke', '2026-12-25', '早间日课 · 甲申日', '{}', NULL, 'off', 0, 'recorded', NULL, 1, '2026-12-25T00:00:00.000Z')
    `).run()
    handle.close()

    const unreadAll = await runCliInProcess(['touch', 'list', '--unread', '--home', home], { env: noHorosaEnv })
    expect(unreadAll.exitCode).toBe(0)
    expect(unreadAll.json.data.count).toBe(2)

    const rikkeOnly = await runCliInProcess(['touch', 'list', '--kind', 'rikke', '--unread', '--limit', '1', '--home', home], { env: noHorosaEnv })
    expect(rikkeOnly.exitCode).toBe(0)
    expect(rikkeOnly.json.data.items.map((x) => x.id)).toEqual(['touch-rikke-2026-12-25'])

    const markRead = await runCliInProcess(['touch', 'read', '--id', 'touch-rikke-2026-12-25', '--home', home], { env: noHorosaEnv })
    expect(markRead.exitCode).toBe(0)
    expect(markRead.json.data.updated).toBe(true)
    expect(markRead.json.data.entry.unread).toBe(false)

    // 验证与 core listTouchEntries 一致
    const checkTouchHandle = openXuanshuDb({ dbPath })
    expect(listTouchEntries(checkTouchHandle.db).find((e) => e.id === 'touch-rikke-2026-12-25')?.unread).toBe(false)
    checkTouchHandle.close()

    const unreadAfter = await runCliInProcess(['touch', 'list', '--unread', '--home', home], { env: noHorosaEnv })
    expect(unreadAfter.json.data.items.map((x) => x.id)).toEqual(['touch-wansheng-2026-12-26'])

    // schedule list & update 共享 schedules 表
    const schList = await runCliInProcess(['schedule', 'list', '--home', home], { env: noHorosaEnv })
    expect(schList.exitCode).toBe(0)
    expect(schList.json.data.schedules.map((s) => s.id)).toEqual(['sch-digao', 'sch-rikke', 'sch-wansheng'])

    const schUpd = await runCliInProcess(
      [
        'schedule', 'update',
        '--id', 'sch-rikke',
        '--enabled', 'false',
        '--time', '08:15',
        '--ai-enabled', 'false',
        '--notify-enabled', 'false',
        '--timezone', 'Asia/Tokyo',
        '--home', home,
      ],
      { env: noHorosaEnv },
    )
    expect(schUpd.exitCode).toBe(0)
    expect(schUpd.json.data.schedule).toMatchObject({
      id: 'sch-rikke',
      enabled: false,
      time: '08:15',
      aiEnabled: false,
      notifyEnabled: false,
      timezone: 'Asia/Tokyo',
    })

    const checkSchHandle = openXuanshuDb({ dbPath })
    const coreSch = listSchedules(checkSchHandle.db).find((s) => s.id === 'sch-rikke')
    checkSchHandle.close()
    expect(coreSch).toMatchObject({
      enabled: false,
      time: '08:15',
      aiEnabled: false,
      notifyEnabled: false,
      timezone: 'Asia/Tokyo',
    })

    const unknownSch = await runCliInProcess(['schedule', 'update', '--id', 'sch-nope', '--enabled', 'true', '--home', home], { env: noHorosaEnv })
    expect(unknownSch.exitCode).toBe(2)
    expect(unknownSch.json.error.code).toBe('NOT_FOUND')
  })
})
