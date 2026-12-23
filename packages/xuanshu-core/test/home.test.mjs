import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  HomeIsolationError,
  pointsAtRealDshHome,
  resolveDataDir,
  resolveXuanshuHome,
} from '../src/home.mjs'

const FAKE_HOME = resolve('/tmp/xuanshu-fake-user-home')
const REAL_DSH = join(FAKE_HOME, '.dsh')

describe('xuanshu-core · home 隔离硬门', () => {
  it('默认解析到用户目录下的 .xuanshu，且不指向真实 ~/.dsh', () => {
    const resolved = resolveXuanshuHome({ env: {}, homedirPath: FAKE_HOME })
    expect(resolved.home).toBe(join(FAKE_HOME, '.xuanshu'))
    expect(resolved.realDsh).toBe(false)
    expect(resolved.source).toBe('product-default')
  })

  it('显式 XUANSHU_HOME 优先于旧变量 XUANSHU_DSH_HOME', () => {
    const custom = resolve('/tmp/xuanshu-custom')
    const legacy = resolve('/tmp/xuanshu-legacy')
    const resolved = resolveXuanshuHome({
      env: { XUANSHU_HOME: custom, XUANSHU_DSH_HOME: legacy },
      homedirPath: FAKE_HOME,
    })
    expect(resolved.home).toBe(custom)
    expect(resolved.source).toBe('XUANSHU_HOME')
    expect(resolved.realDsh).toBe(false)
  })

  it('拒绝指向真实 ~/.dsh 或其子目录的显式配置，并抛出可读错误', () => {
    expect(pointsAtRealDshHome(REAL_DSH, { homedirPath: FAKE_HOME })).toBe(true)
    expect(pointsAtRealDshHome(join(REAL_DSH, 'xuanshu'), { homedirPath: FAKE_HOME })).toBe(true)
    expect(pointsAtRealDshHome(join(FAKE_HOME, '.dsh-other'), { homedirPath: FAKE_HOME })).toBe(false)

    expect(() =>
      resolveXuanshuHome({ explicitHome: REAL_DSH, env: {}, homedirPath: FAKE_HOME }),
    ).toThrow(HomeIsolationError)

    expect(() =>
      resolveDataDir({ home: join(REAL_DSH, 'sub'), env: {}, homedirPath: FAKE_HOME }),
    ).toThrow(/\.dsh/)
  })

  it('拒绝通过环境变量 XUANSHU_HOME 指向真实 ~/.dsh', () => {
    expect(() =>
      resolveXuanshuHome({ env: { XUANSHU_HOME: REAL_DSH }, homedirPath: FAKE_HOME }),
    ).toThrow(HomeIsolationError)
  })

  it('dataDir 落在 <home>/xuanshu 下', () => {
    const custom = resolve('/tmp/xuanshu-isolated-dev')
    expect(resolveDataDir({ home: custom, env: {}, homedirPath: FAKE_HOME })).toBe(join(custom, 'xuanshu'))
  })

  it('拒绝通过软链或目录联接绕过真实 ~/.dsh 检查', () => {
    const root = mkdtempSync(join(tmpdir(), 'xuanshu-link-test-'))
    const fakeRealDsh = join(root, '.dsh')
    const sneakyLink = join(root, 'safe-looking')
    mkdirSync(fakeRealDsh, { recursive: true })
    try {
      symlinkSync(fakeRealDsh, sneakyLink, 'junction')
      expect(pointsAtRealDshHome(sneakyLink, { homedirPath: root })).toBe(true)
      expect(() =>
        resolveXuanshuHome({ explicitHome: join(sneakyLink, 'nested'), env: {}, homedirPath: root }),
      ).toThrow(HomeIsolationError)
    } finally {
      rmSync(sneakyLink, { force: true })
      rmSync(root, { recursive: true, force: true })
    }
  })
})
