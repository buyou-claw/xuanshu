/**
 * 玄学底座（horosa-skill）CLI 租约状态、按需唤醒与空闲自动回收。
 *
 * 纪律（ADR-0008 / ADR-0019）：
 *   - 复用优先：回环端口已有 horosa-ready 实例时直接复用，绝不抢杀外部/桌面端进程；
 *   - 零文件副作用：只读状态查询绝不创建 runtime/、租约文件或 token；
 *   - 只停自己起的：仅依据 <dataDir>/runtime/horosa-lease.json 中 owner==='xuanshu-cli' 的受管记录停止；
 *   - 永不泄漏 token：horosa-mcp.token 仅落在凭据隔离区（0o600），绝不写入租约、日志或返回信封。
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { writeFileAtomic } from './atomic.mjs'
import { DEFAULT_HOST, HOROSA_PORT } from './constants.mjs'
import {
  HOROSA_MCP_PATH,
  checkHorosaEndpoint,
  discoverLocalHorosaInstall,
  isLoopbackHost,
} from './horosa.mjs'

export const HOROSA_LEASE_SCHEMA = 'xuanshu/horosa-lease@1'
export const HOROSA_LEASE_OWNER = 'xuanshu-cli'
export const DEFAULT_HOROSA_IDLE_TTL_MS = 10 * 60 * 1000
export const HOROSA_LAUNCHER_ENV = 'XUANSHU_HOROSA_LAUNCHER'

const KEEPER_SCRIPT = fileURLToPath(new URL('./horosa-keeper.mjs', import.meta.url))
const EXPLICIT_STRIPPED_ENV_KEYS = new Set([
  'OPENAI_API_KEY',
  'DEEPSEEK_API_KEY',
  'ANTHROPIC_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'DASHSCOPE_API_KEY',
  'OPENCODE_API_KEY',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'XUANSHU_HOROSA_LAUNCHER',
])
const SECRET_ENV_SUFFIX_RE = /(?:_SECRET|_TOKEN|_API_KEY)$/i

export function sanitizeHorosaChildEnv(
  sourceEnv = process.env,
  { horosaDataDir, host, port, token, runtimeRoot } = {},
) {
  const childEnv = {}
  for (const [key, value] of Object.entries(sourceEnv || {})) {
    if (value === undefined) continue
    if (key.startsWith('XUANSHU_KEEPER_')) continue
    if (EXPLICIT_STRIPPED_ENV_KEYS.has(key.toUpperCase())) continue
    const isAllowedHorosaSecret = key.toUpperCase() === 'XUANSHU_HOROSA_TOKEN' || key.toUpperCase().startsWith('HOROSA_')
    if (!isAllowedHorosaSecret && SECRET_ENV_SUFFIX_RE.test(key)) continue
    childEnv[key] = value
  }
  if (runtimeRoot) childEnv.HOROSA_RUNTIME_ROOT = runtimeRoot
  if (horosaDataDir) childEnv.HOROSA_SKILL_DATA_DIR = horosaDataDir
  if (host) childEnv.HOROSA_SKILL_HOST = host
  if (port !== undefined && port !== null) childEnv.HOROSA_SKILL_PORT = String(port)
  if (token) childEnv.HOROSA_MCP_TOKEN = token
  return childEnv
}

function readJsonState(filePath) {
  if (!existsSync(filePath)) return { state: 'missing', value: null }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') return { state: 'invalid', value: null }
    return { state: 'ok', value: parsed }
  } catch {
    return { state: 'invalid', value: null }
  }
}

export function writeLeaseIfMine(leasePath, leaseId, payload) {
  const current = readJsonState(leasePath)
  if (current.state === 'ok' && current.value.leaseId && current.value.leaseId !== leaseId) {
    return false
  }
  writeFileAtomic(leasePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  return true
}

export function removeLeaseIfMine(leasePath, leaseId) {
  const current = readJsonState(leasePath)
  if (current.state === 'missing') return
  if (current.state === 'ok' && current.value.leaseId && current.value.leaseId !== leaseId) return
  removeFileSafe(leasePath)
}

export function resolveHorosaLeasePath(dataDir) {
  return join(dataDir, 'runtime', 'horosa-lease.json')
}

function tokenFilePath(dataDir) {
  return join(dataDir, 'credentials', 'horosa-mcp.token')
}

function readLeaseRecord(dataDir) {
  const leasePath = resolveHorosaLeasePath(dataDir)
  if (!existsSync(leasePath)) {
    return { exists: false, valid: false, lease: null, leasePath }
  }
  try {
    const parsed = JSON.parse(readFileSync(leasePath, 'utf8'))
    if (!parsed || typeof parsed !== 'object') {
      return { exists: true, valid: false, lease: null, leasePath }
    }
    return { exists: true, valid: true, lease: parsed, leasePath }
  } catch {
    return { exists: true, valid: false, lease: null, leasePath }
  }
}

function isProcessAlive(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return false
  try {
    process.kill(n, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function isCliManagedLease(lease) {
  return Boolean(
    lease &&
    lease.owner === HOROSA_LEASE_OWNER &&
    lease.managedByKeeper === true &&
    Number.isInteger(Number(lease.pid)) &&
    Number(lease.pid) > 0,
  )
}

export async function getHorosaLeaseStatus({
  dataDir,
  host = DEFAULT_HOST,
  port = HOROSA_PORT,
} = {}) {
  const targetPort = Number(port ?? HOROSA_PORT)
  const record = readLeaseRecord(dataDir)
  const endpoint = await checkHorosaEndpoint({ host, port: targetPort, path: HOROSA_MCP_PATH, dataDir })
  const lease = record.lease
  const cliManaged = isCliManagedLease(lease)
  const portMatches = lease ? Number(lease.port) === targetPort : false
  const alive = cliManaged ? isProcessAlive(lease.pid) : false
  const stale = record.exists && (!record.valid || (cliManaged && !alive))
  const lastUsedMs = lease?.lastUsedAt ? Date.parse(lease.lastUsedAt) : NaN
  const idleTtlMs = Number(lease?.idleTtlMs)
  const idleRemainingMs = alive && Number.isFinite(lastUsedMs) && Number.isFinite(idleTtlMs)
    ? Math.max(0, idleTtlMs - (Date.now() - lastUsedMs))
    : null

  return {
    url: endpoint.url,
    port: targetPort,
    endpoint,
    installed: endpoint.installed,
    leasePath: record.leasePath,
    lease: record.valid ? lease : null,
    managed: Boolean(cliManaged && alive && portMatches),
    alive,
    stale,
    idleRemainingMs,
    tokenFilePresent: existsSync(tokenFilePath(dataDir)),
  }
}

function removeFileSafe(filePath) {
  try {
    rmSync(filePath, { force: true })
    return true
  } catch {
    return false
  }
}

function readTokenSafe(dataDir) {
  const file = tokenFilePath(dataDir)
  if (!file || !existsSync(file)) return null
  try {
    const tok = readFileSync(file, 'utf8').trim()
    return tok || null
  } catch {
    return null
  }
}

function scrubToken(text, token) {
  const s = String(text ?? '')
  if (!token || !s) return s
  return s.split(token).join('[REDACTED]')
}

function runtimeDirPath(dataDir) {
  return join(dataDir, 'runtime')
}

function keeperLogFilePath(dataDir) {
  return join(runtimeDirPath(dataDir), 'horosa-keeper.log')
}

function stopFlagFilePath(dataDir, leaseId) {
  const safeId = String(leaseId || 'default').replace(/[^a-zA-Z0-9_-]/g, '')
  return join(runtimeDirPath(dataDir), `horosa-stop-${safeId}.flag`)
}

function startLockFilePath(dataDir) {
  return join(runtimeDirPath(dataDir), 'horosa-start.lock')
}

function ensureLoopbackTokenFile(dataDir) {
  const existing = readTokenSafe(dataDir)
  if (existing) return existing
  const token = randomBytes(24).toString('base64url')
  writeFileAtomic(tokenFilePath(dataDir), `${token}\n`, { mode: 0o600 })
  return token
}

function touchManagedLease(dataDir, lease) {
  const leasePath = resolveHorosaLeasePath(dataDir)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = readJsonState(leasePath)
    if (
      current.state !== 'ok' ||
      current.value.owner !== HOROSA_LEASE_OWNER ||
      current.value.leaseId !== lease.leaseId
    ) {
      return null
    }
    const updated = {
      ...current.value,
      lastUsedAt: new Date().toISOString(),
    }
    try {
      if (!writeLeaseIfMine(leasePath, lease.leaseId, updated)) return null
      return updated
    } catch (error) {
      if (attempt === 2 || (error?.code !== 'EPERM' && error?.code !== 'EBUSY')) throw error
    }
  }
  return null
}

function readProcessCmdline(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return null
  try {
    if (process.platform === 'win32') {
      const res = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ProcessId = ${n}").CommandLine`,
        ],
        { windowsHide: true, encoding: 'utf8', timeout: 4000 },
      )
      if (res.status !== 0) return null
      const out = String(res.stdout || '').trim()
      return out || null
    }
    const procPath = `/proc/${n}/cmdline`
    if (existsSync(procPath)) {
      const raw = readFileSync(procPath, 'utf8').replace(/\0+/g, ' ').trim()
      if (raw) return raw
    }
    const res = spawnSync('ps', ['-p', String(n), '-o', 'args='], { encoding: 'utf8', timeout: 3000 })
    if (res.status !== 0) return null
    const out = String(res.stdout || '').trim()
    return out || null
  } catch {
    return null
  }
}

export function isVerifiedKeeperCmdline(cmdline, leaseId) {
  if (typeof cmdline !== 'string' || !cmdline.trim()) return false
  if (!cmdline.includes('horosa-keeper')) return false
  if (leaseId && !cmdline.includes(String(leaseId))) return false
  return true
}

export function isVerifiedHorosaChildCmdline(cmdline, port) {
  if (typeof cmdline !== 'string' || !cmdline.trim()) return false
  const lower = cmdline.toLowerCase()
  return lower.includes('horosa') || (port !== undefined && cmdline.includes(String(port)))
}

function matchesKeeperProcess(pid, leaseId) {
  const cmdline = readProcessCmdline(pid)
  return isVerifiedKeeperCmdline(cmdline, leaseId)
}

function matchesHorosaChildProcess(pid, port) {
  const cmdline = readProcessCmdline(pid)
  return isVerifiedHorosaChildCmdline(cmdline, port)
}

function killProcessTree(pid) {
  const n = Number(pid)
  if (!Number.isInteger(n) || n <= 0) return
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(n), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    } else {
      try {
        process.kill(-n, 'SIGTERM')
      } catch {
        process.kill(n, 'SIGTERM')
      }
    }
  } catch { /* ignore */ }
}

