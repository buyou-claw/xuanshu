/**
 * T03 · 玄学底座（horosa-skill）回环四态探针、本地托管启动与 MCP 工具调用。
 *
 * 纪律（ADR-0008 / ADR-0018）：
 *   - 只连本机回环（127.0.0.1 / localhost / ::1）；
 *   - 四态词表：free / horosa-ready / occupied-foreign / probe-failed；
 *   - runtime 与 wheel 同版硬门：绝不混装版本；
 *   - 只停自己 spawn 起的进程（绝不触碰用户桌面版星阙 9999/8899 或外部进程）；
 *   - 日志落 fd，避免断开管道导致 Python logging 崩溃。
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import { HOROSA_PORT } from './constants.mjs'
import { summarizeHorosaTools } from './horosa-tools.mjs'

export const HOROSA_TARGET_VERSION = 'v0.57.0'
export const HOROSA_REFERENCE_SPEC = 'Horosa-Windows v3.17.0'
export const HOROSA_MCP_PATH = '/mcp'
export const HOROSA_BAZI_TOOL = 'horosa_cn_bazi_birth'
export const HOROSA_HUANGLI_TOOL = 'horosa_cn_huangli'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])
const MANAGED_SERVES = new Map()
const PORT_TOKENS = new Map()

function tokenFilePath(dataDir) {
  return dataDir ? join(dataDir, 'credentials', 'horosa-mcp.token') : null
}

function tokenCacheKey({ dataDir, port } = {}) {
  return `${dataDir || '_default'}:${Number(port ?? HOROSA_PORT)}`
}

function readLoopbackToken({ dataDir, port } = {}) {
  const key = tokenCacheKey({ dataDir, port })
  if (PORT_TOKENS.has(key)) return PORT_TOKENS.get(key)
  const file = tokenFilePath(dataDir)
  if (file && existsSync(file)) {
    try {
      const tok = readFileSync(file, 'utf8').trim()
      if (tok) {
        PORT_TOKENS.set(key, tok)
        return tok
      }
    } catch { /* ignore */ }
  }
  return null
}

function ensureLoopbackToken({ dataDir, port } = {}) {
  const existing = readLoopbackToken({ dataDir, port })
  if (existing) return existing
  const tok = randomBytes(24).toString('base64url')
  const key = tokenCacheKey({ dataDir, port })
  PORT_TOKENS.set(key, tok)
  const file = tokenFilePath(dataDir)
  if (file) {
    try {
      writeFileAtomic(file, `${tok}\n`, { mode: 0o600 })
    } catch { /* ignore */ }
  }
  return tok
}

function authHeader(token) {
  return token ? { authorization: `Bearer ${token}` } : {}
}

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host ?? '').trim().toLowerCase())
}

function defaultRuntimeRoot() {
  if (process.env.HOROSA_RUNTIME_ROOT?.trim()) return process.env.HOROSA_RUNTIME_ROOT.trim()
  return process.platform === 'win32' ? 'C:\\horosa' : join(homedir(), '.horosa-runtime')
}

function defaultCacheDir() {
  if (process.env.XUANSHU_CACHE_DIR?.trim()) return process.env.XUANSHU_CACHE_DIR.trim()
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    return join(localAppData, 'xuanshu', 'cache')
  }
  return join(homedir(), '.cache', 'xuanshu')
}

function findUvxBin() {
  const candidates = []
  if (process.env.XUANSHU_UVX_BIN?.trim()) candidates.push(process.env.XUANSHU_UVX_BIN.trim())
  const exe = process.platform === 'win32' ? 'uvx.exe' : 'uvx'
  const pathDirs = String(process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean)
  for (const dir of pathDirs) candidates.push(join(dir, exe))
  candidates.push(join(homedir(), '.local', 'bin', exe))
  candidates.push(join(homedir(), '.cargo', 'bin', exe))
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).isFile()) return c
    } catch { /* continue */ }
  }
  return null
}

/**
 * 发现本机已安装的同版 horosa runtime + wheel + uvx（严格校验同版本，不混装）。
 */
