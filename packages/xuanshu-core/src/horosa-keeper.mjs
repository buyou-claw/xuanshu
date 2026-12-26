/**
 * 独立于 CLI 主进程的轻量 horosa-skill 看护进程（由 horosa-lease.mjs 以 detached 模式拉起）。
 *
 * 职责：
 *   - 从 <dataDir>/credentials/horosa-mcp.token 读取令牌（不进 argv / 租约 / 日志）；
 *   - 拉起 horosa-skill（或测试注入的 launcher）子进程，等待回环 MCP 握手就绪；
 *   - 写入 <dataDir>/runtime/horosa-lease.json（owner: 'xuanshu-cli'）；
 *   - 轮询租约 lastUsedAt 与停止旗标，空闲超过 idleTtlMs 或收到停止信号时清理子进程树与租约文件后退出。
 */
import { spawn, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import { DEFAULT_HOST, HOROSA_PORT } from './constants.mjs'
import { HOROSA_MCP_PATH, checkHorosaEndpoint } from './horosa.mjs'

const LEASE_SCHEMA = 'xuanshu/horosa-lease@1'
const LEASE_OWNER = 'xuanshu-cli'

function readEnvJsonArray(raw) {
  if (!raw || !String(raw).trim()) return null
  const parsed = JSON.parse(String(raw))
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((item) => typeof item !== 'string' || !item)) {
    throw new Error('Invalid keeper launch command array')
  }
  return parsed
}

function readToken(dataDir) {
  const file = join(dataDir, 'credentials', 'horosa-mcp.token')
  if (!existsSync(file)) return ''
  try {
    return readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

function scrub(text, token) {
  const s = String(text ?? '')
  return token && s ? s.split(token).join('[REDACTED]') : s
}

function logLine(msg, token) {
  process.stderr.write(`[horosa-keeper ${new Date().toISOString()}] ${scrub(msg, token)}\n`)
}

function removeFileSafe(filePath) {
  try {
    rmSync(filePath, { force: true })
  } catch { /* ignore */ }
}

function readJsonSafe(filePath) {
  if (!existsSync(filePath)) return { state: 'missing', value: null }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return { state: 'invalid', value: null }
    return { state: 'ok', value: parsed }
  } catch {
    return { state: 'invalid', value: null }
  }
}

function writeLeaseIfMine(leasePath, leaseId, payload) {
  const current = readJsonSafe(leasePath)
  if (current.state === 'ok' && current.value.leaseId && current.value.leaseId !== leaseId) {
    return false
  }
  writeFileAtomic(leasePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  return true
}

function removeLeaseIfMine(leasePath, leaseId) {
  const current = readJsonSafe(leasePath)
  if (current.state === 'missing') return
  if (current.state === 'ok' && current.value.leaseId && current.value.leaseId !== leaseId) return
  removeFileSafe(leasePath)
}

function killProcessTree(pid, child) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(n), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else if (child && !child.killed) {
      try {
        process.kill(-n, 'SIGTERM')
      } catch {
        child.kill('SIGTERM')
      }
    } else {
      process.kill(n, 'SIGTERM')
    }
  } catch { /* ignore */ }
}

async function mcpHandshake(url, token, timeoutMs = 3500) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    }
    if (token) headers.authorization = `Bearer ${token}`
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'xuanshu-cli-keeper', version: '1.0.0' },
        },
      }),
      signal: ctrl.signal,
    })
    const sessionId = res.headers.get('mcp-session-id')
    const raw = await res.text().catch(() => '')
    if (!res.ok || !sessionId) return { ok: false, version: null }
    let version = null
    try {
      const rpc = JSON.parse(raw)
      if (rpc?.result?.serverInfo?.version) version = String(rpc.result.serverInfo.version).trim()
    } catch { /* ignore SSE/non-json */ }
    return { ok: true, version }
  } catch {
    return { ok: false, version: null }
  } finally {
    clearTimeout(timer)
  }
}

