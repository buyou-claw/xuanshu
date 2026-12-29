import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BAZI_SNAPSHOT_SCHEMA,
  HOROSA_LAUNCHER_ENV,
  resolveHorosaLeasePath,
  stopManagedHorosa,
} from '@xuanshu/core'
import { WORKTREE_ROOT, runCli, runCliInProcess } from './helpers/run-cli.mjs'

const STUB_SERVER = join(WORKTREE_ROOT, 'packages', 'xuanshu-cli', 'test', 'fixtures', 'stub-bazi-horosa-mcp.mjs')
const STUB_LAUNCHER_JSON = JSON.stringify([process.execPath, STUB_SERVER])

const tempDirs = []
const managedDataDirs = []

function makeTempHome(prefix = 'xs-cli-bazi-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function trackDataDir(home) {
  const dataDir = join(home, 'xuanshu')
  managedDataDirs.push(dataDir)
  return dataDir
}

async function getFreePort() {
  const srv = createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

function stubEnv() {
  return { [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON }
}

function offlineEnv(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-cache'),
    [HOROSA_LAUNCHER_ENV]: undefined,
  }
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
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('xuanshu-cli · bazi 命令（主视角、冷启动建档、两段式确认与合盘对照）', () => {
  it('bazi cities / profiles / get 纯只读且零副作用，help 列出全部 7 条 bazi 命令，get 兼容旧 snapshot.json', async () => {
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    expectSingleEnvelope(help)
    const names = help.json.data.commands.map((c) => c.name)
    for (const cmd of [
      'bazi.cities',
      'bazi.profiles',
      'bazi.get',
      'bazi.inspect',
      'bazi.cast',
      'bazi.delete',
      'bazi.compare',
    ]) {
      expect(names).toContain(cmd)
    }

    const emptyHome = makeTempHome('xs-cli-bazi-empty-')
    const env = offlineEnv(emptyHome)

    const cities = await runCli(['bazi', 'cities', '--query', '杭', '--limit', '5', '--home', emptyHome], { env })
    expect(cities.exitCode).toBe(0)
    expectSingleEnvelope(cities)
    expect(cities.json.ok).toBe(true)
    expect(cities.json.command).toBe('bazi.cities')
    expect(cities.json.responseStyle).toBe('receipt')
    expect(cities.json.data.cities).toHaveLength(1)
    expect(cities.json.data.cities[0]).toMatchObject({
      label: '浙江 · 杭州',
      timezone: 'Asia/Shanghai',
    })
    expect(existsSync(resolveHorosaLeasePath(join(emptyHome, 'xuanshu')))).toBe(false)
    expect(readdirSync(emptyHome)).toEqual([])

    const profiles = await runCliInProcess(['bazi', 'profiles', '--home', emptyHome], { env })
    expect(profiles.exitCode).toBe(0)
    expectSingleEnvelope(profiles)
    expect(profiles.json.responseStyle).toBe('receipt')
    expect(profiles.json.data.activeId).toBeNull()
    expect(profiles.json.data.profiles).toEqual([])
    expect(readdirSync(emptyHome)).toEqual([])

    const emptyGet = await runCliInProcess(['bazi', 'get', '--home', emptyHome], { env })
    expect(emptyGet.exitCode).toBe(0)
    expectSingleEnvelope(emptyGet)
    expect(emptyGet.json.data.state).toBe('empty')
    expect(emptyGet.json.data.snapshot).toBeNull()
    expect(readdirSync(emptyHome)).toEqual([])

    // 兼容旧 snapshot.json（无 profiles/index.json），纯只读不触发迁移写入
    const legacyHome = makeTempHome('xs-cli-bazi-legacy-')
    const legacyDataDir = join(legacyHome, 'xuanshu')
    mkdirSync(join(legacyDataDir, 'bazi'), { recursive: true })
    writeFileSync(
      join(legacyDataDir, 'bazi', 'snapshot.json'),
      JSON.stringify({
        schema: BAZI_SNAPSHOT_SCHEMA,
        generatedAt: '2026-12-20T00:00:00.000Z',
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
        basis: {
          clock: '09:40',
          trueSolar: '1994-05-18 09:44:13',
          timeAlgLabel: '真太阳时（经度 + 均时差校正）',
        },
        horosa: { ready: true, version: '0.57.0' },
      }, null, 2),
      'utf8',
    )

    const legacyGet = await runCliInProcess(['bazi', 'get', '--home', legacyHome], { env: offlineEnv(legacyHome) })
    expect(legacyGet.exitCode).toBe(0)
    expectSingleEnvelope(legacyGet)
    expect(legacyGet.json.responseStyle).toBe('four-part')
    expect(legacyGet.json.renderHint.sections).toEqual(['conclusion', 'evidence', 'gapsAndDivergence', 'actions'])
    expect(legacyGet.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(legacyGet.json.data.state).toBe('ready')
    expect(legacyGet.json.data.snapshot.pillars).toEqual({ year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' })
    expect(legacyGet.json.facts.join('\n')).toContain('甲戌')
    expect(legacyGet.json.facts.join('\n')).toContain('1994-05-18 09:44:13')
    expect(existsSync(join(legacyDataDir, 'bazi', 'profiles', 'index.json'))).toBe(false)
    expect(existsSync(resolveHorosaLeasePath(legacyDataDir))).toBe(false)

    // bazi get 拒绝非 self 的 --profile
    const badGet = await runCliInProcess(['bazi', 'get', '--profile', 'zhangsan', '--home', legacyHome], { env: offlineEnv(legacyHome) })
    expect(badGet.exitCode).toBe(2)
    expect(badGet.json.error.code).toBe('INVALID_ARGS')
  })

  it('首日 bazi cast：参数缺口/歧义返 clarification 且零写入，澄清闸原样返出，完整参数直写 self 建档', async () => {
    const home = makeTempHome('xs-cli-bazi-cast-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()

    // 缺少时间/性别/地点 -> 退出码 2 + clarification，零写入、零拉起 horosa
    const missing = await runCliInProcess(['bazi', 'cast', '--date', '1994-05-18', '--home', home, '--port', String(port)], { env: offlineEnv(home) })
    expect(missing.exitCode).toBe(2)
    expectSingleEnvelope(missing)
    expect(missing.json.ok).toBe(false)
    expect(missing.json.error.code).toBe('INVALID_ARGS')
    expect(missing.json.clarification?.required).toBe(true)
    expect(missing.json.clarification.missingFields).toEqual(expect.arrayContaining(['time', 'gender', 'location']))
    expect(readdirSync(home)).toEqual([])

    // 模糊城市名（"州" 匹配杭州与广州）-> 退出码 2 + 候选列表
    const ambiguous = await runCliInProcess(
      ['bazi', 'cast', '--date', '1994-05-18', '--time', '09:40', '--city', '州', '--gender', '男', '--home', home, '--port', String(port)],
      { env: offlineEnv(home) },
    )
    expect(ambiguous.exitCode).toBe(2)
    expectSingleEnvelope(ambiguous)
    expect(ambiguous.json.error.code).toBe('INVALID_ARGS')
    expect(ambiguous.json.clarification?.candidates?.length).toBeGreaterThanOrEqual(2)
    expect(readdirSync(home)).toEqual([])

    // 仅给经纬度未给时区 -> 拒绝臆测时区
    const noZone = await runCliInProcess(
      ['bazi', 'cast', '--date', '1994-05-18', '--time', '09:40', '--lat', '30.2741', '--lon', '120.1551', '--gender', '男', '--home', home, '--port', String(port)],
      { env: offlineEnv(home) },
    )
    expect(noZone.exitCode).toBe(2)
    expect(noZone.json.clarification?.missingFields).toContain('zone')
    expect(readdirSync(home)).toEqual([])

    // 命中底座澄清闸门 -> 原样透出 clarification，零建档写入
    const gated = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--note', 'TRIGGER_GATE',
        '--home', home,
        '--port', String(port),
        '--ephemeral',
      ],
      { env: stubEnv() },
    )
    expect(gated.exitCode).toBe(2)
    expectSingleEnvelope(gated)
    expect(gated.json.ok).toBe(false)
    expect(gated.json.error.code).toBe('HOROSA_CLARIFICATION_REQUIRED')
    expect(gated.json.clarification?.source).toBe('horosa-gate')
    expect(gated.json.clarification?.message).toBe('请先确认是否使用真太阳时及夏令时口径')
    expect(existsSync(join(dataDir, 'bazi', 'profiles', 'self.json'))).toBe(false)

    // 首次 self 建档直写成功 -> 返回四柱、真太阳时与 four-part 约束
    const cast = await runCli(
      [
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--home', home,
        '--port', String(port),
        '--ephemeral',
      ],
      { env: stubEnv() },
    )
    expect(cast.exitCode).toBe(0)
    expectSingleEnvelope(cast)
    expect(cast.json.ok).toBe(true)
    expect(cast.json.command).toBe('bazi.cast')
    expect(cast.json.responseStyle).toBe('four-part')
    expect(cast.json.renderHint.sections).toEqual(['conclusion', 'evidence', 'gapsAndDivergence', 'actions'])
    expect(cast.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(cast.json.data.applied).toBe(true)
    expect(cast.json.data.horosaUsed).toBe(true)
    expect(cast.json.data.snapshot.pillars).toEqual({ year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' })
    expect(cast.json.facts.join('\n')).toContain('1994-05-18 09:44:13')
    expect(cast.json.evidence.some((e) => e.source === 'horosa_cn_bazi_birth')).toBe(true)

    const got = await runCliInProcess(['bazi', 'get', '--home', home], { env: offlineEnv(home) })
    expect(got.exitCode).toBe(0)
    expect(got.json.data.state).toBe('ready')
    expect(got.json.data.snapshot.pillars.day).toBe('甲辰')
  }, 15_000)

  it('修改已有档案与 bazi delete 均强制两段式确认：无凭证仅返预览 diff 与 token，重放/篡改/伪造均退出码 2', async () => {
    const home = makeTempHome('xs-cli-bazi-confirm-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()

    const initial = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--home', home,
        '--port', String(port),
        '--ephemeral',
      ],
      { env: stubEnv() },
    )
    expect(initial.exitCode).toBe(0)

    // 1. 重复 bazi cast 不带 --confirm -> 仅预览 diff 与 token，零覆盖、零唤醒 horosa
    const preview = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(preview.exitCode).toBe(0)
    expectSingleEnvelope(preview)
    expect(preview.json.responseStyle).toBe('receipt')
    expect(preview.json.data.applied).toBe(false)
    expect(preview.json.confirmation?.required).toBe(true)
    expect(preview.json.confirmation.action).toBe('bazi.update')
    expect(preview.json.confirmation.targetId).toBe('self')
    expect(preview.json.confirmation.token).toMatch(/^tok_/)
    expect(preview.json.confirmation.preview.diff).toContain('1994-05-18')
    expect(preview.json.confirmation.preview.diff).toContain('1994-05-19')
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)

    // 确认前磁盘仍是旧值
    const beforeConfirm = await runCliInProcess(['bazi', 'get', '--home', home], { env: offlineEnv(home) })
    expect(beforeConfirm.json.data.snapshot.birth.date).toBe('1994-05-18')

    const updateToken = preview.json.confirmation.token

    // 伪造凭证拒绝
    const forged = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--confirm', 'tok_fake',
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(forged.exitCode).toBe(2)
    expect(forged.json.error.code).toBe('CONFIRM_INVALID')

    // 参数篡改拒绝
    const tampered = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-20',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--confirm', updateToken,
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(tampered.exitCode).toBe(2)
    expect(tampered.json.error.code).toBe('CONFIRM_MISMATCH')

    // 匹配凭证首次覆盖成功
    const updated = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--confirm', updateToken,
        '--home', home,
        '--port', String(port),
        '--ephemeral',
      ],
      { env: stubEnv() },
    )
    expect(updated.exitCode).toBe(0)
    expectSingleEnvelope(updated)
    expect(updated.json.responseStyle).toBe('four-part')
    expect(updated.json.data.applied).toBe(true)
    expect(updated.json.data.created).toBe(false)
    expect(updated.json.data.snapshot.pillars).toEqual({ year: '甲戌', month: '己巳', day: '乙巳', hour: '辛巳' })

    const afterUpdate = await runCliInProcess(['bazi', 'get', '--home', home], { env: offlineEnv(home) })
    expect(afterUpdate.json.data.snapshot.birth.date).toBe('1994-05-19')

    // 重放拒绝
    const replay = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--confirm', updateToken,
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(replay.exitCode).toBe(2)
    expect(replay.json.error.code).toBe('CONFIRM_REPLAYED')

    // 2. bazi delete 两段式确认
    const delMissing = await runCliInProcess(['bazi', 'delete', '--profile', 'nope', '--home', home], { env: offlineEnv(home) })
    expect(delMissing.exitCode).toBe(2)
    expect(delMissing.json.error.code).toBe('NOT_FOUND')

    const delPreview = await runCliInProcess(['bazi', 'delete', '--profile', 'self', '--home', home], { env: offlineEnv(home) })
    expect(delPreview.exitCode).toBe(0)
    expectSingleEnvelope(delPreview)
    expect(delPreview.json.responseStyle).toBe('receipt')
    expect(delPreview.json.data.applied).toBe(false)
    expect(delPreview.json.confirmation?.required).toBe(true)
    expect(delPreview.json.confirmation.action).toBe('bazi.delete')
    expect(delPreview.json.confirmation.targetId).toBe('self')
    expect(delPreview.json.confirmation.preview.diff).toContain('self')
    expect(existsSync(join(dataDir, 'bazi', 'profiles', 'self.json'))).toBe(true)

    const delToken = delPreview.json.confirmation.token
    const deleted = await runCliInProcess(
      ['bazi', 'delete', '--profile', 'self', '--confirm', delToken, '--home', home],
      { env: offlineEnv(home) },
    )
    expect(deleted.exitCode).toBe(0)
    expect(deleted.json.data.applied).toBe(true)
    expect(deleted.json.data.deleted).toBe(true)
    expect(existsSync(join(dataDir, 'bazi', 'profiles', 'self.json'))).toBe(false)

    const delReplay = await runCliInProcess(
      ['bazi', 'delete', '--profile', 'self', '--confirm', delToken, '--home', home],
      { env: offlineEnv(home) },
    )
    expect(delReplay.exitCode).toBe(2)
    expect(['NOT_FOUND', 'CONFIRM_REPLAYED']).toContain(delReplay.json.error.code)
  }, 20_000)

  it('无状态查他人与合盘对照：inspect/compare 绝不改写 activeId/snapshot/_base，删除 self 不提升他人，且拦截藏库 --mount', async () => {
    const home = makeTempHome('xs-cli-bazi-compare-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()

    // 先建 self，再建 zhangsan（复用同一短 TTL 租约，最后 stop 回收，测试更快）
    const env = stubEnv()
    const selfCast = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:40',
        '--city', '杭州',
        '--gender', '男',
        '--home', home,
        '--port', String(port),
      ],
      { env },
    )
    expect(selfCast.exitCode).toBe(0)

    const otherCast = await runCliInProcess(
      [
        'bazi', 'cast',
        '--profile', 'zhangsan',
        '--label', '张三',
        '--relation', '朋友',
        '--date', '1996-08-12',
        '--time', '14:20',
        '--city', '上海',
        '--gender', '女',
        '--home', home,
        '--port', String(port),
      ],
      { env },
    )
    expect(otherCast.exitCode).toBe(0)
    expect(otherCast.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'zhangsan' })
    expect(otherCast.json.data.activeId).toBe('self')

    const indexPath = join(dataDir, 'bazi', 'profiles', 'index.json')
    const snapshotPath = join(dataDir, 'bazi', 'snapshot.json')
    const selfPath = join(dataDir, 'bazi', 'profiles', 'self.json')
    const zhangsanPath = join(dataDir, 'bazi', 'profiles', 'zhangsan.json')
    const baseManifestPath = join(dataDir, 'pus', '_base', 'manifest.md')

    const indexBefore = readFileSync(indexPath, 'utf8')
    const snapshotBefore = readFileSync(snapshotPath, 'utf8')
    const selfBefore = readFileSync(selfPath, 'utf8')
    const zhangsanBefore = readFileSync(zhangsanPath, 'utf8')
    const baseBefore = readFileSync(baseManifestPath, 'utf8')
    expect(JSON.parse(indexBefore).activeId).toBe('self')
    expect(JSON.parse(snapshotBefore).profile.id).toBe('self')
    expect(baseBefore).toContain('甲辰')

    // bazi inspect 只读查他人（离线也能跑）
    const inspected = await runCliInProcess(
      ['bazi', 'inspect', '--profile', 'zhangsan', '--home', home],
      { env: offlineEnv(home) },
    )
    expect(inspected.exitCode).toBe(0)
    expectSingleEnvelope(inspected)
    expect(inspected.json.command).toBe('bazi.inspect')
    expect(inspected.json.responseStyle).toBe('four-part')
    expect(inspected.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'zhangsan' })
    expect(inspected.json.data.snapshot.profile.label).toBe('张三')
    expect(inspected.json.data.snapshot.pillars.day).toBe('戊午')
    expect(readFileSync(indexPath, 'utf8')).toBe(indexBefore)
    expect(readFileSync(snapshotPath, 'utf8')).toBe(snapshotBefore)

    // bazi compare --with zhangsan（调用 horosa_astro_relative）
    const compared = await runCliInProcess(
      ['bazi', 'compare', '--with', 'zhangsan', '--home', home, '--port', String(port)],
      { env },
    )
    expect(compared.exitCode).toBe(0)
    expectSingleEnvelope(compared)
    expect(compared.json.command).toBe('bazi.compare')
    expect(compared.json.responseStyle).toBe('four-part')
    expect(compared.json.renderHint).toMatchObject({
      sections: ['conclusion', 'evidence', 'gapsAndDivergence', 'actions'],
      maxActions: 3,
      separateFactsFromInference: true,
    })
    expect(compared.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self:zhangsan' })
    expect(compared.json.data.synastry.basis).toBe('horosa-relative')
    expect(compared.json.evidence.some((e) => e.basis === 'horosa-relative')).toBe(true)
    expect(compared.json.evidence.some((e) => e.source === 'day-master-relations')).toBe(true)
    expect(compared.json.evidence.some((e) => e.source === 'basis-differences')).toBe(true)
    expect(compared.json.evidence.some((e) => e.source === 'horosa_astro_relative')).toBe(true)

    // 原始档案、activeId、snapshot 与 _base 字节级未变
    expect(readFileSync(indexPath, 'utf8')).toBe(indexBefore)
    expect(readFileSync(snapshotPath, 'utf8')).toBe(snapshotBefore)
    expect(readFileSync(selfPath, 'utf8')).toBe(selfBefore)
    expect(readFileSync(zhangsanPath, 'utf8')).toBe(zhangsanBefore)
    expect(readFileSync(baseManifestPath, 'utf8')).toBe(baseBefore)

    // 事后再执行 bazi get，返回对象仍是 self
    const afterGet = await runCliInProcess(['bazi', 'get', '--home', home], { env: offlineEnv(home) })
    expect(afterGet.exitCode).toBe(0)
    expect(afterGet.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(afterGet.json.data.snapshot.profile.id).toBe('self')
    expect(afterGet.json.data.snapshot.pillars.day).toBe('甲辰')

    // bazi compare 缺盘立即拦截（退出码 2，不拉起 horosa）
    const emptyPort = await getFreePort()
    const missCompare = await runCliInProcess(
      ['bazi', 'compare', '--with', 'missing', '--home', home, '--port', String(emptyPort)],
      { env: offlineEnv(home) },
    )
    expect(missCompare.exitCode).toBe(2)
    expect(missCompare.json.error.code).toBe('INCOMPLETE_PROFILES')

    // --mount 藏库硬拒
    const blockedMount = await runCliInProcess(
      ['bazi', 'profiles', '--mount', 'cang-123', '--home', home],
      { env: offlineEnv(home) },
    )
    expect(blockedMount.exitCode).toBe(2)
    expect(blockedMount.json.error.code).toBe('POLICY_BLOCKED')

    // 删除 self 不得将 zhangsan 提升为 activeId 或写入 _base/manifest.md
    const delSelfPreview = await runCliInProcess(['bazi', 'delete', '--profile', 'self', '--home', home], { env: offlineEnv(home) })
    const delSelfDone = await runCliInProcess(
      ['bazi', 'delete', '--profile', 'self', '--confirm', delSelfPreview.json.confirmation.token, '--home', home],
      { env: offlineEnv(home) },
    )
    expect(delSelfDone.exitCode).toBe(0)
    expect(delSelfDone.json.data.activeId).toBeNull()
    expect(JSON.parse(readFileSync(indexPath, 'utf8')).activeId).toBeNull()
    expect(existsSync(snapshotPath)).toBe(false)
    expect(existsSync(baseManifestPath)).toBe(false)
    expect(existsSync(zhangsanPath)).toBe(true)

    // 显式回收测试底座
    await stopManagedHorosa({ dataDir, port })
  }, 25_000)

  it('bazi cast 支持负数经纬度（--lat -33.86 --lon -118.24）与别名参数，且底座离线/澄清闸不消耗确认凭证', async () => {
    const home = makeTempHome('xs-cli-bazi-neg-token-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()
    const env = stubEnv()

    const initial = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:40',
        '--gender', '男',
        '--latitude', '-33.86',
        '--longitude', '-118.24',
        '--timezone', '-08:00',
        '--clarification-notes', '南半球西经测试',
        '--home', home,
        '--port', String(port),
      ],
      { env },
    )
    expect(initial.exitCode).toBe(0)
    expectSingleEnvelope(initial)
    expect(initial.json.data.snapshot.birth.latitude).toBe(-33.86)
    expect(initial.json.data.snapshot.birth.longitude).toBe(-118.24)
    expect(initial.json.data.snapshot.birth.zone).toBe('-08:00')

    // 停掉 stub 底座，进入更新流程拿确认凭证
    await stopManagedHorosa({ dataDir, port })

    const preview = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '10:00',
        '--gender', '男',
        '--lat', '-33.86',
        '--lon', '-118.24',
        '--zone', '-08:00',
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(preview.exitCode).toBe(0)
    const token = preview.json.confirmation?.token
    expect(token).toBeTruthy()

    // 1. 底座离线：请求失败，但确认凭证不得被消耗
    const offlineAttempt = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '10:00',
        '--gender', '男',
        '--lat', '-33.86',
        '--lon', '-118.24',
        '--zone', '-08:00',
        '--confirm', token,
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    expect(offlineAttempt.exitCode).not.toBe(0)

    // 2. 底座恢复正常后，同一张 token 仍可成功完成更新！
    const okAttempt = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-19',
        '--time', '10:00',
        '--gender', '男',
        '--lat', '-33.86',
        '--lon', '-118.24',
        '--zone', '-08:00',
        '--confirm', token,
        '--home', home,
        '--port', String(port),
      ],
      { env },
    )
    expect(okAttempt.exitCode).toBe(0)
    expect(okAttempt.json.data.applied).toBe(true)
    expect(okAttempt.json.data.snapshot.birth.date).toBe('1994-05-19')

    // 3. 底座命中澄清闸：请求被拒，但确认凭证仍未被消耗（consumed_at === null）
    const gatePreview = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-20',
        '--time', '10:00',
        '--gender', '男',
        '--lat', '-33.86',
        '--lon', '-118.24',
        '--zone', '-08:00',
        '--note', 'TRIGGER_GATE',
        '--home', home,
        '--port', String(port),
      ],
      { env: offlineEnv(home) },
    )
    const gateToken = gatePreview.json.confirmation?.token
    expect(gateToken).toBeTruthy()
    const gateAttempt = await runCliInProcess(
      [
        'bazi', 'cast',
        '--date', '1994-05-20',
        '--time', '10:00',
        '--gender', '男',
        '--lat', '-33.86',
        '--lon', '-118.24',
        '--zone', '-08:00',
        '--note', 'TRIGGER_GATE',
        '--confirm', gateToken,
        '--home', home,
        '--port', String(port),
      ],
      { env },
    )
    expect(gateAttempt.exitCode).toBe(2)
    expect(gateAttempt.json.error.code).toBe('HOROSA_CLARIFICATION_REQUIRED')

    const { openXuanshuDb } = await import('@xuanshu/core')
    const h = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    try {
      const row = h.db.prepare('SELECT consumed_at FROM agent_confirm_tokens WHERE token = ?').get(gateToken)
      expect(row?.consumed_at).toBeNull()
    } finally {
      h.close()
    }

    await stopManagedHorosa({ dataDir, port })
  }, 25_000)
})
