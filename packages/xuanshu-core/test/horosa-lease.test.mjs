import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HOROSA_LEASE_OWNER,
  HOROSA_LEASE_SCHEMA,
  ensureManagedHorosa,
  getHorosaLeaseStatus,
  resolveHorosaLeasePath,
  sanitizeHorosaChildEnv,
  stopManagedHorosa,
} from '../src/index.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const STUB_SERVER = join(HERE, 'fixtures', 'stub-horosa-mcp.mjs')
const STUB_LAUNCHER = [process.execPath, STUB_SERVER]

const temps = []
const servers = []
const managedDataDirs = []

function makeDataDir(prefix = 'xs-lease-') {
  const root = mkdtempSync(join(tmpdir(), prefix))
  temps.push(root)
  return join(root, 'xuanshu')
}

function trackManaged(dataDir) {
  managedDataDirs.push(dataDir)
  return dataDir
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
  const server = createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

afterEach(async () => {
  while (managedDataDirs.length) {
    const dir = managedDataDirs.pop()
    await stopManagedHorosa({ dataDir: dir }).catch(() => {})
  }
  while (servers.length) {
    const srv = servers.pop()
    await new Promise((resolve) => srv.close(() => resolve()))
  }
  while (temps.length) {
    rmSync(temps.pop(), { recursive: true, force: true })
  }
})

describe('horosa-lease · Slice 1 只读状态与外部实例保护', () => {
  it('getHorosaLeaseStatus 在空目录上保持纯只读，不创建租约或任何文件', async () => {
    const dataDir = makeDataDir('xs-lease-empty-')
    const port = await getFreePort()

    const status = await getHorosaLeaseStatus({ dataDir, port })

    expect(status.endpoint.verdict).toBe('free')
    expect(status.lease).toBeNull()
    expect(status.managed).toBe(false)
    expect(status.alive).toBe(false)
    expect(status.stale).toBe(false)
    expect(status.tokenFilePresent).toBe(false)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)
    expect(existsSync(dataDir)).toBe(false)
    expect(readdirSync(join(dataDir, '..'))).toEqual([])
  })

  it('stopManagedHorosa 面对外部 horosa-ready 实例绝不杀进程且返回 stopped=false', async () => {
    const dataDir = makeDataDir('xs-lease-ext-stop-')
    const ext = await startHttpServer((req, res) => {
      if (req.method === 'GET') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'ext-sess' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { version: '0.57.0' } } }))
    })

    const stopped = await stopManagedHorosa({ dataDir, port: ext.port })
    expect(stopped.ok).toBe(true)
    expect(stopped.stopped).toBe(false)
    expect(stopped.reason).toBe('NO_MANAGED_LEASE')
    expect(stopped.verdict).toBe('horosa-ready')

    const after = await getHorosaLeaseStatus({ dataDir, port: ext.port })
    expect(after.endpoint.verdict).toBe('horosa-ready')
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)
  })
})

