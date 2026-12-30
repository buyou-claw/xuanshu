/**
 * 零外部依赖 Chrome DevTools Protocol (CDP) 轻量驱动（Node 24 内置 WebSocket + fetch）。
 * 专供 scripts/verify-ux.mjs 在本机 Windows Edge 与 CI Windows Edge 上直驱真实浏览器。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { getSafeFreePort } from '../../packages/xuanshu-core/src/net.mjs'

const CANDIDATE_BROWSERS = [
  process.env.XUANSHU_BROWSER_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean)

export function findBrowserExecutable() {
  for (const p of CANDIDATE_BROWSERS) {
    if (existsSync(p)) return p
  }
  throw new Error('未找到可用系统 Edge/Chrome，可通过 XUANSHU_BROWSER_PATH 指定可执行文件路径。')
}

async function waitForWsUrl(port, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (res.ok) {
        const list = await res.json()
        const target = Array.isArray(list)
          ? list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl)
          : null
        if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl
      }
    } catch {
      /* 等待浏览器调试口就绪 */
    }
    await new Promise((r) => setTimeout(r, 120))
  }
  throw new Error(`等待浏览器 CDP 端口 ${port} 就绪超时（${timeoutMs}ms）`)
}

export async function launchCdpSession({
  width = 1280,
  height = 900,
  headless = true,
} = {}) {
  const executable = findBrowserExecutable()
  const debugPort = await getSafeFreePort('127.0.0.1')
  const userDataDir = mkdtempSync(join(tmpdir(), 'xuanshu-cdp-profile-'))

  const browserArgs = [
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-extensions',
    `--window-size=${width},${height}`,
    ...(headless ? ['--headless=new'] : []),
    'about:blank',
  ]

  const child = spawn(executable, browserArgs, {
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })

  let stderrBuf = ''
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk) => {
    stderrBuf = (stderrBuf + chunk).slice(-4000)
  })

  let ws = null
  let nextId = 1
  const pending = new Map()
  const consoleErrors = []
  const pageErrors = []

  try {
    const wsUrl = await waitForWsUrl(debugPort)
    ws = new WebSocket(wsUrl)
    await new Promise((resolveOpen, rejectOpen) => {
      const timer = setTimeout(() => rejectOpen(new Error('CDP WebSocket 握手超时')), 10_000)
      ws.addEventListener('open', () => {
        clearTimeout(timer)
        resolveOpen()
      }, { once: true })
      ws.addEventListener('error', (err) => {
        clearTimeout(timer)
        rejectOpen(new Error(`CDP WebSocket 连接失败: ${err?.message || 'unknown'}`))
      }, { once: true })
    })

    ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id)
        pending.delete(msg.id)
        clearTimeout(entry.timer)
        if (msg.error) entry.reject(new Error(`CDP ${entry.method} failed: ${msg.error.message || JSON.stringify(msg.error)}`))
        else entry.resolve(msg.result)
        return
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
        const text = (msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').trim()
        if (text) consoleErrors.push(text)
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const det = msg.params?.exceptionDetails
        const text = det?.exception?.description || det?.text || 'Uncaught exception'
        pageErrors.push(String(text))
      }
    })

    const send = (method, params = {}, timeoutMs = 20_000) => {
      return new Promise((resolveCmd, rejectCmd) => {
        const id = nextId++
        const timer = setTimeout(() => {
          pending.delete(id)
          rejectCmd(new Error(`CDP ${method} 超时 (${timeoutMs}ms)`))
        }, timeoutMs)
        pending.set(id, { resolve: resolveCmd, reject: rejectCmd, timer, method })
        ws.send(JSON.stringify({ id, method, params }))
      })
    }

    await send('Page.enable')
    await send('Runtime.enable')
    await send('DOM.enable')
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
      screenWidth: width,
      screenHeight: height,
    })

    const evaluate = async (expression) => {
      const res = await send('Runtime.evaluate', {
        expression: `(${expression})`,
        awaitPromise: true,
        returnByValue: true,
      })
      if (res?.exceptionDetails) {
        const text = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'evaluate exception'
        throw new Error(`Runtime.evaluate error: ${text}`)
      }
      return res?.result?.value
    }

    const waitFrames = async (count = 2) => {
      await evaluate(`new Promise((resolve) => {
        let left = ${Math.max(1, Number(count) || 2)};
        let settled = false;
        const done = () => { if (!settled) { settled = true; resolve(true); } };
        setTimeout(done, 400);
        const step = () => {
          left -= 1;
          if (left <= 0) done();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      })`)
    }

    const waitForCondition = async (fnExpr, timeoutMs = 8000, intervalMs = 100) => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const val = await evaluate(fnExpr).catch(() => false)
        if (val) return val
        await new Promise((r) => setTimeout(r, intervalMs))
      }
      throw new Error(`等待页面条件超时 (${timeoutMs}ms)`)
    }

    const goto = async (url, { settleMs = 350 } = {}) => {
      await send('Page.navigate', { url })
      await waitForCondition(`() => document.readyState === 'complete'`, 15_000, 80)
      await waitFrames(3)
      if (settleMs > 0) await new Promise((r) => setTimeout(r, settleMs))
    }

    const setViewport = async (w, h, { mobile = false } = {}) => {
      await send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: h,
        deviceScaleFactor: 1,
        mobile,
        screenWidth: w,
        screenHeight: h,
      })
      await waitFrames(3)
    }

    const setReducedMotion = async (reduced) => {
      await send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
      })
      await waitFrames(2)
    }

    const realClickPoint = async (x, y) => {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 })
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
      await waitFrames(2)
    }

    const captureScreenshot = async (outPath) => {
      mkdirSync(dirname(outPath), { recursive: true })
      const res = await send('Page.captureScreenshot', { format: 'png' }, 60_000)
      writeFileSync(outPath, Buffer.from(res.data, 'base64'))
      return outPath
    }

    const close = async () => {
      for (const [, entry] of pending) {
        clearTimeout(entry.timer)
        entry.reject(new Error('CDP session closed'))
      }
      pending.clear()
      try { await send('Browser.close', {}, 2000) } catch { /* ignore */ }
      try { ws?.close() } catch { /* ignore */ }
      try {
        if (!child.killed) child.kill('SIGKILL')
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 150))
      rmSync(userDataDir, { recursive: true, force: true })
    }

    return {
      executable,
      debugPort,
      consoleErrors,
      pageErrors,
      send,
      evaluate,
      waitFrames,
      waitForCondition,
      goto,
      setViewport,
      setReducedMotion,
      realClickPoint,
      captureScreenshot,
      close,
    }
  } catch (err) {
    try { ws?.close() } catch { /* ignore */ }
    try { child.kill('SIGKILL') } catch { /* ignore */ }
    rmSync(userDataDir, { recursive: true, force: true })
    const suffix = stderrBuf ? ` (stderr: ${stderrBuf.trim().slice(-240)})` : ''
    throw new Error(`${err instanceof Error ? err.message : String(err)}${suffix}`)
  }
}