export function discoverLocalHorosaInstall({ runtimeRoot, cacheDir } = {}) {
  const root = runtimeRoot || defaultRuntimeRoot()
  const cache = cacheDir || defaultCacheDir()
  const manifestPath = join(root, 'current', 'runtime-manifest.json')
  const uvxBin = findUvxBin()

  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      installed: false,
      runtimeRoot: root,
      version: null,
      wheel: null,
      uvxBin,
      detail: `未检测到本地玄学底座运行时（${manifestPath}）。`,
    }
  }

  let version = null
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    version = String(manifest.runtime_payload_version || manifest.version || '').trim() || null
  } catch {
    return {
      ok: false,
      installed: false,
      runtimeRoot: root,
      version: null,
      wheel: null,
      uvxBin,
      detail: `运行时清单无法读取（${manifestPath}）。`,
    }
  }

  const wheelOverride = process.env.XUANSHU_HOROSA_WHEEL?.trim()
  const expectedWheel = version ? join(cache, `horosa_skill-${version}-py3-none-any.whl`) : null
  const overrideValid = Boolean(
    wheelOverride &&
    existsSync(wheelOverride) &&
    version &&
    basename(wheelOverride).toLowerCase().includes(`horosa_skill-${version.toLowerCase()}-`),
  )
  const wheel = overrideValid
    ? wheelOverride
    : (expectedWheel && existsSync(expectedWheel) ? expectedWheel : null)

  if (!version || !wheel) {
    return {
      ok: false,
      installed: true,
      runtimeRoot: root,
      version,
      wheel: null,
      uvxBin,
      detail: `已检测到运行时 v${version ?? '?'}，但未找到同版 wheel（${expectedWheel ?? '未知路径'}）。`,
    }
  }

  if (!uvxBin) {
    return {
      ok: false,
      installed: true,
      runtimeRoot: root,
      version,
      wheel,
      uvxBin: null,
      detail: `已检测到运行时 v${version} 与同版 wheel，但未找到 uvx 启动器。`,
    }
  }

  return {
    ok: true,
    installed: true,
    runtimeRoot: root,
    version,
    wheel,
    uvxBin,
    detail: `已检测到本地玄学底座 v${version}（运行时与 wheel 同版就绪）。`,
  }
}

function isPortListening(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (busy) => {
      try { socket.destroy() } catch { /* ignore */ }
      resolve(busy)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })
}

function probeHttp(host, port, path, timeoutMs = 1500, token = null) {
  return new Promise((resolve) => {
    let settled = false
    const req = http.request(
      {
        host,
        port,
        path,
        method: 'GET',
        agent: false,
        headers: { accept: 'application/json, text/event-stream', ...authHeader(token) },
      },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { if (body.length < 2048) body += chunk })
        res.on('end', () => {
          if (settled) return
          settled = true
          resolve({ status: res.statusCode, headers: res.headers, body })
        })
        res.on('error', () => { if (!settled) { settled = true; resolve({ error: 'read-error' }) } })
      },
    )
    req.setTimeout(timeoutMs, () => {
      try { req.destroy() } catch { /* ignore */ }
      if (!settled) { settled = true; resolve({ error: 'ETIMEDOUT' }) }
    })
    req.on('error', (err) => {
      if (!settled) { settled = true; resolve({ error: err.code || err.message }) }
    })
    req.end()
  })
}

export async function checkHorosaEndpoint({ host = '127.0.0.1', port = HOROSA_PORT, path = HOROSA_MCP_PATH, dataDir } = {}) {
  const url = `http://${host}:${port}${path}`
  const token = readLoopbackToken({ dataDir, port })
  const local = discoverLocalHorosaInstall()
  const installed = {
    ready: local.ok,
    version: local.version,
    runtimeRoot: local.runtimeRoot,
    wheelFound: Boolean(local.wheel),
    uvxFound: Boolean(local.uvxBin),
    detail: local.detail,
  }

  if (!isLoopbackHost(host)) {
    return {
      ok: false,
      verdict: 'probe-failed',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      installed,
      detail: `拒绝非回环地址（${host}），玄学底座仅允许本机回环访问。`,
    }
  }
  const resp = await probeHttp(host, port, path, 1500, token)
  if (resp.error) {
    if (resp.error === 'ECONNREFUSED') {
      return {
        ok: true,
        verdict: 'free',
        url,
        targetVersion: HOROSA_TARGET_VERSION,
        referenceSpec: HOROSA_REFERENCE_SPEC,
        installed,
        detail: local.ok
          ? `本机 ${port} 端口空闲（已检测到本地 v${local.version}，点击「启动底座」或出盘时会自动拉起）。`
          : `本机 ${port} 端口空闲，底座服务尚未启动。${local.detail}`,
      }
    }
    const busy = await isPortListening(host, port)
    return {
      ok: false,
      verdict: busy ? 'probe-failed' : 'free',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      installed,
      detail: busy ? '端口已监听但未返回可判定响应。' : `本机 ${port} 端口当前空闲。`,
    }
  }
  const hasMcpHeader = Boolean(resp.headers?.['mcp-session-id'])
  const allowPost = resp.status === 405 && /post/i.test(String(resp.headers?.allow || ''))
  const looksJsonRpc = /"jsonrpc"|"result"|"error"/.test(resp.body || '')
  if (hasMcpHeader || allowPost || looksJsonRpc) {
    return {
      ok: true,
      verdict: 'horosa-ready',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      installed,
      detail: `玄学底座已就绪（回环 MCP 服务正常响应${local.version ? ` · 本地 v${local.version}` : ''}）。`,
    }
  }
  return {
    ok: false,
    verdict: 'occupied-foreign',
    url,
    targetVersion: HOROSA_TARGET_VERSION,
    referenceSpec: HOROSA_REFERENCE_SPEC,
    installed,
    detail: `端口 ${port} 已被其他服务占用（HTTP ${resp.status}）。`,
  }
}