describe('horosa-lease · Slice 2 守卫门禁、外部复用与陈旧租约清理', () => {
  it('拒绝非回环地址并返回 NON_LOOPBACK_HOST / exitCode=2，零文件副作用', async () => {
    const dataDir = makeDataDir('xs-lease-nonloop-')
    const res = await ensureManagedHorosa({ dataDir, host: '192.168.1.10', port: 18765 })
    expect(res.ok).toBe(false)
    expect(res.errorCode).toBe('NON_LOOPBACK_HOST')
    expect(res.exitCode).toBe(2)
    expect(res.recoveryHint).toBeTruthy()
    expect(existsSync(dataDir)).toBe(false)
  })

  it('occupied-foreign 端口返回 HOROSA_PORT_OCCUPIED 与 recoveryHint，零文件副作用', async () => {
    const dataDir = makeDataDir('xs-lease-foreign-')
    const foreign = await startHttpServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('not mcp')
    })

    const res = await ensureManagedHorosa({
      dataDir,
      port: foreign.port,
      runtimeRoot: join(dataDir, 'missing-runtime'),
      cacheDir: join(dataDir, 'missing-cache'),
    })

    expect(res.ok).toBe(false)
    expect(res.verdict).toBe('occupied-foreign')
    expect(res.errorCode).toBe('HOROSA_PORT_OCCUPIED')
    expect(res.exitCode).toBe(1)
    expect(res.recoveryHint).toBeTruthy()
    expect(existsSync(dataDir)).toBe(false)
  })

  it('probe-failed（监听但不应答）返回 HOROSA_PROBE_FAILED 与 recoveryHint', async () => {
    const dataDir = makeDataDir('xs-lease-probe-fail-')
    const hangingSockets = new Set()
    const tcpServer = net.createServer((socket) => {
      hangingSockets.add(socket)
      socket.on('close', () => hangingSockets.delete(socket))
    })
    await new Promise((resolve) => tcpServer.listen(0, '127.0.0.1', resolve))
    const { port } = tcpServer.address()

    try {
      const res = await ensureManagedHorosa({ dataDir, port })
      expect(res.ok).toBe(false)
      expect(res.verdict).toBe('probe-failed')
      expect(res.errorCode).toBe('HOROSA_PROBE_FAILED')
      expect(res.exitCode).toBe(1)
      expect(res.recoveryHint).toBeTruthy()
      expect(existsSync(dataDir)).toBe(false)
    } finally {
      for (const s of hangingSockets) s.destroy()
      await new Promise((resolve) => tcpServer.close(resolve))
    }
  })

  it('free 端口但运行时缺失时返回 HOROSA_RUNTIME_MISSING 与 recoveryHint，零文件副作用', async () => {
    const dataDir = makeDataDir('xs-lease-missing-rt-')
    const port = await getFreePort()
    const res = await ensureManagedHorosa({
      dataDir,
      port,
      runtimeRoot: join(dataDir, 'no-runtime'),
      cacheDir: join(dataDir, 'no-cache'),
    })

    expect(res.ok).toBe(false)
    expect(res.verdict).toBe('free')
    expect(res.errorCode).toBe('HOROSA_RUNTIME_MISSING')
    expect(res.exitCode).toBe(1)
    expect(res.recoveryHint).toBeTruthy()
    expect(existsSync(dataDir)).toBe(false)
  })

  it('外部 horosa-ready 实例会被直接复用且不写租约；ephemeral release() 绝不停止它', async () => {
    const dataDir = makeDataDir('xs-lease-ext-reuse-')
    const token = 'secret-ext-token-do-not-leak'
    mkdirSync(join(dataDir, 'credentials'), { recursive: true })
    writeFileSync(join(dataDir, 'credentials', 'horosa-mcp.token'), `${token}\n`)

    const ext = await startHttpServer((req, res) => {
      if (req.headers.authorization !== `Bearer ${token}`) {
        res.writeHead(401)
        res.end('unauthorized')
        return
      }
      res.writeHead(405, { allow: 'POST' })
      res.end()
    })

    const res = await ensureManagedHorosa({
      dataDir,
      port: ext.port,
      ephemeral: true,
    })

    expect(res.ok).toBe(true)
    expect(res.started).toBe(false)
    expect(res.reused).toBe(true)
    expect(res.managed).toBe(false)
    expect(res.verdict).toBe('horosa-ready')
    expect(JSON.stringify(res)).not.toContain(token)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)

    const releaseRes = await res.release()
    expect(releaseRes.stopped).toBe(false)

    const stillUp = await getHorosaLeaseStatus({ dataDir, port: ext.port })
    expect(stillUp.endpoint.verdict).toBe('horosa-ready')
  })

  it('陈旧死 PID 租约被 stopManagedHorosa 清理，且绝不误杀同端口上的外部 horosa-ready 实例', async () => {
    const dataDir = makeDataDir('xs-lease-stale-')
    const ext = await startHttpServer((req, res) => {
      res.writeHead(405, { allow: 'POST' })
      res.end()
    })
    const leasePath = resolveHorosaLeasePath(dataDir)
    mkdirSync(join(dataDir, 'runtime'), { recursive: true })
    writeFileSync(leasePath, JSON.stringify({
      schema: HOROSA_LEASE_SCHEMA,
      owner: 'xuanshu-cli',
      leaseId: 'dead-lease-01',
      pid: 9999999,
      horosaPid: 9999998,
      port: ext.port,
      managedByKeeper: true,
      startedAt: new Date().toISOString(),
      lastUsedAt: new Date().toISOString(),
      idleTtlMs: 600_000,
      ephemeral: false,
    }))

    const stopped = await stopManagedHorosa({ dataDir, port: ext.port })
    expect(stopped.ok).toBe(true)
    expect(stopped.stopped).toBe(false)
    expect(stopped.reason).toBe('STALE_LEASE_CLEARED')
    expect(stopped.leaseCleared).toBe(true)
    expect(existsSync(leasePath)).toBe(false)

    const stillUp = await getHorosaLeaseStatus({ dataDir, port: ext.port })
    expect(stillUp.endpoint.verdict).toBe('horosa-ready')
  })

  it('stopManagedHorosa 拒绝停止端口不匹配或非 CLI 所有的租约文件', async () => {
    const dataDir = makeDataDir('xs-lease-protect-')
    const freePort = await getFreePort()
    const leasePath = resolveHorosaLeasePath(dataDir)
    mkdirSync(join(dataDir, 'runtime'), { recursive: true })
    writeFileSync(leasePath, JSON.stringify({
      schema: HOROSA_LEASE_SCHEMA,
      owner: 'xuanshu-desktop',
      pid: process.pid,
      port: freePort,
      managedByKeeper: true,
    }))

    const foreignOwner = await stopManagedHorosa({ dataDir, port: freePort })
    expect(foreignOwner.stopped).toBe(false)
    expect(foreignOwner.reason).toBe('NOT_CLI_MANAGED')
    expect(existsSync(leasePath)).toBe(true)

    writeFileSync(leasePath, JSON.stringify({
      schema: HOROSA_LEASE_SCHEMA,
      owner: 'xuanshu-cli',
      pid: process.pid,
      port: freePort + 1,
      managedByKeeper: true,
    }))
    const mismatch = await stopManagedHorosa({ dataDir, port: freePort })
    expect(mismatch.stopped).toBe(false)
    expect(mismatch.reason).toBe('PORT_MISMATCH')
    expect(existsSync(leasePath)).toBe(true)
  })
})

