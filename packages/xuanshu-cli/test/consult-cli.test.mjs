import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BAZI_PROFILES_SCHEMA,
  BAZI_SNAPSHOT_SCHEMA,
  HOROSA_LAUNCHER_ENV,
  addProject,
  addSuijiEntry,
  createCangStore,
  createPuStore,
  formatLocalDate,
  openXuanshuDb,
  refreshDigao,
  saveProvider,
  stopManagedHorosa,
  writeBaziSnapshot,
} from '@xuanshu/core'
import { WORKTREE_ROOT, runCli, runCliInProcess } from './helpers/run-cli.mjs'

const STUB_TOOLS_SERVER = join(WORKTREE_ROOT, 'packages', 'xuanshu-cli', 'test', 'fixtures', 'stub-tools-horosa-mcp.mjs')
const STUB_TOOLS_LAUNCHER_JSON = JSON.stringify([process.execPath, STUB_TOOLS_SERVER])
const managedDataDirs = []
const httpServers = []

async function getFreePort() {
  const srv = createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

async function startMockOpenAiServer(handler) {
  const srv = createServer(handler)
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  httpServers.push(srv)
  return { port: srv.address().port, url: `http://127.0.0.1:${srv.address().port}/v1` }
}

const tempDirs = []

function makeTempDir(prefix = 'xs-cli-consult-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function offlineEnv(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-cache'),
  }
}

function expectSingleEnvelope(res) {
  expect(res.parseError).toBeNull()
  expect(res.lines.length).toBe(1)
  expect(res.json).toBeTypeOf('object')
  expect(res.json.schema).toBe('xuanshu/cli-result@1')
}

function shiftLocalDate(daysOffset) {
  const d = new Date()
  d.setDate(d.getDate() + daysOffset)
  return formatLocalDate(d)
}

function seedProfiles(dataDir) {
  const selfSnap = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id: 'self', label: '本人', relation: '本人' },
    birth: {
      date: '1994-05-18',
      time: '09:40',
      gender: '男',
      place: '浙江 · 杭州',
      longitude: 120.1551,
      latitude: 30.2741,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
    },
    pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
    pattern: '食神格',
    basis: { clock: '09:40', trueSolar: '1994-05-18 09:44:13', timeAlgLabel: '真太阳时' },
    horosa: { ready: true, version: '0.57.0' },
  }
  const friendSnap = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id: 'friend', label: '好友阿明', relation: '朋友' },
    birth: {
      date: '1996-08-12',
      time: '14:20',
      gender: '女',
      place: '上海',
      longitude: 121.4737,
      latitude: 31.2304,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
    },
    pillars: { year: '丙子', month: '丙申', day: '戊午', hour: '己未' },
    pattern: '食神格',
    basis: { clock: '14:20', trueSolar: '1996-08-12 14:21:05', timeAlgLabel: '真太阳时' },
    horosa: { ready: true, version: '0.57.0' },
  }

  const profilesDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profilesDir, { recursive: true })
  writeFileSync(join(profilesDir, 'self.json'), JSON.stringify(selfSnap, null, 2), 'utf8')
  writeFileSync(join(profilesDir, 'friend.json'), JSON.stringify(friendSnap, null, 2), 'utf8')
  writeFileSync(
    join(profilesDir, 'index.json'),
    JSON.stringify({
      schema: BAZI_PROFILES_SCHEMA,
      activeId: 'self',
      profiles: [
        { id: 'self', label: '本人', relation: '本人', updatedAt: selfSnap.generatedAt },
        { id: 'friend', label: '好友阿明', relation: '朋友', updatedAt: friendSnap.generatedAt },
      ],
    }, null, 2),
    'utf8',
  )
  writeBaziSnapshot(dataDir, selfSnap)
  return {
    selfSnap,
    friendSnap,
    indexPath: join(profilesDir, 'index.json'),
    snapshotPath: join(dataDir, 'bazi', 'snapshot.json'),
  }
}