async function mcpHandshake(url, timeoutMs = 4000, token = null) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        ...authHeader(token),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'xuanshu-v2', version: '2.0.0' } },
      }),
      signal: ctrl.signal,
    })
    const sessionId = res.headers.get('mcp-session-id')
    await res.text().catch(() => {})
    return Boolean(res.ok && sessionId)
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

let startInFlight = null

/**
 * 托管启动本机已安装的 horosa-skill MCP 服务（同版本校验 + 端口复用 + 日志落 fd）。
 */
export async function startHorosaServe({
  dataDir,
  host = '127.0.0.1',
  port = HOROSA_PORT,
  runtimeRoot,
  cacheDir,
  timeoutMs = 120_000,
} = {}) {
  if (startInFlight) return startInFlight
  startInFlight = (async () => {
    const url = `http://${host}:${port}${HOROSA_MCP_PATH}`
    if (!isLoopbackHost(host)) {
      return { ok: false, started: false, verdict: 'probe-failed', detail: '仅允许本机回环启动底座。' }
    }

    const first = await checkHorosaEndpoint({ host, port, dataDir })
    if (first.verdict === 'horosa-ready') {
      return { ok: true, started: false, verdict: 'horosa-ready', url, installed: first.installed, detail: '玄学底座已在运行，直接复用。' }
    }
    if (first.verdict === 'occupied-foreign' || first.verdict === 'probe-failed') {
      return { ok: false, started: false, verdict: first.verdict, url, installed: first.installed, detail: first.detail }
    }

    const local = discoverLocalHorosaInstall({ runtimeRoot, cacheDir })
    if (!local.ok) {
      return { ok: false, started: false, verdict: 'free', url, installed: first.installed, detail: local.detail }
    }

    const horosaDataDir = dataDir ? join(dataDir, 'horosa') : join(local.runtimeRoot, 'xuanshu-data')
    mkdirSync(horosaDataDir, { recursive: true })
    const logFile = join(horosaDataDir, 'serve.log')
    let logFd
    try {
      logFd = openSync(logFile, 'a')
    } catch { /* ignore */ }

    // v0.57.0+ 默认开启 HTTP 鉴权：通过环境变量注入每实例随机令牌（不落命令行、进凭据隔离区排除备份）
    const token = ensureLoopbackToken({ dataDir, port })
    const args = ['--from', local.wheel, 'horosa-skill', 'serve', '--host', '127.0.0.1', '--port', String(port)]
    const childEnv = {
      ...process.env,
      HOROSA_RUNTIME_ROOT: local.runtimeRoot,
      HOROSA_SKILL_DATA_DIR: horosaDataDir,
      HOROSA_SKILL_HOST: '127.0.0.1',
      HOROSA_SKILL_PORT: String(port),
      HOROSA_MCP_TOKEN: token,
    }

    let child
    try {
      child = spawn(local.uvxBin, args, {
        env: childEnv,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: logFd === undefined ? ['ignore', 'ignore', 'ignore'] : ['ignore', logFd, logFd],
      })
    } catch (error) {
      if (logFd !== undefined) { try { closeSync(logFd) } catch { /* ignore */ } }
      return { ok: false, started: false, verdict: 'free', detail: `启动底座失败：${error instanceof Error ? error.message : String(error)}` }
    }
    if (logFd !== undefined) { try { closeSync(logFd) } catch { /* ignore */ } }

    const pid = child.pid ?? null
    if (pid) MANAGED_SERVES.set(pid, { pid, port, child, logFile, stopped: false })
    let exited = null
    child.once('exit', (code, signal) => {
      exited = { code, signal }
    })

    const deadline = Date.now() + Math.max(5000, timeoutMs)
    while (Date.now() < deadline) {
      if (exited) {
        if (pid) MANAGED_SERVES.get(pid).stopped = true
        return {
          ok: false,
          started: false,
          verdict: 'free',
          logFile,
          detail: `底座进程提前退出（code=${exited.code ?? '-'}），请查看日志 ${logFile}`,
        }
      }
      const probe = await checkHorosaEndpoint({ host, port, dataDir })
      if (probe.verdict === 'horosa-ready' && (await mcpHandshake(url, 4000, token))) {
        return {
          ok: true,
          started: true,
          pid,
          version: local.version,
          verdict: 'horosa-ready',
          url,
          logFile,
          installed: probe.installed,
          detail: `玄学底座 v${local.version} 已启动并就绪（${url}）。`,
        }
      }
      await new Promise((r) => setTimeout(r, 700))
    }

    if (pid) stopManagedHorosaPid(pid)
    return { ok: false, started: false, verdict: 'probe-failed', logFile, detail: `底座启动超时（${timeoutMs}ms），请检查 ${logFile}` }
  })().finally(() => {
    startInFlight = null
  })
  return startInFlight
}

