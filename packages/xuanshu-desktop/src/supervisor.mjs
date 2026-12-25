/**
 * 玄枢 v2 独立桌面壳看护器：仅看护 @xuanshu/server 子进程（零 DSH 依赖）。
 *
 * 状态机：
 *   stopped -> starting -> ready -> restarting -> starting ... -> failed
 *   stop() 期间绝不排重试，先 SIGTERM，超时才 SIGKILL。
 */
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { createLineScanner, parseServerReadyUrl } from './ready-url.mjs'

export const DEFAULT_SERVER_PORT = 4318
export const DEFAULT_RESTART = Object.freeze({ baseMs: 500, maxMs: 30_000, maxAttempts: 5 })
export const DEFAULT_STOP_TIMEOUT_MS = 5000

export function restartDelay(attempt, { baseMs, maxMs } = DEFAULT_RESTART) {
  const base = Number.isFinite(baseMs) && baseMs > 0 ? baseMs : DEFAULT_RESTART.baseMs
  const cap = Number.isFinite(maxMs) && maxMs > 0 ? maxMs : DEFAULT_RESTART.maxMs
  const exponent = Math.max(0, Math.min(30, Number(attempt) - 1))
  return Math.min(base * 2 ** exponent, cap)
}

export function buildServerInvocation({ serverEntry, home, host = '127.0.0.1', port = DEFAULT_SERVER_PORT, nodeBin = process.execPath }) {
  if (typeof serverEntry !== 'string' || !serverEntry.trim()) {
    throw new Error('buildServerInvocation 需要有效的 serverEntry 路径')
  }
  if (host !== '127.0.0.1' && host !== 'localhost') {
    throw new Error(`桌面壳仅允许启动回环服务（127.0.0.1 / localhost），收到：${host}`)
  }
  return {
    command: nodeBin,
    args: [resolve(serverEntry), '--home', resolve(home), '--host', host, '--port', String(port)],
  }
}

