import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { openXuanshuDb } from '../src/db.mjs'
import { createCangStore } from '../src/cang.mjs'
import {
  AgentPolicyError,
  ConfirmTokenError,
  assertAgentSafeMountId,
  assertAgentSafePath,
  computePayloadHash,
  consumeConfirmToken,
  issueConfirmToken,
  peekConfirmToken,
} from '../src/index.mjs'

const tempDirs = []
function makeTempDir(prefix = 'xuanshu-confirm-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function expectConfirmError(fn, expectedCode) {
  let caught = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(ConfirmTokenError)
  expect(caught.code).toBe(expectedCode)
  expect(caught.message.length).toBeGreaterThan(0)
}

function expectPolicyBlocked(fn) {
  let caught = null
  try {
    fn()
  } catch (err) {
    caught = err
  }
  expect(caught).toBeInstanceOf(AgentPolicyError)
  expect(caught.code).toBe('POLICY_BLOCKED')
  expect(caught.message.length).toBeGreaterThan(0)
}

describe('xuanshu-core · 两段式确认凭证与敏感路径守卫', () => {
  it('computePayloadHash 对键顺序无关且对取值变化敏感', () => {
    const h1 = computePayloadHash({ b: 2, a: 1, nested: { y: true, x: ['u', 'v'] }, skip: undefined })
    const h2 = computePayloadHash({ nested: { x: ['u', 'v'], y: true }, a: 1, b: 2 })
    const h3 = computePayloadHash({ a: 1, b: 3, nested: { x: ['u', 'v'], y: true } })
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
  })

  it('computePayloadHash 区分 Set / Map / RegExp 与空对象且 Set/Map 与插入顺序无关', () => {
    const emptyObj = computePayloadHash({})
    const emptySet = computePayloadHash(new Set())
    const setAB = computePayloadHash(new Set(['a', 'b']))
    const setBA = computePayloadHash(new Set(['b', 'a']))
    const setAC = computePayloadHash(new Set(['a', 'c']))
    const emptyMap = computePayloadHash(new Map())
    const map1 = computePayloadHash(new Map([['x', 1], ['y', 2]]))
    const map2 = computePayloadHash(new Map([['y', 2], ['x', 1]]))
    const map3 = computePayloadHash(new Map([['x', 1], ['y', 3]]))
    const reI = computePayloadHash(/abc/i)
    const reG = computePayloadHash(/abc/g)

    expect(emptySet).not.toBe(emptyObj)
    expect(emptyMap).not.toBe(emptyObj)
    expect(emptyMap).not.toBe(emptySet)
    expect(setAB).toBe(setBA)
    expect(setAB).not.toBe(setAC)
    expect(map1).toBe(map2)
    expect(map1).not.toBe(map3)
    expect(reI).not.toBe(emptyObj)
    expect(reI).not.toBe(reG)
  })

  it('peekConfirmToken 只读校验不消耗凭证，随后 consumeConfirmToken 仍可消费一次', () => {
    const dbHandle = openXuanshuDb({ dbPath: ':memory:' })
    try {
      const now = new Date('2026-12-26T04:00:00.000Z')
      const payload = { profileId: 'self', date: '1994-05-18' }
      const issued = issueConfirmToken(dbHandle.db, {
        action: 'bazi.update',
        targetId: 'self',
        payload,
        ttlMs: 60_000,
        now,
      })
      const peeked = peekConfirmToken(dbHandle.db, {
        token: issued.token,
        action: 'bazi.update',
        targetId: 'self',
        payload,
        now,
      })
      expect(peeked.ok).toBe(true)
      // 尚未被消费，可再次 peek 并随后原子消费
      const consumed = consumeConfirmToken(dbHandle.db, {
        token: issued.token,
        action: 'bazi.update',
        targetId: 'self',
        payload,
        now,
      })
      expect(consumed.ok).toBe(true)
      expectConfirmError(
        () => peekConfirmToken(dbHandle.db, {
          token: issued.token,
          action: 'bazi.update',
          targetId: 'self',
          payload,
          now,
        }),
        'CONFIRM_REPLAYED',
      )
      expectConfirmError(
        () => peekConfirmToken(dbHandle.db, {
          token: 'tok_missing',
          action: 'bazi.update',
          targetId: 'self',
          payload,
          now,
        }),
        'CONFIRM_INVALID',
      )
    } finally {
      dbHandle.close()
    }
  })

  it('issueConfirmToken 与 consumeConfirmToken 支持一次性原子消费并拒绝重放/过期/篡改/伪造/缺失', () => {
    const dbHandle = openXuanshuDb({ dbPath: ':memory:' })
    try {
      const baseTime = new Date('2026-12-26T04:00:00.000Z')
      const payload = { title: '事业谱', body: '# 事业\n长期规划', tags: ['工作'] }

      const issued = issueConfirmToken(dbHandle.db, {
        action: 'pu.create',
        targetId: 'career',
        payload,
        preview: { op: 'create', slug: 'career' },
        ttlMs: 60_000,
        now: baseTime,
      })

      expect(issued.required).toBe(true)
      expect(issued.token).toMatch(/^tok_[A-Za-z0-9_-]+$/)
      expect(issued.action).toBe('pu.create')
      expect(issued.targetId).toBe('career')
      expect(issued.payloadHash).toBe(computePayloadHash(payload))
      expect(issued.expiresAt).toBe('2026-12-26T04:01:00.000Z')
      expect(issued.preview).toEqual({ op: 'create', slug: 'career' })

      // 缺失与伪造
      expectConfirmError(
        () => consumeConfirmToken(dbHandle.db, { token: '', action: 'pu.create', targetId: 'career', payload, now: baseTime }),
        'CONFIRM_REQUIRED',
      )
      expectConfirmError(
        () => consumeConfirmToken(dbHandle.db, { token: 'tok_forged', action: 'pu.create', targetId: 'career', payload, now: baseTime }),
        'CONFIRM_INVALID',
      )

      // 参数/目标/动作篡改不得消耗凭证
      expectConfirmError(
        () => consumeConfirmToken(dbHandle.db, { token: issued.token, action: 'pu.delete', targetId: 'career', payload, now: baseTime }),
        'CONFIRM_MISMATCH',
      )
      expectConfirmError(
        () => consumeConfirmToken(dbHandle.db, { token: issued.token, action: 'pu.create', targetId: 'other', payload, now: baseTime }),
        'CONFIRM_MISMATCH',
      )
      expectConfirmError(
        () =>
          consumeConfirmToken(dbHandle.db, {
            token: issued.token,
            action: 'pu.create',
            targetId: 'career',
            payload: { ...payload, body: '# 被篡改' },
            now: baseTime,
          }),
        'CONFIRM_MISMATCH',
      )

      // 首次匹配成功消费
      const consumed = consumeConfirmToken(dbHandle.db, {
        token: issued.token,
        action: 'pu.create',
        targetId: 'career',
        payload: { tags: ['工作'], body: '# 事业\n长期规划', title: '事业谱' },
        now: new Date('2026-12-26T04:00:30.000Z'),
      })
      expect(consumed.ok).toBe(true)
      expect(consumed.consumedAt).toBe('2026-12-26T04:00:30.000Z')

      // 二次重放必须被拒绝
      expectConfirmError(
        () =>
          consumeConfirmToken(dbHandle.db, {
            token: issued.token,
            action: 'pu.create',
            targetId: 'career',
            payload,
            now: new Date('2026-12-26T04:00:31.000Z'),
          }),
        'CONFIRM_REPLAYED',
      )

      // 过期凭证必须被拒绝
      const expiring = issueConfirmToken(dbHandle.db, {
        action: 'shiji.delete',
        targetId: 'sj-1',
        payload: { id: 'sj-1' },
        ttlMs: 1000,
        now: baseTime,
      })
      expectConfirmError(
        () =>
          consumeConfirmToken(dbHandle.db, {
            token: expiring.token,
            action: 'shiji.delete',
            targetId: 'sj-1',
            payload: { id: 'sj-1' },
            now: new Date('2026-12-26T04:00:01.000Z'),
          }),
        'CONFIRM_EXPIRED',
      )
    } finally {
      dbHandle.close()
    }
  })

  it('assertAgentSafePath 硬拒 ~/.dsh、藏库及父子重叠/软链/URI、凭据目录与 horosa-mcp.token，放行普通文件', () => {
    const root = makeTempDir('xuanshu-guard-')
    const fakeHome = join(root, 'userhome')
    const fakeRealDsh = join(fakeHome, '.dsh')
    const dataDir = join(root, 'xuanshu-home', 'xuanshu')
    const credDir = join(dataDir, 'credentials')
    const cangFolder = join(root, 'my-cang-folder')
    const cangNested = join(cangFolder, 'nested', 'book.md')
    const safeFile = join(root, 'safe-notes', 'pu.md')
    mkdirSync(fakeRealDsh, { recursive: true })
    mkdirSync(credDir, { recursive: true })
    mkdirSync(join(cangFolder, 'nested'), { recursive: true })
    mkdirSync(join(root, 'safe-notes'), { recursive: true })
    writeFileSync(cangNested, 'secret cang', 'utf8')
    writeFileSync(safeFile, '# 安全内容', 'utf8')
    writeFileSync(join(credDir, 'providers.json'), '{}', 'utf8')
    writeFileSync(join(credDir, 'horosa-mcp.token'), 'tok-secret', 'utf8')

    const cangStore = createCangStore(dataDir)
    cangStore.register({ path: cangFolder, name: '私密藏', tags: ['私'] })

    const opts = { dataDir, cangStore, homedirPath: fakeHome, realHome: fakeRealDsh }

    expect(assertAgentSafePath(safeFile, opts)).toBe(resolve(safeFile))

    // ~/.dsh 与子路径
    expectPolicyBlocked(() => assertAgentSafePath(fakeRealDsh, opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(fakeRealDsh, 'config.json'), opts))

    // 藏库路径、子路径、父路径与 file:// URI
    expectPolicyBlocked(() => assertAgentSafePath(cangFolder, opts))
    expectPolicyBlocked(() => assertAgentSafePath(cangNested, opts))
    expectPolicyBlocked(() => assertAgentSafePath(root, opts))
    expectPolicyBlocked(() => assertAgentSafePath(pathToFileURL(cangNested).href, opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(dataDir, 'cang'), opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(dataDir, 'cang', 'registry.jsonl'), opts))

    // 凭据目录与 token
    expectPolicyBlocked(() => assertAgentSafePath(credDir, opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(credDir, 'providers.json'), opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(credDir, 'horosa-mcp.token'), opts))
    expectPolicyBlocked(() => assertAgentSafePath(join(root, 'copy', 'horosa-mcp.token'), opts))

    // 不传 cangStore 但传 dataDir 仍应兜底读取 registry.jsonl 拦住藏库
    expectPolicyBlocked(() => assertAgentSafePath(cangNested, { dataDir, homedirPath: fakeHome, realHome: fakeRealDsh }))

    // 软链接指向藏库（若平台允许创建软链接/junction）
    const linkPath = join(root, 'link-to-cang')
    let linked = false
    try {
      symlinkSync(cangFolder, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
      linked = true
    } catch { /* ignore if environment forbids symlink */ }
    if (linked) {
      expectPolicyBlocked(() => assertAgentSafePath(join(linkPath, 'nested', 'book.md'), opts))
    }

    // mountId 守卫
    expect(assertAgentSafeMountId('mnt-proj-1')).toBe('mnt-proj-1')
    expectPolicyBlocked(() => assertAgentSafeMountId('cang-1234'))
    expectPolicyBlocked(() => assertAgentSafeMountId('credentials-dir'))
    expectPolicyBlocked(() => assertAgentSafeMountId('my-.dsh-mount'))
  })
})