async function main() {
  const dataDir = String(process.env.XUANSHU_KEEPER_DATA_DIR || '').trim()
  const host = String(process.env.XUANSHU_KEEPER_HOST || DEFAULT_HOST).trim()
  const port = Number(process.env.XUANSHU_KEEPER_PORT || HOROSA_PORT)
  const idleTtlMs = Math.max(50, Number(process.env.XUANSHU_KEEPER_IDLE_TTL_MS || 600_000))
  const startupTimeoutMs = Math.max(2000, Number(process.env.XUANSHU_KEEPER_STARTUP_TIMEOUT_MS || 120_000))
  const ephemeral = process.env.XUANSHU_KEEPER_EPHEMERAL === '1'
  const leaseId = String(process.env.XUANSHU_KEEPER_LEASE_ID || '').trim()
  const versionHint = String(process.env.XUANSHU_KEEPER_VERSION || '').trim() || null
  const runtimeRoot = String(process.env.XUANSHU_KEEPER_RUNTIME_ROOT || '').trim() || undefined
  const leasePath = String(process.env.XUANSHU_KEEPER_LEASE_PATH || '').trim()
  const stopFlagPath = String(process.env.XUANSHU_KEEPER_STOP_FLAG || '').trim()
  const keeperLogFile = String(process.env.XUANSHU_KEEPER_LOG_FILE || '').trim() || null
  const token = readToken(dataDir)

  if (!dataDir || !leaseId || !leasePath || !stopFlagPath) {
    logLine('missing required keeper env configuration', token)
    process.exit(1)
  }

  let command
  try {
    command = readEnvJsonArray(process.env.XUANSHU_KEEPER_COMMAND_JSON)
  } catch (err) {
    logLine(`invalid keeper command: ${err instanceof Error ? err.message : String(err)}`, token)
    process.exit(1)
  }
  if (!command) {
    logLine('missing keeper command', token)
    process.exit(1)
  }

  const horosaDataDir = join(dataDir, 'horosa')
  mkdirSync(horosaDataDir, { recursive: true })
  const logFile = join(horosaDataDir, 'serve.log')
  let serveLogFd
  try {
    serveLogFd = openSync(logFile, 'a')
  } catch { /* ignore */ }

  const childEnv = { ...process.env }
  for (const key of Object.keys(childEnv)) {
    if (key.startsWith('XUANSHU_KEEPER_')) delete childEnv[key]
  }
  delete childEnv.XUANSHU_HOROSA_LAUNCHER
  if (runtimeRoot) childEnv.HOROSA_RUNTIME_ROOT = runtimeRoot
  childEnv.HOROSA_SKILL_DATA_DIR = horosaDataDir
  childEnv.HOROSA_SKILL_HOST = host
  childEnv.HOROSA_SKILL_PORT = String(port)
  if (token) childEnv.HOROSA_MCP_TOKEN = token

  const [bin, ...args] = command
  const startedAt = new Date().toISOString()
  const url = `http://${host}:${port}${HOROSA_MCP_PATH}`
  let child
  try {
    child = spawn(bin, args, {
      env: childEnv,
      windowsHide: true,
      detached: process.platform !== 'win32',
      stdio: serveLogFd === undefined ? ['ignore', 'ignore', 'ignore'] : ['ignore', serveLogFd, serveLogFd],
    })
  } catch (err) {
    if (serveLogFd !== undefined) { try { closeSync(serveLogFd) } catch { /* ignore */ } }
    logLine(`spawn failed: ${err instanceof Error ? err.message : String(err)}`, token)
    removeLeaseIfMine(leasePath, leaseId)
    process.exit(1)
  }
  if (serveLogFd !== undefined) { try { closeSync(serveLogFd) } catch { /* ignore */ } }

  const horosaPid = child.pid ?? null
  let childExit = null
  let shuttingDown = false
  let timer = null
  let missingCount = 0
  let lastUsedMs = Date.now()

  const shutdown = (reason, exitCode = 0) => {
    if (shuttingDown) return
    shuttingDown = true
    if (timer) clearInterval(timer)
    logLine(`shutting down (${reason})`, token)
    if (horosaPid && !childExit) killProcessTree(horosaPid, child)
    removeLeaseIfMine(leasePath, leaseId)
    removeFileSafe(stopFlagPath)
    process.exit(exitCode)
  }

  child.once('exit', (code, signal) => {
    childExit = { code, signal }
    if (!shuttingDown && ready) {
      shutdown(`child exited code=${code ?? '-'} signal=${signal ?? '-'}`, 0)
    }
  })

  process.on('SIGTERM', () => shutdown('SIGTERM', 0))
  process.on('SIGINT', () => shutdown('SIGINT', 0))

  const baseLease = {
    schema: LEASE_SCHEMA,
    owner: LEASE_OWNER,
    leaseId,
    pid: process.pid,
    horosaPid,
    host,
    port,
    url,
    version: versionHint,
    status: 'starting',
    startedAt,
    lastUsedAt: startedAt,
    idleTtlMs,
    ephemeral,
    managedByKeeper: true,
    logFile,
    keeperLogFile,
  }
  writeLeaseIfMine(leasePath, leaseId, baseLease)

  let ready = false
  const deadline = Date.now() + startupTimeoutMs
  while (Date.now() < deadline) {
    if (existsSync(stopFlagPath)) {
      shutdown('stop-requested-during-startup', 0)
      return
    }
    if (childExit) {
      logLine(`child exited before ready (code=${childExit.code ?? '-'})`, token)
      shutdown('child-exited-early', 1)
      return
    }
    const probe = await checkHorosaEndpoint({ host, port, path: HOROSA_MCP_PATH, dataDir })
    if (probe.verdict === 'horosa-ready') {
      const hs = await mcpHandshake(url, token, 3500)
      if (hs.ok) {
        ready = true
        const nowIso = new Date().toISOString()
        lastUsedMs = Date.parse(nowIso)
        writeLeaseIfMine(leasePath, leaseId, {
          ...baseLease,
          version: hs.version || versionHint || probe.installed?.version || null,
          status: 'ready',
          lastUsedAt: nowIso,
        })
        logLine(`ready on ${url} (horosaPid=${horosaPid ?? '-'})`, token)
        break
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }

  if (!ready) {
    shutdown(`startup-timeout-${startupTimeoutMs}ms`, 1)
    return
  }

  const pollIntervalMs = Math.min(500, Math.max(40, Math.floor(idleTtlMs / 5)))
  timer = setInterval(() => {
    if (shuttingDown) return
    if (existsSync(stopFlagPath)) {
      shutdown('stop-flag', 0)
      return
    }
    const current = readJsonSafe(leasePath)
    if (current.state === 'missing') {
      missingCount += 1
      if (missingCount >= 2) {
        shutdown('lease-removed', 0)
      }
      return
    }
    missingCount = 0
    if (current.state === 'ok') {
      if (current.value.leaseId && current.value.leaseId !== leaseId) {
        shutdown('lease-superseded', 0)
        return
      }
      const parsedLast = current.value.lastUsedAt ? Date.parse(current.value.lastUsedAt) : NaN
      if (Number.isFinite(parsedLast) && parsedLast > lastUsedMs) {
        lastUsedMs = parsedLast
      }
    }
    if (Date.now() - lastUsedMs >= idleTtlMs) {
      shutdown(`idle-ttl-expired-${idleTtlMs}ms`, 0)
    }
  }, pollIntervalMs)
}

main().catch((err) => {
  process.stderr.write(`[horosa-keeper] fatal: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