describe('horosa-lease · Slice 3 托管拉起、复用、空闲 TTL 自动回收与 ephemeral', () => {
  it('free 端口拉起独立 keeper 并在连续调用间复用，无 token 泄漏，超过 idleTtlMs 自动退出清理', async () => {
    const dataDir = trackManaged(makeDataDir('xs-lease-ttl-'))
    const port = await getFreePort()
    const leasePath = resolveHorosaLeasePath(dataDir)

    const first = await ensureManagedHorosa({
      dataDir,
      port,
      idleTtlMs: 450,
      ephemeral: false,
      launcher: STUB_LAUNCHER,
      startupTimeoutMs: 10_000,
    })

    expect(first.ok).toBe(true)
    expect(first.started).toBe(true)
    expect(first.reused).toBe(false)
    expect(first.managed).toBe(true)
    expect(first.verdict).toBe('horosa-ready')
    expect(first.pid).toBeGreaterThan(0)
    expect(first.horosaPid).toBeGreaterThan(0)
    expect(existsSync(leasePath)).toBe(true)

    const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
    expect(existsSync(tokenPath)).toBe(true)
    const token = readFileSync(tokenPath, 'utf8').trim()
    expect(token.length).toBeGreaterThan(10)

    const leaseRaw = readFileSync(leasePath, 'utf8')
    const lease = JSON.parse(leaseRaw)
    expect(lease.schema).toBe(HOROSA_LEASE_SCHEMA)
    expect(lease.owner).toBe('xuanshu-cli')
    expect(lease.managedByKeeper).toBe(true)
    expect(lease.pid).toBe(first.pid)
    expect(lease.horosaPid).toBe(first.horosaPid)
    expect(lease.port).toBe(port)
    expect(lease.idleTtlMs).toBe(450)
    expect(lease.ephemeral).toBe(false)
    expect(leaseRaw).not.toContain(token)
    expect(JSON.stringify(first)).not.toContain(token)
    if (first.keeperLogFile && existsSync(first.keeperLogFile)) {
      expect(readFileSync(first.keeperLogFile, 'utf8')).not.toContain(token)
    }
    if (first.logFile && existsSync(first.logFile)) {
      expect(readFileSync(first.logFile, 'utf8')).not.toContain(token)
    }

    await new Promise((resolve) => setTimeout(resolve, 120))
    const second = await ensureManagedHorosa({
      dataDir,
      port,
      idleTtlMs: 450,
      ephemeral: false,
      launcher: STUB_LAUNCHER,
    })
    expect(second.ok).toBe(true)
    expect(second.started).toBe(false)
    expect(second.reused).toBe(true)
    expect(second.managed).toBe(true)
    expect(second.pid).toBe(first.pid)
    expect(second.horosaPid).toBe(first.horosaPid)
    expect(Date.parse(second.lastUsedAt)).toBeGreaterThanOrEqual(Date.parse(first.lastUsedAt))

    const exited = await waitFor(
      async () => !existsSync(leasePath) && !isPidAlive(first.pid) && !isPidAlive(first.horosaPid),
      { timeoutMs: 5000, intervalMs: 60 },
    )
    expect(exited).toBe(true)

    const after = await getHorosaLeaseStatus({ dataDir, port })
    expect(after.endpoint.verdict).toBe('free')
    expect(after.lease).toBeNull()
  })

  it('stopManagedHorosa 可提前优雅停止 CLI 托管实例并清理租约', async () => {
    const dataDir = trackManaged(makeDataDir('xs-lease-stop-own-'))
    const port = await getFreePort()
    const started = await ensureManagedHorosa({
      dataDir,
      port,
      idleTtlMs: 60_000,
      launcher: STUB_LAUNCHER,
      startupTimeoutMs: 10_000,
    })
    expect(started.ok).toBe(true)
    expect(started.started).toBe(true)

    const stopped = await stopManagedHorosa({ dataDir, port })
    expect(stopped.ok).toBe(true)
    expect(stopped.stopped).toBe(true)
    expect(stopped.leaseCleared).toBe(true)
    expect(stopped.previousPid).toBe(started.pid)
    expect(stopped.previousHorosaPid).toBe(started.horosaPid)
    expect(existsSync(resolveHorosaLeasePath(dataDir))).toBe(false)
    expect(isPidAlive(started.pid)).toBe(false)
    expect(isPidAlive(started.horosaPid)).toBe(false)
  })

  it('ephemeral=true 在本次拉起时 release() 立即停止；复用既有托管实例时 release() 不停止', async () => {
    const dataDir1 = trackManaged(makeDataDir('xs-lease-eph-own-'))
    const port1 = await getFreePort()
    const eph = await ensureManagedHorosa({
      dataDir: dataDir1,
      port: port1,
      idleTtlMs: 60_000,
      ephemeral: true,
      launcher: STUB_LAUNCHER,
      startupTimeoutMs: 10_000,
    })
    expect(eph.ok).toBe(true)
    expect(eph.started).toBe(true)

    const rel1 = await eph.release()
    expect(rel1.stopped).toBe(true)
    expect(existsSync(resolveHorosaLeasePath(dataDir1))).toBe(false)
    expect(isPidAlive(eph.pid)).toBe(false)
    expect(isPidAlive(eph.horosaPid)).toBe(false)

    // 幂等再调用一次 release()
    const rel1Again = await eph.release()
    expect(rel1Again.stopped).toBe(false)

    const dataDir2 = trackManaged(makeDataDir('xs-lease-eph-reuse-'))
    const port2 = await getFreePort()
    const base = await ensureManagedHorosa({
      dataDir: dataDir2,
      port: port2,
      idleTtlMs: 60_000,
      ephemeral: false,
      launcher: STUB_LAUNCHER,
      startupTimeoutMs: 10_000,
    })
    expect(base.ok).toBe(true)
    expect(base.started).toBe(true)

    const reusedEph = await ensureManagedHorosa({
      dataDir: dataDir2,
      port: port2,
      idleTtlMs: 60_000,
      ephemeral: true,
      launcher: STUB_LAUNCHER,
    })
    expect(reusedEph.ok).toBe(true)
    expect(reusedEph.started).toBe(false)
    expect(reusedEph.reused).toBe(true)

    const rel2 = await reusedEph.release()
    expect(rel2.stopped).toBe(false)
    expect(isPidAlive(base.pid)).toBe(true)
    expect((await getHorosaLeaseStatus({ dataDir: dataDir2, port: port2 })).endpoint.verdict).toBe('horosa-ready')
  })

  it('单源导出 HOROSA_LEASE_OWNER、剥离无关密钥环境变量，并拒绝误杀不匹配 leaseId 的存活 PID', async () => {
    expect(HOROSA_LEASE_OWNER).toBe('xuanshu-cli')

    const keeperSrc = readFileSync(join(HERE, '..', 'src', 'horosa-keeper.mjs'), 'utf8')
    expect(keeperSrc).toContain("from './horosa-lease.mjs'")
    expect(keeperSrc).not.toMatch(/const LEASE_SCHEMA\s*=/)
    expect(keeperSrc).not.toMatch(/const LEASE_OWNER\s*=/)

    const cleaned = sanitizeHorosaChildEnv(
      {
        PATH: '/usr/bin',
        HOME: '/tmp/home',
        USERPROFILE: 'C:\\Users\\demo',
        OPENAI_API_KEY: 'sk-openai',
        DEEPSEEK_API_KEY: 'sk-deepseek',
        ANTHROPIC_API_KEY: 'sk-anthropic',
        AZURE_OPENAI_API_KEY: 'sk-azure',
        GEMINI_API_KEY: 'sk-gemini',
        GOOGLE_API_KEY: 'sk-google',
        OPENROUTER_API_KEY: 'sk-or',
        DASHSCOPE_API_KEY: 'sk-dash',
        OPENCODE_API_KEY: 'sk-opencode',
        CUSTOM_VENDOR_SECRET: 'sec-123',
        GITHUB_TOKEN: 'ghp-123',
        XUANSHU_HOROSA_TOKEN: 'keep-this-horosa-token',
        HOROSA_CUSTOM_FLAG: '1',
        XUANSHU_KEEPER_LEASE_ID: 'strip-keeper',
        XUANSHU_HOROSA_LAUNCHER: '[]',
        STUB_HOROSA_LOG_FILE: 'stub.log',
      },
      {
        horosaDataDir: '/tmp/h',
        host: '127.0.0.1',
        port: 18765,
        token: 'tok-abc',
        runtimeRoot: '/tmp/rt',
      },
    )
    expect(cleaned.PATH).toBe('/usr/bin')
    expect(cleaned.HOME).toBe('/tmp/home')
    expect(cleaned.USERPROFILE).toBe('C:\\Users\\demo')
    expect(cleaned.XUANSHU_HOROSA_TOKEN).toBe('keep-this-horosa-token')
    expect(cleaned.HOROSA_CUSTOM_FLAG).toBe('1')
    expect(cleaned.HOROSA_MCP_TOKEN).toBe('tok-abc')
    expect(cleaned.HOROSA_RUNTIME_ROOT).toBe('/tmp/rt')
    expect(cleaned.STUB_HOROSA_LOG_FILE).toBe('stub.log')
    for (const leaked of [
      'OPENAI_API_KEY',
      'DEEPSEEK_API_KEY',
      'ANTHROPIC_API_KEY',
      'AZURE_OPENAI_API_KEY',
      'GEMINI_API_KEY',
      'GOOGLE_API_KEY',
      'OPENROUTER_API_KEY',
      'DASHSCOPE_API_KEY',
      'OPENCODE_API_KEY',
      'CUSTOM_VENDOR_SECRET',
      'GITHUB_TOKEN',
      'XUANSHU_KEEPER_LEASE_ID',
      'XUANSHU_HOROSA_LAUNCHER',
    ]) {
      expect(cleaned[leaked]).toBeUndefined()
    }

    // PID 复用安全：伪造指向一个存活但无关 node 子进程的租约，stopManagedHorosa 不得杀掉它
    const { spawn } = await import('node:child_process')
    const decoy = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: 'ignore' })
    const dataDir = makeDataDir('xs-lease-pid-reuse-')
    const port = await getFreePort()
    try {
      mkdirSync(join(dataDir, 'runtime'), { recursive: true })
      writeFileSync(resolveHorosaLeasePath(dataDir), JSON.stringify({
        schema: HOROSA_LEASE_SCHEMA,
        owner: HOROSA_LEASE_OWNER,
        leaseId: 'unrelated-lease-9999',
        pid: decoy.pid,
        horosaPid: null,
        port,
        managedByKeeper: true,
        startedAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
        idleTtlMs: 600_000,
      }))
      const stopped = await stopManagedHorosa({ dataDir, port, waitTimeoutMs: 400 })
      expect(stopped.ok).toBe(true)
      expect(isPidAlive(decoy.pid)).toBe(true)
    } finally {
      try { decoy.kill('SIGKILL') } catch { /* ignore */ }
    }
  })
})
