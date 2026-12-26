import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HOROSA_LAUNCHER_ENV,
  HOROSA_LEASE_SCHEMA,
  resolveHorosaLeasePath,
  stopManagedHorosa,
} from '@xuanshu/core'
import { withHorosaLease } from '../src/index.mjs'
import { WORKTREE_ROOT, runCli, runCliInProcess } from './helpers/run-cli.mjs'

const STUB_SERVER = join(WORKTREE_ROOT, 'packages', 'xuanshu-core', 'test', 'fixtures', 'stub-horosa-mcp.mjs')
const STUB_LAUNCHER_JSON = JSON.stringify([process.execPath, STUB_SERVER])

const tempDirs = []
const servers = []
const managedDataDirs = []

function makeTempHome(prefix = 'xuanshu-cli-horosa-') {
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

function isPidAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

async function waitFor(predicate, { timeoutMs = 6000, intervalMs = 60 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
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

describe('xuanshu-cli · horosa status / start / stop 与 withHorosaLease', () => {
  it('help 列出 horosa status / start / stop，且纯本地命令与 horosa status 不产生租约或状态文件', async () => {
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    expectSingleEnvelope(help)
    const names = help.json.data.commands.map((c) => c.name)
    expect(names).toContain('horosa.status')
    expect(names).toContain('horosa.start')
    expect(names).toContain('horosa.stop')

    const home = makeTempHome('xs-cli-horosa-ro-')
    const port = await getFreePort()
    const env = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
      [HOROSA_LAUNCHER_ENV]: undefined,
    }

    const doc = await runCliInProcess(['doctor', '--home', home], { env })
    expect(doc.exitCode).toBe(0)
    expectSingleEnvelope(doc)
    expect(readdirSync(home)).toEqual([])

    const st = await runCli(['horosa', 'status', '--home', home, '--port', String(port)], { env })
    expect(st.exitCode).toBe(0)
    expectSingleEnvelope(st)
    expect(st.json.ok).toBe(true)
    expect(st.json.command).toBe('horosa.status')
    expect(st.json.data.endpoint.verdict).toBe('free')
    expect(st.json.data.managed).toBe(false)
    expect(st.json.data.lease).toBeNull()
    expect(st.json.data.tokenFilePresent).toBe(false)
    expect(readdirSync(home)).toEqual([])
  })

  it('horosa start --ephemeral 明确拒绝并返回退出码 2', async () => {
    const home = makeTempHome('xs-cli-horosa-eph-arg-')
    const res = await runCliInProcess(['horosa', 'start', '--home', home, '--ephemeral'])
    expect(res.exitCode).toBe(2)
    expectSingleEnvelope(res)
    expect(res.json.ok).toBe(false)
    expect(res.json.error.code).toBe('INVALID_ARGS')
    expect(res.json.error.recoveryHint).toBeTruthy()
    expect(readdirSync(home)).toEqual([])
  })

  it('外部 horosa-ready 实例会被复用且 horosa stop 绝不停止它', async () => {
    const home = makeTempHome('xs-cli-horosa-ext-')
    const ext = await startHttpServer((req, res) => {
      if (req.method === 'GET') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'ext-cli-sess' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { version: '0.57.0' } } }))
    })

    const start = await runCliInProcess(['horosa', 'start', '--home', home, '--port', String(ext.port)])
    expect(start.exitCode).toBe(0)
    expectSingleEnvelope(start)
    expect(start.json.ok).toBe(true)
    expect(start.json.data.started).toBe(false)
    expect(start.json.data.reused).toBe(true)
    expect(start.json.data.managed).toBe(false)
    expect(start.json.data.verdict).toBe('horosa-ready')
    expect(existsSync(resolveHorosaLeasePath(join(home, 'xuanshu')))).toBe(false)

    const stop = await runCliInProcess(['horosa', 'stop', '--home', home, '--port', String(ext.port)])
    expect(stop.exitCode).toBe(0)
    expectSingleEnvelope(stop)
    expect(stop.json.ok).toBe(true)
    expect(stop.json.data.stopped).toBe(false)
    expect(stop.json.data.verdict).toBe('horosa-ready')

    const status = await runCliInProcess(['horosa', 'status', '--home', home, '--port', String(ext.port)])
    expect(status.exitCode).toBe(0)
    expect(status.json.data.endpoint.verdict).toBe('horosa-ready')
  })

  it('occupied-foreign 与运行时缺失均返回结构化错误、recoveryHint 与退出码 1，零残留文件', async () => {
    const home = makeTempHome('xs-cli-horosa-err-')
    const foreign = await startHttpServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('foreign')
    })

    const occ = await runCliInProcess(['horosa', 'start', '--home', home, '--port', String(foreign.port)], {
      env: {
        HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
        XUANSHU_CACHE_DIR: join(home, 'no-cache'),
        [HOROSA_LAUNCHER_ENV]: undefined,
      },
    })
    expect(occ.exitCode).toBe(1)
    expectSingleEnvelope(occ)
    expect(occ.json.ok).toBe(false)
    expect(occ.json.error.code).toBe('HOROSA_PORT_OCCUPIED')
    expect(occ.json.error.recoveryHint).toBeTruthy()
    expect(readdirSync(home)).toEqual([])

    const freePort = await getFreePort()
    const miss = await runCliInProcess(['horosa', 'start', '--home', home, '--port', String(freePort)], {
      env: {
        HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
        XUANSHU_CACHE_DIR: join(home, 'no-cache'),
        [HOROSA_LAUNCHER_ENV]: undefined,
      },
    })
    expect(miss.exitCode).toBe(1)
    expectSingleEnvelope(miss)
    expect(miss.json.ok).toBe(false)
    expect(miss.json.error.code).toBe('HOROSA_RUNTIME_MISSING')
    expect(miss.json.error.recoveryHint).toBeTruthy()
    expect(readdirSync(home)).toEqual([])
  })

  it('free 端口通过 CLI 立即返回并拉起托管实例、连续调用复用、零 token 泄漏、可 stop 也可按 TTL 自动退出', async () => {
    const home1 = makeTempHome('xs-cli-horosa-stop-')
    const dataDir1 = trackDataDir(home1)
    const port1 = await getFreePort()
    const env = { [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON }

    const s1 = await runCli(['horosa', 'start', '--home', home1, '--port', String(port1), '--idle-ttl-ms', '60000'], { env })
    expect(s1.exitCode).toBe(0)
    expectSingleEnvelope(s1)
    expect(s1.json.ok).toBe(true)
    expect(s1.json.data.started).toBe(true)
    expect(s1.json.data.managed).toBe(true)
    expect(s1.json.data.pid).toBeGreaterThan(0)
    expect(s1.json.data.horosaPid).toBeGreaterThan(0)

    const tokenPath = join(dataDir1, 'credentials', 'horosa-mcp.token')
    expect(existsSync(tokenPath)).toBe(true)
    const token = readFileSync(tokenPath, 'utf8').trim()
    expect(s1.stdout).not.toContain(token)

    const s2 = await runCliInProcess(['horosa', 'start', '--home', home1, '--port', String(port1)], { env })
    expect(s2.exitCode).toBe(0)
    expectSingleEnvelope(s2)
    expect(s2.json.data.started).toBe(false)
    expect(s2.json.data.reused).toBe(true)
    expect(s2.json.data.managed).toBe(true)
    expect(s2.json.data.pid).toBe(s1.json.data.pid)
    expect(s2.stdout).not.toContain(token)

    const st = await runCliInProcess(['horosa', 'status', '--home', home1, '--port', String(port1)], { env })
    expect(st.exitCode).toBe(0)
    expect(st.json.data.managed).toBe(true)
    expect(st.json.data.alive).toBe(true)
    expect(st.json.data.lease.schema).toBe(HOROSA_LEASE_SCHEMA)
    expect(st.stdout).not.toContain(token)

    const stopped = await runCli(['horosa', 'stop', '--home', home1, '--port', String(port1)], { env })
    expect(stopped.exitCode).toBe(0)
    expectSingleEnvelope(stopped)
    expect(stopped.json.data.stopped).toBe(true)
    expect(stopped.json.data.leaseCleared).toBe(true)
    expect(existsSync(resolveHorosaLeasePath(dataDir1))).toBe(false)
    expect(isPidAlive(s1.json.data.pid)).toBe(false)
    expect(isPidAlive(s1.json.data.horosaPid)).toBe(false)

    // 验证短 TTL 自动退出
    const home2 = makeTempHome('xs-cli-horosa-ttl-')
    const dataDir2 = trackDataDir(home2)
    const port2 = await getFreePort()
    const s3 = await runCliInProcess(['horosa', 'start', '--home', home2, '--port', String(port2), '--idle-ttl-ms', '450'], { env })
    expect(s3.exitCode).toBe(0)
    expect(s3.json.data.started).toBe(true)
    const gone = await waitFor(
      async () => !existsSync(resolveHorosaLeasePath(dataDir2)) && !isPidAlive(s3.json.data.pid) && !isPidAlive(s3.json.data.horosaPid),
      { timeoutMs: 5000, intervalMs: 60 },
    )
    expect(gone).toBe(true)
  })

  it('withHorosaLease 在 --ephemeral 下仅回收本次自启实例，绝不停止外部实例', async () => {
    const home = makeTempHome('xs-cli-horosa-helper-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()
    let seenLease = null

    await withHorosaLease(
      {
        home: { home },
        globals: { home, ephemeral: true },
        flags: { port: String(port), 'idle-ttl-ms': '60000' },
        env: { ...process.env, [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON },
      },
      async (lease) => {
        seenLease = lease
        expect(lease.started).toBe(true)
        expect(lease.managed).toBe(true)
      },
    )

    expect(seenLease).not.toBeNull()
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)
    expect(isPidAlive(seenLease.pid)).toBe(false)

    const ext = await startHttpServer((req, res) => {
      res.writeHead(405, { allow: 'POST' })
      res.end()
    })
    const extTokenDir = join(dataDir, 'credentials')
    mkdirSync(extTokenDir, { recursive: true })
    writeFileSync(join(extTokenDir, 'horosa-mcp.token'), 'unused-token\n')

    await withHorosaLease(
      {
        home: { home },
        globals: { home, ephemeral: true },
        flags: { port: String(ext.port) },
        env: { ...process.env, [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON },
      },
      async (lease) => {
        expect(lease.started).toBe(false)
        expect(lease.reused).toBe(true)
        expect(lease.managed).toBe(false)
      },
    )

    const afterExt = await runCliInProcess(['horosa', 'status', '--home', home, '--port', String(ext.port)])
    expect(afterExt.exitCode).toBe(0)
    expect(afterExt.json.data.endpoint.verdict).toBe('horosa-ready')
  })
})