function stopManagedHorosaPid(pid) {
  const entry = MANAGED_SERVES.get(pid)
  if (!entry || entry.stopped) return
  entry.stopped = true
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
    } else if (entry.child) {
      entry.child.kill('SIGTERM')
    } else {
      process.kill(pid, 'SIGTERM')
    }
  } catch { /* ignore */ }
}

export function stopAllManagedHorosa() {
  for (const pid of MANAGED_SERVES.keys()) {
    stopManagedHorosaPid(pid)
  }
}

function parseSseOrJson(text) {
  const lines = String(text || '').split(/\r?\n/)
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    try { return JSON.parse(raw) } catch { /* continue */ }
  }
  try { return JSON.parse(text) } catch { return null }
}

async function openMcpSession({ url, token, signal }) {
  const initRes = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...authHeader(token),
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'xuanshu-v2', version: '2.0.0' } },
    }),
    signal,
  })
  if (!initRes.ok) return { ok: false, error: `HTTP_${initRes.status}`, detail: '底座握手失败。' }
  const sessionId = initRes.headers.get('mcp-session-id')
  const initRaw = await initRes.text().catch(() => '')
  if (!sessionId) return { ok: false, error: 'NO_SESSION_ID', detail: '底座未返回会话标识。' }
  const initRpc = parseSseOrJson(initRaw)
  const serverVersion = initRpc?.result?.serverInfo?.version
    ? String(initRpc.result.serverInfo.version).trim()
    : null

  await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId, ...authHeader(token) },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
    signal,
  }).catch(() => {})

  return { ok: true, sessionId, serverVersion }
}

/**
 * 动态通过标准 MCP `tools/list` 发现底座当前可用技法清单与分类摘要（零硬编码总数）。
 */