export function createDesktopSupervisor({
  spawn,
  serverEntry,
  home,
  host = '127.0.0.1',
  port = DEFAULT_SERVER_PORT,
  nodeBin = process.execPath,
  baseEnv = {},
  notifyUrl,
  notifyToken,
  timers = { setTimeout, clearTimeout },
  restart = {},
  stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS,
  killTree,
  platform = process.platform,
  onState = () => {},
  logger = console,
} = {}) {
  if (typeof spawn !== 'function') throw new Error('createDesktopSupervisor 需要 spawn 函数')
  if (typeof home !== 'string' || !home.trim()) throw new Error('createDesktopSupervisor 需要 home 目录')
  const invocation = buildServerInvocation({ serverEntry, home, host, port, nodeBin })
  const policy = { ...DEFAULT_RESTART, ...restart }
  const maxAttempts = Number.isInteger(policy.maxAttempts) && policy.maxAttempts > 0 ? policy.maxAttempts : DEFAULT_RESTART.maxAttempts

  let currentChild = null
  let scanner = createLineScanner()
  let restartTimer
  let stopTimer
  let stopping = false
  let escalated = false
  let stopDeferred = null
  let exitHandled = true
  let state = { phase: 'stopped', attempt: 0 }

  function emit(patch) {
    const next = { ...state, ...patch }
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
    state = next
    try {
      onState(state)
    } catch (err) {
      logger?.warn?.(`[desktop] 状态回调异常：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  function clearRestartTimer() {
    if (restartTimer !== undefined) {
      timers.clearTimeout(restartTimer)
      restartTimer = undefined
    }
  }

  function finishStop(forced) {
    if (stopTimer !== undefined) {
      timers.clearTimeout(stopTimer)
      stopTimer = undefined
    }
    clearRestartTimer()
    currentChild = null
    stopping = false
    escalated = false
    emit({ phase: 'stopped', childPid: undefined, url: undefined, nextRetryMs: undefined, lastExit: undefined, detail: undefined })
    const pending = stopDeferred
    stopDeferred = null
    pending?.resolve({ stopped: true, forced })
  }

  function scheduleRestart(lastExit) {
    const nextAttempt = state.attempt + 1
    if (nextAttempt >= maxAttempts) {
      emit({
        phase: 'failed',
        attempt: nextAttempt,
        childPid: undefined,
        url: undefined,
        lastExit,
        nextRetryMs: undefined,
        detail: `连续 ${nextAttempt} 次启动失败，已停止重试（code=${String(lastExit.code)} signal=${String(lastExit.signal)}）。`,
      })
      return
    }
    const delay = restartDelay(nextAttempt, policy)
    emit({ phase: 'restarting', attempt: nextAttempt, childPid: undefined, url: undefined, lastExit, nextRetryMs: delay })
    restartTimer = timers.setTimeout(() => {
      restartTimer = undefined
      if (stopping) return
      try {
        start()
      } catch (err) {
        emit({ phase: 'failed', detail: `重拉服务失败：${err instanceof Error ? err.message : String(err)}` })
      }
    }, delay)
  }

  function start() {
    if (stopping) throw new Error('看护器正在停止中，拒绝重复启动子进程')
    if (state.phase === 'starting' || state.phase === 'ready') {
      throw new Error(`服务已在运行（phase=${state.phase}）`)
    }
    clearRestartTimer()
    escalated = false
    scanner = createLineScanner()

    let child
    try {
      child = spawn(invocation.command, invocation.args, {
        cwd: home,
        env: {
          ...baseEnv,
          XUANSHU_HOME: resolve(home),
          XUANSHU_PORT: String(port),
          ...(notifyUrl && notifyToken
            ? { XUANSHU_NOTIFY_URL: String(notifyUrl), XUANSHU_NOTIFY_TOKEN: String(notifyToken) }
            : {}),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (err) {
      emit({ phase: 'failed', childPid: undefined, detail: `无法启动本地服务：${err instanceof Error ? err.message : String(err)}` })
      throw err
    }

    currentChild = child
    exitHandled = false
    const nextAttempt = (state.phase === 'failed' || state.phase === 'stopped') ? 0 : state.attempt
    emit({ phase: 'starting', attempt: nextAttempt, childPid: child.pid, url: undefined, nextRetryMs: undefined, detail: undefined })

    child.stdout?.on('data', (chunk) => {
      for (const line of scanner.push(chunk)) {
        if (state.phase !== 'starting') return
        const url = parseServerReadyUrl(line)
        if (url) {
          emit({ phase: 'ready', url, attempt: 0, lastExit: undefined, nextRetryMs: undefined, detail: undefined })
          return
        }
      }
    })
    child.stderr?.on('data', (chunk) => {
      const text = String(chunk).trim()
      if (text) logger?.warn?.(`[xuanshu-server:stderr] ${text.slice(0, 300)}`)
    })

    child.once('error', (err) => {
      if (exitHandled || child !== currentChild) return
      exitHandled = true
      currentChild = null
      clearRestartTimer()
      if (stopping) {
        finishStop(escalated)
        return
      }
      emit({ phase: 'failed', childPid: undefined, url: undefined, detail: `服务启动异常：${err instanceof Error ? err.message : String(err)}` })
    })

    child.once('exit', (code, signal) => {
      if (exitHandled || child !== currentChild) return
      exitHandled = true
      currentChild = null
      if (stopping) {
        finishStop(escalated)
        return
      }
      scheduleRestart({ code: code ?? null, signal: signal ?? null })
    })
  }

  function invokeKillTree(child) {
    if (typeof child.exitCode === 'number' || typeof child.pid !== 'number') return false
    if (typeof killTree === 'function') {
      killTree(child.pid)
      return true
    }
    if (platform === 'win32' && child.stdout && 'readable' in child.stdout) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
      return true
    }
    return false
  }

  function stop() {
    if (stopDeferred) return stopDeferred.promise
    stopping = true
    const child = currentChild
    if (!child) {
      finishStop(false)
      return Promise.resolve({ stopped: true, forced: false })
    }
    let resolveFn
    const promise = new Promise((r) => { resolveFn = r })
    stopDeferred = { promise, resolve: resolveFn }
    stopTimer = timers.setTimeout(() => {
      stopTimer = undefined
      if (currentChild !== child) return
      escalated = true
      try {
        invokeKillTree(child)
        child.kill('SIGKILL')
      } catch { /* ignore */ }
    }, stopTimeoutMs)
    if (platform === 'win32') {
      // Windows 上 child.kill('SIGTERM') 直接走 TerminateProcess，JS 信号 handler 不执行，必须先整树回收
      try { invokeKillTree(child) } catch { /* ignore */ }
    }
    try { child.kill('SIGTERM') } catch { /* ignore */ }
    if (child.exited === true && currentChild === child) finishStop(false)
    return promise
  }

  return {
    start,
    stop,
    getState: () => state,
    getInvocation: () => ({ ...invocation }),
  }
}