function parseLauncherCommand(launcher, env) {
  if (launcher !== undefined && launcher !== null) {
    if (!Array.isArray(launcher) || launcher.length === 0 || launcher.some((x) => typeof x !== 'string' || !x.trim())) {
      return { ok: false, error: 'launcher 必须是非空字符串数组。' }
    }
    return { ok: true, command: launcher }
  }
  const raw = env?.[HOROSA_LAUNCHER_ENV]
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = JSON.parse(raw)
      if (!Array.isArray(parsed) || parsed.length === 0 || parsed.some((x) => typeof x !== 'string' || !x.trim())) {
        return { ok: false, error: `${HOROSA_LAUNCHER_ENV} 必须是非空 JSON 字符串数组。` }
      }
      return { ok: true, command: parsed }
    } catch {
      return { ok: false, error: `${HOROSA_LAUNCHER_ENV} 不是合法的 JSON 字符串数组。` }
    }
  }
  return { ok: true, command: null }
}

async function acquireStartLock(dataDir, timeoutMs = 15_000) {
  const dir = runtimeDirPath(dataDir)
  mkdirSync(dir, { recursive: true })
  const lockPath = startLockFilePath(dataDir)
  const reclaimLockPath = `${lockPath}.reclaim`
  const lockNonce = randomBytes(8).toString('hex')
  const payload = JSON.stringify({ pid: process.pid, nonce: lockNonce, at: Date.now() })
  const deadline = Date.now() + timeoutMs

  const release = () => {
    try {
      const current = readJsonState(lockPath)
      if (current.state === 'ok' && current.value.nonce === lockNonce) {
        removeFileSafe(lockPath)
      }
    } catch { /* ignore */ }
  }

  const tryReclaimStaleLock = () => {
    let reclaimFd = null
    try {
      reclaimFd = openSync(reclaimLockPath, 'wx', 0o600)
    } catch (err) {
      if (err?.code === 'EEXIST') {
        try {
          if (Date.now() - statSync(reclaimLockPath).mtimeMs > 5000) {
            removeFileSafe(reclaimLockPath)
          }
        } catch { /* ignore */ }
      }
      return false
    }
    try {
      const current = readJsonState(lockPath)
      const ageMs = (() => {
        try { return Date.now() - statSync(lockPath).mtimeMs } catch { return 0 }
      })()
      if (current.state === 'ok' && current.value.pid && !isProcessAlive(current.value.pid)) {
        const confirm = readJsonState(lockPath)
        if (confirm.state === 'ok' && confirm.value.nonce === current.value.nonce) {
          removeFileSafe(lockPath)
          return true
        }
      } else if (current.state === 'invalid' && ageMs > 2000) {
        removeFileSafe(lockPath)
        return true
      }
      return false
    } finally {
      try { closeSync(reclaimFd) } catch { /* ignore */ }
      removeFileSafe(reclaimLockPath)
    }
  }

  while (Date.now() < deadline) {
    const tmpPath = `${lockPath}.${process.pid}.${lockNonce}.tmp`
    try {
      writeFileSync(tmpPath, payload, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
      try {
        linkSync(tmpPath, lockPath)
        removeFileSafe(tmpPath)
        return release
      } catch (linkErr) {
        removeFileSafe(tmpPath)
        if (linkErr?.code === 'EEXIST') throw linkErr
        const fd = openSync(lockPath, 'wx', 0o600)
        try {
          writeFileSync(fd, payload, 'utf8')
        } finally {
          closeSync(fd)
        }
        return release
      }
    } catch (error) {
      removeFileSafe(tmpPath)
      if (error?.code !== 'EEXIST') throw error
      try {
        if (tryReclaimStaleLock()) continue
      } catch {
        // 并发释放或刚创建，稍后重试
      }
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
  }
  return null
}

function buildOwnedRelease({ dataDir, host = DEFAULT_HOST, port, url, leaseId }) {
  let released = false
  return async () => {
    if (released) {
      return { ok: true, stopped: false, reason: 'ALREADY_RELEASED', port, url, verdict: 'free' }
    }
    released = true
    return stopManagedHorosa({ dataDir, host, port, expectedLeaseId: leaseId })
  }
}

function buildNoopRelease(port, url, verdict) {
  let released = false
  return async () => {
    if (released) {
      return { ok: true, stopped: false, reason: 'ALREADY_RELEASED', port, url, verdict }
    }
    released = true
    return { ok: true, stopped: false, reason: 'NOT_OWNED_BY_CALL', port, url, verdict }
  }
}

function failureResult({ errorCode, exitCode = 1, verdict, url, port, detail, recoveryHint, token = null }) {
  return {
    ok: false,
    started: false,
    reused: false,
    managed: false,
    verdict,
    url,
    port,
    errorCode,
    exitCode,
    detail: scrubToken(detail, token),
    recoveryHint,
    release: buildNoopRelease(port, url, verdict),
  }
}

export async function ensureManagedHorosa({
  dataDir,
  host = DEFAULT_HOST,
  port = HOROSA_PORT,
  idleTtlMs = DEFAULT_HOROSA_IDLE_TTL_MS,
  ephemeral = false,
  runtimeRoot,
  cacheDir,
  startupTimeoutMs = 120_000,
  launcher,
  env = process.env,
} = {}) {
  const targetPort = Number(port ?? HOROSA_PORT)
  const ttlMs = Number(idleTtlMs ?? DEFAULT_HOROSA_IDLE_TTL_MS)
  const url = `http://${host}:${targetPort}${HOROSA_MCP_PATH}`
  const existingToken = readTokenSafe(dataDir)

  if (!isLoopbackHost(host)) {
    return failureResult({
      errorCode: 'NON_LOOPBACK_HOST',
      exitCode: 2,
      verdict: 'probe-failed',
      url,
      port: targetPort,
      detail: `拒绝非回环地址（${host}），玄学底座仅允许本机回环访问。`,
      recoveryHint: '请仅使用本机回环地址（127.0.0.1 / localhost / ::1）。',
      token: existingToken,
    })
  }

  const probeFirst = await checkHorosaEndpoint({ host, port: targetPort, path: HOROSA_MCP_PATH, dataDir })
  if (probeFirst.verdict === 'horosa-ready') {
    const record = readLeaseRecord(dataDir)
    const ownLease = record.valid && isCliManagedLease(record.lease) && Number(record.lease.port) === targetPort && isProcessAlive(record.lease.pid)
      ? touchManagedLease(dataDir, record.lease)
      : null
    return {
      ok: true,
      started: false,
      reused: true,
      managed: Boolean(ownLease),
      verdict: 'horosa-ready',
      url: probeFirst.url,
      port: targetPort,
      pid: ownLease?.pid ?? null,
      horosaPid: ownLease?.horosaPid ?? null,
      leaseId: ownLease?.leaseId ?? null,
      version: ownLease?.version ?? probeFirst.installed?.version ?? null,
      startedAt: ownLease?.startedAt ?? null,
      lastUsedAt: ownLease?.lastUsedAt ?? null,
      idleTtlMs: ownLease?.idleTtlMs ?? ttlMs,
      logFile: ownLease?.logFile ?? null,
      keeperLogFile: ownLease?.keeperLogFile ?? null,
      detail: ownLease
        ? '已复用由 CLI 托管的玄学底座实例并刷新空闲计时。'
        : '已复用现有回环 horosa-ready 底座实例（非 CLI 启动，不会抢杀或停止）。',
      release: buildNoopRelease(targetPort, probeFirst.url, 'horosa-ready'),
    }
  }

  if (probeFirst.verdict === 'occupied-foreign') {
    return failureResult({
      errorCode: 'HOROSA_PORT_OCCUPIED',
      exitCode: 1,
      verdict: 'occupied-foreign',
      url: probeFirst.url,
      port: targetPort,
      detail: probeFirst.detail,
      recoveryHint: '请释放该端口上的其他服务，或通过 --port 指定空闲回环端口后重试。',
      token: existingToken,
    })
  }

  if (probeFirst.verdict === 'probe-failed') {
    return failureResult({
      errorCode: 'HOROSA_PROBE_FAILED',
      exitCode: 1,
      verdict: 'probe-failed',
      url: probeFirst.url,
      port: targetPort,
      detail: probeFirst.detail,
      recoveryHint: '端口已监听但未返回可判定的 MCP 响应；请稍后重试 `xuanshu horosa status` 或更换 --port，切勿盲目结束未知进程。',
      token: existingToken,
    })
  }

  const parsedLauncher = parseLauncherCommand(launcher, env)
  if (!parsedLauncher.ok) {
    return failureResult({
      errorCode: 'INVALID_ARGS',
      exitCode: 2,
      verdict: 'free',
      url: probeFirst.url,
      port: targetPort,
      detail: parsedLauncher.error,
      recoveryHint: `请检查 ${HOROSA_LAUNCHER_ENV} 配置或改用本机已安装的 horosa-skill 运行时。`,
      token: existingToken,
    })
  }

  let command = null
  let versionHint = null
  let effectiveRuntimeRoot = runtimeRoot
  if (parsedLauncher.command) {
    command = [...parsedLauncher.command, '--host', host, '--port', String(targetPort)]
  } else {
    const local = discoverLocalHorosaInstall({ runtimeRoot, cacheDir })
    if (!local.ok) {
      return failureResult({
        errorCode: 'HOROSA_RUNTIME_MISSING',
        exitCode: 1,
        verdict: 'free',
        url: probeFirst.url,
        port: targetPort,
        detail: local.detail,
        recoveryHint: '请先安装同版 horosa-skill 运行时与 wheel（pnpm setup:v2），或检查 HOROSA_RUNTIME_ROOT / XUANSHU_CACHE_DIR / XUANSHU_UVX_BIN 配置。',
        token: existingToken,
      })
    }
    command = [local.uvxBin, '--from', local.wheel, 'horosa-skill', 'serve', '--host', host, '--port', String(targetPort)]
    versionHint = local.version
    effectiveRuntimeRoot = local.runtimeRoot
  }

  const releaseLock = await acquireStartLock(dataDir, Math.min(20_000, Math.max(5_000, startupTimeoutMs)))
  if (!releaseLock) {
    return failureResult({
      errorCode: 'HOROSA_START_FAILED',
      exitCode: 1,
      verdict: 'probe-failed',
      url: probeFirst.url,
      port: targetPort,
      detail: '等待底座启动锁超时。',
      recoveryHint: '请稍后重试 `xuanshu horosa status` 或检查是否存在卡住的托管进程。',
      token: existingToken,
    })
  }

  try {
    const probeLocked = await checkHorosaEndpoint({ host, port: targetPort, path: HOROSA_MCP_PATH, dataDir })
    if (probeLocked.verdict === 'horosa-ready') {
      const record = readLeaseRecord(dataDir)
      const ownLease = record.valid && isCliManagedLease(record.lease) && Number(record.lease.port) === targetPort && isProcessAlive(record.lease.pid)
        ? touchManagedLease(dataDir, record.lease)
        : null
      return {
        ok: true,
        started: false,
        reused: true,
        managed: Boolean(ownLease),
        verdict: 'horosa-ready',
        url: probeLocked.url,
        port: targetPort,
        pid: ownLease?.pid ?? null,
        horosaPid: ownLease?.horosaPid ?? null,
        leaseId: ownLease?.leaseId ?? null,
        version: ownLease?.version ?? probeLocked.installed?.version ?? null,
        startedAt: ownLease?.startedAt ?? null,
        lastUsedAt: ownLease?.lastUsedAt ?? null,
        idleTtlMs: ownLease?.idleTtlMs ?? ttlMs,
        logFile: ownLease?.logFile ?? null,
        keeperLogFile: ownLease?.keeperLogFile ?? null,
        detail: ownLease
          ? '已复用由 CLI 托管的玄学底座实例并刷新空闲计时。'
          : '已复用现有回环 horosa-ready 底座实例（非 CLI 启动，不会抢杀或停止）。',
        release: buildNoopRelease(targetPort, probeLocked.url, 'horosa-ready'),
      }
    }
    if (probeLocked.verdict !== 'free') {
      const code = probeLocked.verdict === 'occupied-foreign' ? 'HOROSA_PORT_OCCUPIED' : 'HOROSA_PROBE_FAILED'
      return failureResult({
        errorCode: code,
        exitCode: 1,
        verdict: probeLocked.verdict,
        url: probeLocked.url,
        port: targetPort,
        detail: probeLocked.detail,
        recoveryHint: code === 'HOROSA_PORT_OCCUPIED'
          ? '请释放该端口上的其他服务，或通过 --port 指定空闲回环端口后重试。'
          : '端口已监听但未返回可判定的 MCP 响应；请稍后重试 `xuanshu horosa status` 或更换 --port。',
        token: existingToken,
      })
    }

    const token = ensureLoopbackTokenFile(dataDir)
    const leaseId = randomBytes(8).toString('hex')
    const leasePath = resolveHorosaLeasePath(dataDir)
    const stopFlag = stopFlagFilePath(dataDir, leaseId)
    const keeperLogFile = keeperLogFilePath(dataDir)
    mkdirSync(runtimeDirPath(dataDir), { recursive: true })
    removeFileSafe(stopFlag)

    // 持启动锁且端口空闲时，若磁盘遗留已损坏或对应死进程的陈旧 CLI 租约，先清理避免新 keeper 因 writeLeaseIfMine 拒写而自杀
    const staleRecord = readLeaseRecord(dataDir)
    if (staleRecord.exists) {
      if (!staleRecord.valid) {
        removeFileSafe(leasePath)
      } else if (isCliManagedLease(staleRecord.lease)) {
        const oldPid = Number(staleRecord.lease.pid)
        if (!isProcessAlive(oldPid) || !matchesKeeperProcess(oldPid, staleRecord.lease.leaseId)) {
          removeLeaseIfMine(leasePath, staleRecord.lease.leaseId)
        }
      }
    }

    let logFd
    try {
      logFd = openSync(keeperLogFile, 'a')
    } catch { /* ignore */ }

    const keeperEnv = {
      ...env,
      XUANSHU_KEEPER_DATA_DIR: dataDir,
      XUANSHU_KEEPER_HOST: host,
      XUANSHU_KEEPER_PORT: String(targetPort),
      XUANSHU_KEEPER_IDLE_TTL_MS: String(ttlMs),
      XUANSHU_KEEPER_STARTUP_TIMEOUT_MS: String(startupTimeoutMs),
      XUANSHU_KEEPER_EPHEMERAL: ephemeral ? '1' : '0',
      XUANSHU_KEEPER_LEASE_ID: leaseId,
      XUANSHU_KEEPER_LEASE_PATH: leasePath,
      XUANSHU_KEEPER_STOP_FLAG: stopFlag,
      XUANSHU_KEEPER_LOG_FILE: keeperLogFile,
      XUANSHU_KEEPER_COMMAND_JSON: JSON.stringify(command),
    }
    if (versionHint) keeperEnv.XUANSHU_KEEPER_VERSION = versionHint
    if (effectiveRuntimeRoot) keeperEnv.XUANSHU_KEEPER_RUNTIME_ROOT = effectiveRuntimeRoot

    let keeperChild
    try {
      keeperChild = spawn(process.execPath, [KEEPER_SCRIPT, '--lease-id', leaseId], {
        env: keeperEnv,
        detached: true,
        windowsHide: true,
        stdio: logFd === undefined ? ['ignore', 'ignore', 'ignore'] : ['ignore', logFd, logFd],
      })
      keeperChild.unref()
    } catch (error) {
      if (logFd !== undefined) { try { closeSync(logFd) } catch { /* ignore */ } }
      return failureResult({
        errorCode: 'HOROSA_START_FAILED',
        exitCode: 1,
        verdict: 'free',
        url,
        port: targetPort,
        detail: `拉起底座看护进程失败：${error instanceof Error ? error.message : String(error)}`,
        recoveryHint: '请确认 Node 运行时权限与 runtime 目录可写后重试。',
        token,
      })
    }
    if (logFd !== undefined) { try { closeSync(logFd) } catch { /* ignore */ } }

    const keeperPid = keeperChild.pid ?? null
    const deadline = Date.now() + Math.max(2000, startupTimeoutMs)
    while (Date.now() < deadline) {
      const record = readLeaseRecord(dataDir)
      if (record.valid && record.lease.leaseId === leaseId && record.lease.status === 'ready') {
        const lease = record.lease
        return {
          ok: true,
          started: true,
          reused: false,
          managed: true,
          verdict: 'horosa-ready',
          url: lease.url || url,
          port: targetPort,
          pid: lease.pid,
          horosaPid: lease.horosaPid ?? null,
          leaseId,
          version: lease.version ?? versionHint ?? null,
          startedAt: lease.startedAt,
          lastUsedAt: lease.lastUsedAt,
          idleTtlMs: Number(lease.idleTtlMs ?? ttlMs),
          ephemeral: Boolean(ephemeral),
          logFile: lease.logFile ?? join(dataDir, 'horosa', 'serve.log'),
          keeperLogFile: lease.keeperLogFile ?? keeperLogFile,
          detail: `已按需拉起玄学底座托管实例（${url}，空闲 ${ttlMs}ms 后自动退出）。`,
          release: ephemeral
            ? buildOwnedRelease({ dataDir, host, port: targetPort, url: lease.url || url, leaseId })
            : buildNoopRelease(targetPort, lease.url || url, 'horosa-ready'),
        }
      }
      if (keeperPid && !isProcessAlive(keeperPid)) {
        return failureResult({
          errorCode: 'HOROSA_START_FAILED',
          exitCode: 1,
          verdict: 'free',
          url,
          port: targetPort,
          detail: `底座托管进程提前退出，请查看日志 ${keeperLogFile}`,
          recoveryHint: '请检查 runtime/horosa-keeper.log 与 horosa/serve.log 排查启动失败原因后重试。',
          token,
        })
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }

    await stopManagedHorosa({ dataDir, host, port: targetPort, expectedLeaseId: leaseId })
    if (keeperPid && isProcessAlive(keeperPid) && matchesKeeperProcess(keeperPid, leaseId)) {
      killProcessTree(keeperPid)
    }
    return failureResult({
      errorCode: 'HOROSA_START_FAILED',
      exitCode: 1,
      verdict: 'probe-failed',
      url,
      port: targetPort,
      detail: `底座启动超时（${startupTimeoutMs}ms），请查看日志 ${keeperLogFile}`,
      recoveryHint: '请检查 runtime/horosa-keeper.log 与 horosa/serve.log 排查启动超时原因后重试。',
      token,
    })
  } finally {
    releaseLock()
  }
}

export async function stopManagedHorosa({
  dataDir,
  host = DEFAULT_HOST,
  port,
  expectedLeaseId,
  waitTimeoutMs = 4000,
} = {}) {
  const record = readLeaseRecord(dataDir)
  const probePort = port !== undefined ? Number(port) : Number(record.lease?.port ?? HOROSA_PORT)
  const endpoint = await checkHorosaEndpoint({ host, port: probePort, path: HOROSA_MCP_PATH, dataDir })
  if (!record.exists) {
    return {
      ok: true,
      stopped: false,
      reason: 'NO_MANAGED_LEASE',
      port: probePort,
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: null,
      previousHorosaPid: null,
      leaseCleared: false,
      detail: '未发现由 CLI 托管的底座租约，未执行停止操作。',
    }
  }
  if (!record.valid) {
    removeFileSafe(record.leasePath)
    return {
      ok: true,
      stopped: false,
      reason: 'STALE_LEASE_CLEARED',
      port: probePort,
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: null,
      previousHorosaPid: null,
      leaseCleared: true,
      detail: '租约文件已损坏，已清理过期记录。',
    }
  }
  const lease = record.lease
  if (!isCliManagedLease(lease)) {
    return {
      ok: true,
      stopped: false,
      reason: 'NOT_CLI_MANAGED',
      port: probePort,
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: null,
      previousHorosaPid: null,
      leaseCleared: false,
      detail: '当前租约不属于 CLI 托管实例，已拒绝停止。',
    }
  }
  if (expectedLeaseId && lease.leaseId !== expectedLeaseId) {
    return {
      ok: true,
      stopped: false,
      reason: 'LEASE_CHANGED',
      port: probePort,
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: Number(lease.pid),
      previousHorosaPid: lease.horosaPid ? Number(lease.horosaPid) : null,
      leaseCleared: false,
      detail: '租约已被新的实例替换，未执行停止。',
    }
  }
  if (port !== undefined && Number(lease.port) !== Number(port)) {
    return {
      ok: true,
      stopped: false,
      reason: 'PORT_MISMATCH',
      port: probePort,
      leasePort: Number(lease.port),
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: Number(lease.pid),
      previousHorosaPid: lease.horosaPid ? Number(lease.horosaPid) : null,
      leaseCleared: false,
      detail: `当前 CLI 租约监听端口为 ${lease.port}，与请求端口 ${port} 不一致，未执行停止。`,
    }
  }
  const keeperPid = Number(lease.pid)
  const horosaPid = lease.horosaPid ? Number(lease.horosaPid) : null
  const stopFlag = lease.leaseId ? stopFlagFilePath(dataDir, lease.leaseId) : null
  if (!isProcessAlive(keeperPid) || !matchesKeeperProcess(keeperPid, lease.leaseId)) {
    removeLeaseIfMine(record.leasePath, lease.leaseId)
    if (stopFlag) removeFileSafe(stopFlag)
    return {
      ok: true,
      stopped: false,
      reason: 'STALE_LEASE_CLEARED',
      port: probePort,
      url: endpoint.url,
      verdict: endpoint.verdict,
      previousPid: keeperPid,
      previousHorosaPid: horosaPid,
      leaseCleared: true,
      detail: '托管进程已退出或 PID 已被其他进程复用，已安全清理过期租约文件且未结束无关进程。',
    }
  }

  if (stopFlag) {
    mkdirSync(runtimeDirPath(dataDir), { recursive: true })
    writeFileAtomic(stopFlag, `${JSON.stringify({ leaseId: lease.leaseId, at: new Date().toISOString() })}\n`)
  }

  const deadline = Date.now() + Math.max(400, waitTimeoutMs)
  while (Date.now() < deadline) {
    if (!isProcessAlive(keeperPid) && (!horosaPid || !isProcessAlive(horosaPid))) break
    await new Promise((resolve) => setTimeout(resolve, 60))
  }

  if (isProcessAlive(keeperPid) && matchesKeeperProcess(keeperPid, lease.leaseId)) {
    killProcessTree(keeperPid)
  }
  if (horosaPid && isProcessAlive(horosaPid) && matchesHorosaChildProcess(horosaPid, lease.port)) {
    killProcessTree(horosaPid)
  }

  const afterRecord = readLeaseRecord(dataDir)
  let leaseCleared = false
  if (afterRecord.exists && (!afterRecord.valid || !lease.leaseId || afterRecord.lease?.leaseId === lease.leaseId)) {
    leaseCleared = removeFileSafe(record.leasePath)
  } else if (!afterRecord.exists) {
    leaseCleared = true
  }
  if (stopFlag) removeFileSafe(stopFlag)

  const afterEndpoint = await checkHorosaEndpoint({ host, port: probePort, path: HOROSA_MCP_PATH, dataDir })
  return {
    ok: true,
    stopped: true,
    reason: 'STOPPED',
    port: probePort,
    url: afterEndpoint.url,
    verdict: afterEndpoint.verdict,
    previousPid: keeperPid,
    previousHorosaPid: horosaPid,
    leaseCleared,
    detail: `已停止 CLI 托管的玄学底座实例（keeper=${keeperPid}${horosaPid ? `, horosa=${horosaPid}` : ''}）。`,
  }
}
