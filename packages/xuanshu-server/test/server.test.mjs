import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { HomeIsolationError } from '@xuanshu/core/home'
import { createXuanshuServer, isUnsafeBrowserPort } from '../src/server.mjs'

const tempDirs = []
const servers = []

function makeTempDir(prefix = 'xuanshu-v2-srv-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const srv of servers.splice(0)) {
    await srv.close()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('xuanshu-server · 本地服务与健康检查', () => {
  it('使用隔离 home 启动，幂等初始化 SQLite 与目录，健康检查返回正确元数据', async () => {
    const home = makeTempDir('xuanshu-v2-home-')
    const srv = await createXuanshuServer({ home, port: 0, dev: true })
    servers.push(srv)

    expect(srv.host).toBe('127.0.0.1')
    expect(existsSync(srv.dbPath)).toBe(true)
    expect(existsSync(join(srv.dataDir, 'pu'))).toBe(true)
    expect(existsSync(join(srv.dataDir, 'cang'))).toBe(true)

    const res = await fetch(`${srv.url}/api/health`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({
      ok: true,
      app: 'xuanshu',
      mode: 'dev',
      home: srv.home,
      dataDir: srv.dataDir,
      ftsEnabled: true,
      isolatedFromDsh: true,
    })
    expect(body.schemaVersion).toBeGreaterThanOrEqual(1)

    const missing = await fetch(`${srv.url}/api/nonexistent`)
    expect(missing.status).toBe(404)
    const missingBody = await missing.json()
    expect(missingBody.ok).toBe(false)
  })

  it('当 home 指向真实 ~/.dsh 或其子目录时，拒绝启动且不写入文件', async () => {
    const fakeUserHome = makeTempDir('xuanshu-fake-user-')
    const realDsh = join(fakeUserHome, '.dsh')

    await expect(
      createXuanshuServer({
        home: realDsh,
        port: 0,
        homedirPath: fakeUserHome,
      }),
    ).rejects.toThrow(HomeIsolationError)

    await expect(
      createXuanshuServer({
        home: join(realDsh, 'nested'),
        port: 0,
        homedirPath: fakeUserHome,
      }),
    ).rejects.toThrow(HomeIsolationError)

    expect(existsSync(realDsh)).toBe(false)
    // 确认默认 ~/.dsh 也不会被碰触（以真实 homedir 测试）
    await expect(
      createXuanshuServer({
        home: join(homedir(), '.dsh'),
        port: 0,
      }),
    ).rejects.toThrow(HomeIsolationError)
  })

  it('托管静态前端产物时支持 SPA 路由回落，并拒绝路径穿越', async () => {
    const home = makeTempDir('xuanshu-v2-spa-home-')
    const distDir = makeTempDir('xuanshu-v2-spa-dist-')
    mkdirSync(join(distDir, 'assets'), { recursive: true })
    writeFileSync(join(distDir, 'index.html'), '<!doctype html><html><body>xuanshu-v2-spa</body></html>')
    writeFileSync(join(distDir, 'assets', 'app.js'), 'console.log("ok")')

    const srv = await createXuanshuServer({ home, port: 0, webDistDir: distDir })
    servers.push(srv)

    const spaRes = await fetch(`${srv.url}/archive/pu`)
    expect(spaRes.status).toBe(200)
    expect(await spaRes.text()).toContain('xuanshu-v2-spa')

    const assetRes = await fetch(`${srv.url}/assets/app.js`)
    expect(assetRes.status).toBe(200)
    expect(await assetRes.text()).toContain('console.log("ok")')

    const traversalRes = await fetch(`${srv.url}/..%2Fpackage.json`)
    expect(traversalRes.status).toBe(403)
  })

  it('识别 WHATWG Fetch 禁用端口，供 port: 0 随机监听避让 Error: bad port', () => {
    expect(isUnsafeBrowserPort(6000)).toBe(true)
    expect(isUnsafeBrowserPort(6665)).toBe(true)
    expect(isUnsafeBrowserPort(6667)).toBe(true)
    expect(isUnsafeBrowserPort(6669)).toBe(true)
    expect(isUnsafeBrowserPort(10080)).toBe(true)
    expect(isUnsafeBrowserPort(4318)).toBe(false)
  })
})