export async function listHorosaTools({
  host = '127.0.0.1',
  port = HOROSA_PORT,
  path = HOROSA_MCP_PATH,
  timeoutMs = 8_000,
  dataDir,
} = {}) {
  const url = `http://${host}:${port}${path}`
  const local = discoverLocalHorosaInstall()
  const emptySummary = summarizeHorosaTools([])

  if (!isLoopbackHost(host)) {
    return {
      ok: false,
      connected: false,
      url,
      version: local.version,
      targetVersion: HOROSA_TARGET_VERSION,
      reason: 'NON_LOOPBACK_FORBIDDEN',
      detail: '仅允许本机回环调用。',
      tools: [],
      ...emptySummary,
    }
  }

  const token = readLoopbackToken({ dataDir, port })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error(`tools/list 超时（${timeoutMs}ms）`)), timeoutMs)
  try {
    const sess = await openMcpSession({ url, token, signal: ctrl.signal })
    if (!sess.ok) {
      return {
        ok: false,
        connected: false,
        url,
        version: local.version,
        targetVersion: HOROSA_TARGET_VERSION,
        reason: sess.error,
        detail: sess.detail,
        tools: [],
        ...emptySummary,
      }
    }

    const tools = []
    let cursor = undefined
    let reqId = 2
    for (let page = 0; page < 20; page += 1) {
      const listRes = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-session-id': sess.sessionId,
          ...authHeader(token),
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: reqId++,
          method: 'tools/list',
          params: cursor ? { cursor } : {},
        }),
        signal: ctrl.signal,
      })
      if (!listRes.ok) {
        return {
          ok: false,
          connected: false,
          url,
          version: sess.serverVersion || local.version,
          targetVersion: HOROSA_TARGET_VERSION,
          reason: `HTTP_${listRes.status}`,
          detail: `读取技法清单失败（HTTP ${listRes.status}）。`,
          tools: [],
          ...emptySummary,
        }
      }
      const rpc = parseSseOrJson(await listRes.text())
      if (!rpc || rpc.error || !Array.isArray(rpc?.result?.tools)) {
        return {
          ok: false,
          connected: false,
          url,
          version: sess.serverVersion || local.version,
          targetVersion: HOROSA_TARGET_VERSION,
          reason: rpc?.error ? 'MCP_ERROR' : 'INVALID_TOOLS_LIST',
          detail: rpc?.error?.message || '底座未返回有效的技法清单。',
          tools: [],
          ...emptySummary,
        }
      }
      for (const item of rpc.result.tools) {
        if (item && typeof item.name === 'string' && item.name.trim()) {
          tools.push(item)
        }
      }
      cursor = rpc.result.nextCursor || undefined
      if (!cursor) break
    }

    const summary = summarizeHorosaTools(tools)
    const version = sess.serverVersion || local.version
    return {
      ok: true,
      connected: true,
      url,
      version,
      targetVersion: HOROSA_TARGET_VERSION,
      reason: null,
      detail: `已从底座动态发现 ${summary.totalCount} 项技法（只读白名单放行 ${summary.readOnlyCount} 项）。`,
      tools,
      ...summary,
    }
  } catch (error) {
    const timedOut = ctrl.signal.aborted
    return {
      ok: false,
      connected: false,
      url,
      version: local.version,
      targetVersion: HOROSA_TARGET_VERSION,
      reason: timedOut ? 'TIMEOUT' : 'UNAVAILABLE',
      detail: timedOut
        ? `读取底座技法清单超时（${timeoutMs}ms）。`
        : '玄学底座尚未启动或回环端口不可达。',
      tools: [],
      ...emptySummary,
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function callHorosaMcpTool({ name, args = {}, host = '127.0.0.1', port = HOROSA_PORT, path = HOROSA_MCP_PATH, timeoutMs = 45_000, dataDir }) {
  if (!isLoopbackHost(host)) return { ok: false, error: 'NON_LOOPBACK_FORBIDDEN', detail: '仅允许本机回环调用。' }
  const url = `http://${host}:${port}${path}`
  const token = readLoopbackToken({ dataDir, port })
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(new Error(`调用超时（${timeoutMs}ms）`)), timeoutMs)
  try {
    const sess = await openMcpSession({ url, token, signal: ctrl.signal })
    if (!sess.ok) return { ok: false, error: sess.error, detail: sess.detail }

    const callRes = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': sess.sessionId,
        ...authHeader(token),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal: ctrl.signal,
    })
    if (!callRes.ok) {
      return { ok: false, error: `HTTP_${callRes.status}`, detail: `底座调用返回异常状态（HTTP ${callRes.status}）。` }
    }
    const rawText = await callRes.text()
    const rpc = parseSseOrJson(rawText)
    if (!rpc) return { ok: false, error: 'INVALID_ENVELOPE', detail: '底座未返回可解析的 JSON/SSE 响应。' }
    if (rpc.error) {
      return { ok: false, error: 'MCP_ERROR', detail: rpc.error.message || JSON.stringify(rpc.error) }
    }
    const contentText = rpc?.result?.content?.find((c) => c.type === 'text')?.text
    let envelope = null
    if (typeof contentText === 'string' && contentText.trim()) {
      try {
        envelope = JSON.parse(contentText)
      } catch {
        return { ok: false, error: 'INVALID_ENVELOPE', detail: '底座返回的文本内容不是有效 JSON 信封。' }
      }
    } else {
      envelope = rpc?.result?.structuredContent ?? rpc?.result ?? null
    }
    if (!envelope || typeof envelope !== 'object') {
      return { ok: false, error: 'INVALID_ENVELOPE', detail: '底座未返回有效结果信封。' }
    }
    return { ok: true, envelope, serverVersion: sess.serverVersion }
  } catch (error) {
    if (ctrl.signal.aborted) {
      return { ok: false, error: 'TIMEOUT', detail: `调用超时（${timeoutMs}ms）。` }
    }
    return { ok: false, error: 'UNAVAILABLE', detail: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}