afterEach(async () => {
  while (managedDataDirs.length) {
    await stopManagedHorosa({ dataDir: managedDataDirs.pop() }).catch(() => {})
  }
  while (httpServers.length) {
    const srv = httpServers.pop()
    await new Promise((resolve) => srv.close(() => resolve()))
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('xuanshu-cli · consult start（零 LLM 上下文包、随记主视角隔离与挂载硬拦）', () => {
  it('无内部 LLM 时装配 self 命盘 + 底稿 + 勾选谱 + 隔离随记 + 已登记挂载，硬拒藏库/未登记挂载且不改 activeId', async () => {
    const root = makeTempDir('xs-consult-start-')
    const home = join(root, 'xs-home')
    const dataDir = join(home, 'xuanshu')
    const dbPath = join(dataDir, 'xuanshu.db')
    const workspaceDir = join(root, 'demo-workspace')
    const cangFile = join(root, 'secret-cang', 'private.txt')

    mkdirSync(workspaceDir, { recursive: true })
    writeFileSync(join(workspaceDir, 'README.md'), '# Demo Workspace\n工作区上下文摘要内容', 'utf8')
    mkdirSync(join(root, 'secret-cang'), { recursive: true })
    writeFileSync(cangFile, '藏库机密内容', 'utf8')

    const { indexPath, snapshotPath } = seedProfiles(dataDir)

    const puStore = createPuStore(dataDir)
    puStore.save(
      {
        title: '当前重心',
        level: 'base',
        description: '近期关注玄枢无头入口与节奏管理。',
        summary: '近期关注玄枢无头入口与节奏管理。',
        body: '# 当前重心\n近期关注玄枢无头入口与节奏管理。',
        tags: ['重心'],
      },
      { confirmed: true, source: 'manual' },
    )
    const careerPu = puStore.save(
      {
        title: '事业原则',
        level: 'optional',
        description: '长期职业取向',
        summary: '重长期复利',
        body: '# 事业原则\n做深不做散，先跑通闭环。',
        tags: ['工作'],
      },
      { confirmed: true, source: 'manual' },
    )

    const cangStore = createCangStore(dataDir)
    const cangEntry = cangStore.register({ path: cangFile, name: '私密文件', tags: ['私'] })

    const handle = openXuanshuDb({ dbPath })
    await refreshDigao({ db: handle.db, dataDir, puStore, useAi: false })
    const project = addProject(handle.db, { name: 'demo-workspace', path: workspaceDir, kind: 'workspace' }, { cangStore })
    const mountId = `mnt-proj-${project.id}`

    addSuijiEntry(handle.db, {
      profileId: 'self',
      entryDate: shiftLocalDate(0),
      content: '今天专注复盘，睡眠一般。',
      tags: ['睡眠'],
    })
    addSuijiEntry(handle.db, {
      profileId: 'self',
      entryDate: shiftLocalDate(-20),
      content: '二十天前的旧随记不应进入 7 天窗口。',
      tags: ['旧'],
    })
    addSuijiEntry(handle.db, {
      profileId: 'friend',
      entryDate: shiftLocalDate(0),
      content: '好友阿明的私密随记绝不能进入 self 上下文。',
      tags: ['朋友'],
    })
    handle.close()

    const indexBefore = readFileSync(indexPath, 'utf8')
    const snapshotBefore = readFileSync(snapshotPath, 'utf8')
    const env = offlineEnv(home)

    // 1. help 注册 consult.start
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    const names = help.json.data.commands.map((c) => c.name)
    expect(names).toContain('consult.start')

    // 2. 硬拒藏库 mount / 藏库路径 / ~/.dsh / 未登记 mount（POLICY_BLOCKED, exit 2）
    for (const badMount of [cangEntry.id, 'cang-9999', cangFile, join(homedir(), '.dsh'), 'mnt-unregistered-xyz']) {
      const blocked = await runCliInProcess(
        ['consult', 'start', '--title', '拦截测试', '--mount', badMount, '--home', home],
        { env },
      )
      expect(blocked.exitCode, `mount=${badMount}`).toBe(2)
      expectSingleEnvelope(blocked)
      expect(blocked.json.error.code).toBe('POLICY_BLOCKED')
    }

    // 3. 缺省 self 启动问事，加载命盘 + 底稿 + 勾选谱 + 近期 self 随记 + 已登记挂载
    const started = await runCli(
      [
        'consult', 'start',
        '--title', '下季规划',
        '--pu', careerPu.slug,
        '--mount', mountId,
        '--suiji-days', '7',
        '--query', '下季度重点该怎么排',
        '--home', home,
      ],
      { env },
    )
    expect(started.exitCode).toBe(0)
    expectSingleEnvelope(started)
    expect(started.json.ok).toBe(true)
    expect(started.json.command).toBe('consult.start')
    expect(started.json.mode).toBe('deterministic')
    expect(started.json.responseStyle).toBe('four-part')
    expect(started.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(started.json.data.sessionId).toMatch(/^sess-/)

    const ctxPkg = started.json.data.contextPackage
    expect(ctxPkg.snapshot.baseplateIncluded).toBe(true)
    expect(ctxPkg.snapshot.digaoIncluded).toBe(true)
    expect(ctxPkg.snapshot.puTitles).toContain('事业原则')
    expect(ctxPkg.snapshot.mounts.map((m) => m.name)).toContain('demo-workspace')
    expect(ctxPkg.systemPrompt).toContain('甲辰')
    expect(ctxPkg.systemPrompt).toContain('近期关注玄枢无头入口')
    expect(ctxPkg.systemPrompt).toContain('做深不做散')
    expect(ctxPkg.systemPrompt).toContain('工作区上下文摘要内容')
    expect(ctxPkg.systemPrompt).toContain('今天专注复盘，睡眠一般。')
    expect(ctxPkg.systemPrompt).not.toContain('二十天前的旧随记')
    expect(ctxPkg.systemPrompt).not.toContain('好友阿明的私密随记')
    expect(ctxPkg.systemPrompt).not.toContain('藏库机密内容')
    expect(ctxPkg.suiji.profileId).toBe('self')
    expect(ctxPkg.suiji.count).toBe(1)

    // 4. --profile friend 仅当次生效，加载 friend 命盘与 friend 随记，绝不改写 activeId / snapshot.json
    const friendStarted = await runCliInProcess(
      [
        'consult', 'start',
        '--title', '替好友看盘',
        '--profile', 'friend',
        '--include-suiji',
        '--home', home,
      ],
      { env },
    )
    expect(friendStarted.exitCode).toBe(0)
    expectSingleEnvelope(friendStarted)
    expect(friendStarted.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'friend' })
    const fCtx = friendStarted.json.data.contextPackage
    expect(fCtx.systemPrompt).toContain('好友阿明')
    expect(fCtx.systemPrompt).toContain('戊午')
    expect(fCtx.systemPrompt).toContain('好友阿明的私密随记')
    expect(fCtx.systemPrompt).not.toContain('今天专注复盘，睡眠一般。')
    expect(fCtx.suiji.profileId).toBe('friend')
    expect(fCtx.suiji.count).toBe(1)
    expect(readFileSync(indexPath, 'utf8')).toBe(indexBefore)
    expect(readFileSync(snapshotPath, 'utf8')).toBe(snapshotBefore)

    // 5. 不存在的 --profile 返 NOT_FOUND（exit 2）
    const missingProfile = await runCliInProcess(
      ['consult', 'start', '--title', '不存在', '--profile', 'ghost', '--home', home],
      { env },
    )
    expect(missingProfile.exitCode).toBe(2)
    expect(missingProfile.json.error.code).toBe('NOT_FOUND')
    expect(existsSync(join(dataDir, 'runtime', 'horosa-lease.json'))).toBe(false)
  })
})

describe('xuanshu-cli · consult log / list / get（FTS5 检索、跨进程回读与只读零建库）', () => {
  it('空 home 下 consult list/get 纯只读零建库；consult log 落盘 user/assistant/toolCalls 并可被 FTS5 与桌面同源回读', async () => {
    const emptyHome = makeTempDir('xs-consult-empty-')
    const emptyEnv = offlineEnv(emptyHome)

    const emptyList = await runCliInProcess(['consult', 'list', '--home', emptyHome], { env: emptyEnv })
    expect(emptyList.exitCode).toBe(0)
    expectSingleEnvelope(emptyList)
    expect(emptyList.json.command).toBe('consult.list')
    expect(emptyList.json.responseStyle).toBe('receipt')
    expect(emptyList.json.data.initialized).toBe(false)
    expect(emptyList.json.data.items).toEqual([])
    expect(existsSync(join(emptyHome, 'xuanshu', 'xuanshu.db'))).toBe(false)

    const emptyGet = await runCliInProcess(['consult', 'get', '--session', 'sess-none', '--home', emptyHome], { env: emptyEnv })
    expect(emptyGet.exitCode).toBe(2)
    expect(emptyGet.json.error.code).toBe('NOT_FOUND')
    expect(existsSync(join(emptyHome, 'xuanshu', 'xuanshu.db'))).toBe(false)

    // 创建会话并记录问答与工具依据卡
    const home = makeTempDir('xs-consult-log-')
    const env = offlineEnv(home)
    const started = await runCliInProcess(['consult', 'start', '--title', '新问事', '--home', home], { env })
    expect(started.exitCode).toBe(0)
    const sessionId = started.json.data.sessionId

    const toolCards = [
      {
        id: 'tc-cli-1',
        name: 'horosa_cn_huangli',
        title: '玄学底座 · horosa_cn_huangli',
        source: 'horosa-skill v0.57.0',
        status: 'done',
        durationMs: 42,
        paramsSummary: 'date=2026-12-26',
        resultSummary: '甲子日宜守正待机',
      },
    ]
    const logged = await runCliInProcess(
      [
        'consult', 'log',
        '--session', sessionId,
        '--user', '请问 projectAlpha 下周启动时机如何',
        '--assistant', '结论：建议先小范围试跑并保留复盘窗口。',
        '--tool-calls', JSON.stringify(toolCards),
        '--context-chars', '1280',
        '--home', home,
      ],
      { env },
    )
    expect(logged.exitCode).toBe(0)
    expectSingleEnvelope(logged)
    expect(logged.json.command).toBe('consult.log')
    expect(logged.json.responseStyle).toBe('receipt')
    expect(logged.json.data.userMessageId).toMatch(/^msg-/)
    expect(logged.json.data.assistantMessageId).toMatch(/^msg-/)
    expect(logged.json.data.toolCallCount).toBe(1)

    // FTS5 英文关键词与中文子串检索均能跨进程命中
    const ftsEn = await runCliInProcess(['consult', 'list', '--query', 'projectAlpha', '--limit', '10', '--home', home], { env })
    expect(ftsEn.exitCode).toBe(0)
    expect(ftsEn.json.data.items.map((s) => s.id)).toContain(sessionId)

    const ftsZh = await runCliInProcess(['consult', 'list', '--query', '小范围试跑', '--home', home], { env })
    expect(ftsZh.exitCode).toBe(0)
    expect(ftsZh.json.data.items.map((s) => s.id)).toContain(sessionId)

    const missSearch = await runCliInProcess(['consult', 'list', '--query', '完全不存在的关键词XYZ', '--home', home], { env })
    expect(missSearch.exitCode).toBe(0)
    expect(missSearch.json.data.items).toEqual([])

    // consult get 完整回读消息与工具依据卡
    const got = await runCliInProcess(['consult', 'get', '--session', sessionId, '--home', home], { env })
    expect(got.exitCode).toBe(0)
    expectSingleEnvelope(got)
    expect(got.json.command).toBe('consult.get')
    expect(got.json.responseStyle).toBe('four-part')
    expect(got.json.data.session.title).toContain('projectAlpha')
    expect(got.json.data.session.messages).toHaveLength(2)
    expect(got.json.data.session.messages[1].toolCalls).toHaveLength(1)
    expect(got.json.data.session.messages[1].toolCalls[0].name).toBe('horosa_cn_huangli')
  })
})

describe('xuanshu-cli · consult sediment-plan / sediment-commit（默认零 LLM + 两段式硬门）', () => {
  it('默认零 LLM 生成 diff 预览与凭证，硬拒 _base / 敏感 --content-file，无/错/重放/错配凭证退出码 2 且不改谱', async () => {
    const root = makeTempDir('xs-consult-sed-')
    const home = join(root, 'xs-home')
    const dataDir = join(home, 'xuanshu')
    const cangFile = join(root, 'cang-dir', 'secret.md')
    const safeFile = join(root, 'draft-note.md')
    mkdirSync(join(root, 'cang-dir'), { recursive: true })
    writeFileSync(cangFile, '藏库私密笔记', 'utf8')
    writeFileSync(safeFile, '- 从文件导入的沉淀要点一\n- 从文件导入的沉淀要点二', 'utf8')
    createCangStore(dataDir).register({ path: cangFile, name: '私密', tags: ['私'] })

    const puStore = createPuStore(dataDir)
    const targetPu = puStore.save(
      {
        title: '决策原则',
        level: 'optional',
        description: '个人决策纪律',
        summary: '重验证轻臆测',
        body: '# 决策原则\n先看客观证据。',
        tags: ['原则'],
      },
      { confirmed: true, source: 'manual' },
    )

    const env = offlineEnv(home)
    const started = await runCliInProcess(['consult', 'start', '--title', '决策复盘', '--home', home], { env })
    const sessionId = started.json.data.sessionId
    await runCliInProcess(
      [
        'consult', 'log',
        '--session', sessionId,
        '--user', '遇到不确定项目怎么决策',
        '--assistant', '先做小成本验证，确认正反馈后再加注。',
        '--home', home,
      ],
      { env },
    )

    // 1. 硬拒 _base 与敏感 --content-file
    const baseBlocked = await runCliInProcess(
      ['consult', 'sediment-plan', '--session', sessionId, '--target', '_base', '--summary', 'hack', '--home', home],
      { env },
    )
    expect(baseBlocked.exitCode).toBe(2)
    expect(baseBlocked.json.error.code).toBe('POLICY_BLOCKED')

    for (const badPath of [cangFile, join(homedir(), '.dsh', 'config.json')]) {
      const blocked = await runCliInProcess(
        ['consult', 'sediment-plan', '--session', sessionId, '--target', targetPu.slug, '--content-file', badPath, '--home', home],
        { env },
      )
      expect(blocked.exitCode).toBe(2)
      expect(blocked.json.error.code).toBe('POLICY_BLOCKED')
    }

    // 2. --with-ai 在无可用模型时诚实返错 + recoveryHint（exit 2）
    const noProvider = await runCliInProcess(
      ['consult', 'sediment-plan', '--session', sessionId, '--target', targetPu.slug, '--with-ai', '--home', home],
      { env },
    )
    expect(noProvider.exitCode).toBe(2)
    expectSingleEnvelope(noProvider)
    expect(noProvider.json.error.code).toBe('NO_PROVIDER_CONFIGURED')
    expect(noProvider.json.error.recoveryHint).toBeTruthy()

    // 3. --bullets 与 --content-file 零 LLM 草稿均成功生成预览 + 确认凭证
    const planBullets = await runCliInProcess(
      [
        'consult', 'sediment-plan',
        '--session', sessionId,
        '--target', targetPu.slug,
        '--bullets', JSON.stringify(['先做最小验证', '指标达成再投入']),
        '--home', home,
      ],
      { env },
    )
    expect(planBullets.exitCode).toBe(0)
    expectSingleEnvelope(planBullets)
    expect(planBullets.json.command).toBe('consult.sediment-plan')
    expect(planBullets.json.mode).toBe('deterministic')
    expect(planBullets.json.data.aiUsed).toBe(false)
    expect(planBullets.json.data.draftId).toMatch(/^sed-/)
    expect(planBullets.json.data.addition).toContain('- 先做最小验证')
    expect(planBullets.json.confirmation?.required).toBe(true)
    expect(planBullets.json.confirmation.action).toBe('consult.sediment-commit')
    expect(planBullets.json.confirmation.token).toMatch(/^tok_/)

    const draftA = planBullets.json.data.draftId
    const tokenA = planBullets.json.confirmation.token

    const planFile = await runCliInProcess(
      [
        'consult', 'sediment-plan',
        '--session', sessionId,
        '--target', targetPu.slug,
        '--content-file', safeFile,
        '--home', home,
      ],
      { env },
    )
    expect(planFile.exitCode).toBe(0)
    const draftB = planFile.json.data.draftId
    expect(planFile.json.data.addition).toContain('从文件导入的沉淀要点一')

    // 4. sediment-commit 无凭证 / 伪造 / 跨草稿错配均退出码 2 且谱未被修改
    const origBody = puStore.read(targetPu.slug).body
    const noToken = await runCliInProcess(['consult', 'sediment-commit', '--draft', draftA, '--home', home], { env })
    expect(noToken.exitCode).toBe(2)
    expect(noToken.json.error.code).toBe('CONFIRM_REQUIRED')
    expect(puStore.read(targetPu.slug).body).toBe(origBody)

    const badToken = await runCliInProcess(
      ['consult', 'sediment-commit', '--draft', draftA, '--confirm', 'tok_forged', '--home', home],
      { env },
    )
    expect(badToken.exitCode).toBe(2)
    expect(badToken.json.error.code).toBe('CONFIRM_INVALID')
    expect(puStore.read(targetPu.slug).body).toBe(origBody)

    const mismatched = await runCliInProcess(
      ['consult', 'sediment-commit', '--draft', draftB, '--confirm', tokenA, '--home', home],
      { env },
    )
    expect(mismatched.exitCode).toBe(2)
    expect(mismatched.json.error.code).toBe('CONFIRM_MISMATCH')
    expect(puStore.read(targetPu.slug).body).toBe(origBody)

    // 5. 匹配凭证首次原子写谱成功（source='sediment'）
    const committed = await runCliInProcess(
      ['consult', 'sediment-commit', '--draft', draftA, '--confirm', tokenA, '--home', home],
      { env },
    )
    expect(committed.exitCode).toBe(0)
    expectSingleEnvelope(committed)
    expect(committed.json.command).toBe('consult.sediment-commit')
    expect(committed.json.data.applied).toBe(true)
    const updatedPu = puStore.read(targetPu.slug)
    expect(updatedPu.body).toContain('先做最小验证')
    expect(updatedPu.rawSource).toBe('sediment')

    // 6. 重放同一凭证必须退出码 2（CONFIRM_REPLAYED）
    const replayed = await runCliInProcess(
      ['consult', 'sediment-commit', '--draft', draftA, '--confirm', tokenA, '--home', home],
      { env },
    )
    expect(replayed.exitCode).toBe(2)
    expect(replayed.json.error.code).toBe('CONFIRM_REPLAYED')
  }, 20_000)
})

describe('xuanshu-cli · consult hecan（严格 opt-in 多 AI 合参 + 判官降级 + 可选底座合参）', () => {
  it('未配模型返回 NO_PROVIDER_CONFIGURED + recoveryHint 且零启动 horosa；已配模型返回并列分歧、判官降级与依据卡且不泄密', async () => {
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    const names = help.json.data.commands.map((c) => c.name)
    for (const cmd of [
      'consult.start',
      'consult.log',
      'consult.list',
      'consult.get',
      'consult.sediment-plan',
      'consult.sediment-commit',
      'consult.hecan',
    ]) {
      expect(names).toContain(cmd)
    }

    const home = makeTempDir('xs-consult-hecan-')
    const dataDir = join(home, 'xuanshu')
    managedDataDirs.push(dataDir)
    const dbPath = join(dataDir, 'xuanshu.db')
    const env = offlineEnv(home)

    const started = await runCliInProcess(['consult', 'start', '--title', '合参测试', '--home', home], { env })
    expect(started.exitCode).toBe(0)
    const sessionId = started.json.data.sessionId

    // 1. 无模型配置时诚实拒绝且不拉起 horosa
    const noProv = await runCliInProcess(
      ['consult', 'hecan', '--session', sessionId, '--question', '今年换工作合适吗', '--home', home],
      { env },
    )
    expect(noProv.exitCode).toBe(2)
    expectSingleEnvelope(noProv)
    expect(noProv.json.error.code).toBe('NO_PROVIDER_CONFIGURED')
    expect(noProv.json.error.recoveryHint).toBeTruthy()
    expect(existsSync(join(dataDir, 'runtime', 'horosa-lease.json'))).toBe(false)

    // 2. 启动本地 mock OpenAI 兼容服务（一路返回稳健视角，二路返回拆解视角，判官返回非 JSON 触发降级）
    let laneSeq = 0
    const mockSecret = 'sk-mock-secret-never-leak-9999'
    const mockLlm = await startMockOpenAiServer((req, res) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}')
        const sys = parsed.messages?.[0]?.content || ''
        let replyText = '默认测试回答'
        if (sys.includes('合参判官')) {
          replyText = '无法输出JSON格式，请人工判断。'
        } else if (sys.includes('底座多技法合参（证据层）')) {
          replyText = JSON.stringify({
            convergenceSummary: '黄历与奇门均提示先稳守等待时机。',
            agreements: ['两路均建议稳扎稳打'],
            divergences: ['黄历侧重日辰宜忌，奇门侧重方位时机'],
            caliberConflicts: [],
          })
        } else {
          laneSeq += 1
          replyText = laneSeq % 2 === 1
            ? '稳健视角：先保留现职并小步验证新方向。'
            : '拆解视角：量化薪资与成长边界，满足阈值再跳槽。'
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          choices: [{ message: { content: replyText }, finish_reason: 'stop' }],
        }))
      })
    })

    const handle = openXuanshuDb({ dbPath })
    saveProvider(handle.db, dataDir, {
      name: 'Mock OpenAI',
      protocol: 'OpenAI 兼容',
      baseUrl: mockLlm.url,
      model: 'mock-model',
      apiKey: mockSecret,
      isDefault: true,
      enabled: true,
    })
    handle.close()

    const port = await getFreePort()
    const hecanRes = await runCli(
      [
        'consult', 'hecan',
        '--session', sessionId,
        '--question', '今年换工作合适吗',
        '--tools', 'horosa_cn_huangli,horosa_cn_qimen',
        '--with-judge',
        '--home', home,
        '--port', String(port),
      ],
      { env: { [HOROSA_LAUNCHER_ENV]: STUB_TOOLS_LAUNCHER_JSON } },
    )
    expect(hecanRes.exitCode).toBe(0)
    expectSingleEnvelope(hecanRes)
    expect(hecanRes.json.command).toBe('consult.hecan')
    expect(hecanRes.json.mode).toBe('multi-ai')
    expect(hecanRes.json.responseStyle).toBe('four-part')
    expect(hecanRes.json.data.bestOf.candidates).toHaveLength(2)
    expect(hecanRes.json.data.bestOf.judgeMode).toBe('fallback')
    expect(hecanRes.json.data.bestOf.judgeReason).toContain('回落')
    expect(hecanRes.json.data.horosaHecan.convergenceState).toBe('divergent')
    expect(hecanRes.json.data.horosaHecan.agreements).toContain('两路均建议稳扎稳打')
    expect(hecanRes.json.data.horosaHecan.divergences.length).toBeGreaterThan(0)
    expect(hecanRes.json.evidence.length).toBeGreaterThanOrEqual(4)
    expect(hecanRes.stdout).not.toContain(mockSecret)

    const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
    if (existsSync(tokenPath)) {
      const token = readFileSync(tokenPath, 'utf8').trim()
      expect(hecanRes.stdout).not.toContain(token)
    }

    await stopManagedHorosa({ dataDir, port })
  }, 25_000)

  it('consult hecan 支持 --with-judge=false 跳过判官调用并向 runBestOfRound 透传 --profile 而不改 activeId', async () => {
    const home = makeTempDir('xs-consult-hecan-flags-')
    const dataDir = join(home, 'xuanshu')
    const dbPath = join(dataDir, 'xuanshu.db')
    const { indexPath, snapshotPath } = seedProfiles(dataDir)
    const indexBefore = readFileSync(indexPath, 'utf8')
    const snapshotBefore = readFileSync(snapshotPath, 'utf8')

    let judgeCalls = 0
    const capturedSystems = []
    const mockLlm = await startMockOpenAiServer((req, res) => {
      let body = ''
      req.setEncoding('utf8')
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}')
        const sys = parsed.messages?.[0]?.content || ''
        capturedSystems.push(sys)
        if (sys.includes('合参判官')) judgeCalls += 1
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({
          choices: [{ message: { content: '测试候选回复内容' }, finish_reason: 'stop' }],
        }))
      })
    })

    const handle = openXuanshuDb({ dbPath })
    saveProvider(handle.db, dataDir, {
      name: 'Mock OpenAI',
      protocol: 'OpenAI 兼容',
      baseUrl: mockLlm.url,
      model: 'mock-model',
      apiKey: 'sk-test-no-judge',
      isDefault: true,
      enabled: true,
    })
    handle.close()

    const started = await runCliInProcess(['consult', 'start', '--title', '判官开关测试', '--home', home], { env: offlineEnv(home) })
    const sessionId = started.json.data.sessionId

    const res = await runCliInProcess(
      [
        'consult', 'hecan',
        '--session', sessionId,
        '--question', '测一下禁用判官与指定档案',
        '--profile', 'friend',
        '--with-judge=false',
        '--home', home,
      ],
      { env: offlineEnv(home) },
    )
    expect(res.exitCode).toBe(0)
    expectSingleEnvelope(res)
    expect(judgeCalls).toBe(0)
    expect(res.json.data.bestOf.judgeMode).toBe('skipped')
    expect(res.json.data.convergence.judgeMode).toBe('skipped')
    expect(capturedSystems.some((s) => s.includes('好友阿明'))).toBe(true)
    expect(readFileSync(indexPath, 'utf8')).toBe(indexBefore)
    expect(readFileSync(snapshotPath, 'utf8')).toBe(snapshotBefore)
  })
})
