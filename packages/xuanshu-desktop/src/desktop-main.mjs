/**
 * 玄枢 v2 Electron 桌面壳主进程编排（通过依赖注入可完全脱离 Electron 进程单测）。
 *
 * 严格隔离红线：
 *   - 经 @xuanshu/core/home（相对导入，保持零 npm 依赖）硬拒真实 ~/.dsh
 *   - 仅监听与加载回环地址（127.0.0.1 / localhost）及自有 data:text/html 状态页
 *   - webPreferences 最小权限：contextIsolation: true, nodeIntegration: false, sandbox: true
 *   - 所有 ipcMain.handle 严格校验 sender / mainFrame / URL 来源
 */
import { randomBytes } from 'node:crypto'
import { join, resolve } from 'node:path'
import { assertIsolatedHome } from '../../xuanshu-core/src/home.mjs'
import { createAutoStartController, patchDesktopStateFile, readDesktopStateFile } from './autostart.mjs'
import { createDesktopNotifyServer } from './notify-server.mjs'
import { bootstrapSingleInstance } from './single-instance.mjs'
import { buildStatusPageUrl } from './status-page.mjs'
import { DEFAULT_RESTART, DEFAULT_SERVER_PORT, DEFAULT_STOP_TIMEOUT_MS, createDesktopSupervisor } from './supervisor.mjs'
import { createDesktopTray } from './tray.mjs'

export const ALLOWED_DESKTOP_ROUTES = Object.freeze([
  '/',
  '/consult',
  '/archive',
  '/cang',
  '/workshop',
  '/settings',
])

const ALLOWED_ROUTE_SET = new Set(ALLOWED_DESKTOP_ROUTES)
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost'])
const IPC_CHANNELS = Object.freeze([
  'xuanshu:get-status',
  'xuanshu:get-autostart',
  'xuanshu:set-autostart',
  'xuanshu:retry-server',
  'xuanshu:quit-app',
  'xuanshu:navigate',
])

export function isAllowedDesktopRoute(route) {
  return typeof route === 'string' && ALLOWED_ROUTE_SET.has(route)
}

function isHttpExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

export function isAllowedNavigationUrl(targetUrl, { serverUrl, statusPageUrl } = {}) {
  if (typeof targetUrl !== 'string' || !targetUrl) return false
  if (statusPageUrl && targetUrl === statusPageUrl) return true
  if (!serverUrl) return false
  try {
    const target = new URL(targetUrl)
    const base = new URL(serverUrl)
    return (
      target.protocol === 'http:' &&
      LOOPBACK_HOSTS.has(target.hostname) &&
      target.origin === base.origin
    )
  } catch {
    return false
  }
}

export function isTrustedSender(event, { win, serverUrl, statusPageUrl } = {}) {
  if (!win || !event) return false
  if (event.sender !== win.webContents) return false
  if (event.senderFrame !== win.webContents.mainFrame) return false
  const frameUrl = event.senderFrame?.url ?? event.frameUrl ?? win.webContents.getURL?.() ?? ''
  return isAllowedNavigationUrl(frameUrl, { serverUrl, statusPageUrl })
}

function publicStatusSnapshot(state, { maxAttempts, logPath }) {
  return {
    phase: state?.phase || 'stopped',
    url: state?.url,
    attempt: state?.attempt ?? 0,
    maxAttempts,
    nextRetryMs: state?.nextRetryMs,
    lastExit: state?.lastExit,
    detail: state?.detail,
    logPath,
  }
}

export function createDesktopMain({
  electron,
  spawn,
  home,
  serverEntry,
  preloadPath,
  host = '127.0.0.1',
  port = DEFAULT_SERVER_PORT,
  nodeBin,
  baseEnv = {},
  notifyToken,
  timers,
  restart = {},
  stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS,
  cleanupExtra,
  killTree,
  platform = process.platform,
  stateFile,
  logPath,
  icon,
  execPath,
  autoStartArgs,
  logger = console,
  homedirPath,
  realHome,
} = {}) {
  if (!electron?.app || !electron?.BrowserWindow || !electron?.ipcMain) {
    throw new Error('createDesktopMain 需要有效的 Electron API（app、BrowserWindow、ipcMain）')
  }
  if (typeof spawn !== 'function') throw new Error('createDesktopMain 需要 spawn 函数')
  if (typeof home !== 'string' || !home.trim()) throw new Error('createDesktopMain 需要独立 home 目录')
  if (!LOOPBACK_HOSTS.has(host)) {
    throw new Error(`桌面壳仅允许绑定本机回环地址（127.0.0.1 / localhost），收到：${host}`)
  }
  if (typeof serverEntry !== 'string' || !serverEntry.trim()) {
    throw new Error('createDesktopMain 需要有效的 serverEntry 路径')
  }
  if (typeof preloadPath !== 'string' || !preloadPath.trim()) {
    throw new Error('createDesktopMain 需要有效的 preloadPath 路径')
  }

  const safeHome = assertIsolatedHome(home, { homedirPath, realHome })
  const resolvedStateFile = stateFile || join(safeHome, 'xuanshu', 'desktop-state.json')
  const resolvedLogPath = logPath || join(safeHome, 'xuanshu', 'logs', 'desktop.log')
  const resolvedPreloadPath = resolve(preloadPath)
  const resolvedNotifyToken = (typeof notifyToken === 'string' && notifyToken.trim())
    ? notifyToken.trim()
    : randomBytes(24).toString('base64url')
  const policy = { ...DEFAULT_RESTART, ...restart }
  const maxAttempts = Number.isInteger(policy.maxAttempts) && policy.maxAttempts > 0
    ? policy.maxAttempts
    : DEFAULT_RESTART.maxAttempts

  const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, nativeImage } = electron

  let win = null
  let trayController = null
  let notifyServer = null
  let notifyUrl = ''
  let supervisor = null
  let autoStart = null
  let serverUrl = null
  let statusPageUrl = null
  let pageLoadedReady = false
  let pendingRoute = null
  let isQuitting = false
  let exitReady = false
  let quitPromise = null
  let hideNoticeShown = Boolean(readDesktopStateFile(resolvedStateFile).hideNoticeShown)
  const activeNotifications = new Set()
  const registeredChannels = []

  function focusWindow() {
    if (!win || win.isDestroyed?.()) return
    if (win.isMinimized?.()) win.restore?.()
    win.show?.()
    win.focus?.()
  }

  function showStatusPage(state) {
    if (!win || win.isDestroyed?.()) return
    serverUrl = null
    pageLoadedReady = false
    const url = buildStatusPageUrl({
      phase: state.phase,
      attempt: state.attempt,
      maxAttempts,
      nextRetryMs: state.nextRetryMs,
      detail: state.detail,
      logPath: resolvedLogPath,
    })
    statusPageUrl = url
    void win.loadURL?.(url)
  }

  function sendStatus(state) {
    if (!win || win.isDestroyed?.() || win.webContents?.isDestroyed?.()) return
    win.webContents.send?.('xuanshu:status', publicStatusSnapshot(state, { maxAttempts, logPath: resolvedLogPath }))
  }

  function navigateAndShow(route) {
    const target = isAllowedDesktopRoute(route) ? route : '/'
    focusWindow()
    if (serverUrl && pageLoadedReady && win && !win.isDestroyed?.()) {
      win.webContents.send?.('xuanshu:navigate', target)
      return
    }
    pendingRoute = target
    if (serverUrl && win && !win.isDestroyed?.()) {
      const dest = target === '/' ? serverUrl : `${serverUrl}${target}`
      pendingRoute = null
      statusPageUrl = null
      pageLoadedReady = true
      void win.loadURL?.(dest)
    }
  }

  function showNativeNotification(payload, { onClick } = {}) {
    if (Notification?.isSupported?.() === false) {
      return { shown: false, reason: 'not-supported' }
    }
    if (typeof Notification !== 'function') {
      return { shown: false, reason: 'unavailable' }
    }
    const note = new Notification({
      title: payload.title,
      body: payload.body || '',
    })
    activeNotifications.add(note)
    const release = () => activeNotifications.delete(note)
    note.on?.('click', () => {
      try { onClick?.() } finally { release() }
    })
    note.on?.('close', release)
    note.on?.('failed', release)
    note.show?.()
    return { shown: true }
  }

  function maybeShowHideNotice() {
    if (hideNoticeShown) return
    hideNoticeShown = true
    try {
      patchDesktopStateFile(resolvedStateFile, { hideNoticeShown: true })
    } catch (err) {
      logger?.warn?.(`[desktop] 持久化后台提示状态失败：${err instanceof Error ? err.message : String(err)}`)
    }
    const title = '玄枢仍在后台运行'
    const body = '关闭窗口已最小化至系统托盘，定时提醒将继续工作。右键托盘图标可退出玄枢。'
    if (typeof trayController?.tray?.displayBalloon === 'function') {
      trayController.tray.displayBalloon({ title, content: body })
    } else {
      showNativeNotification({ title, body }, { onClick: () => focusWindow() })
    }
  }

  function registerIpc(channel, handler) {
    ipcMain.handle(channel, async (event, ...args) => {
      if (!isTrustedSender(event, { win, serverUrl, statusPageUrl })) {
        throw new Error(`拒绝非可信来源的 IPC 调用：${channel}`)
      }
      return handler(...args)
    })
    registeredChannels.push(channel)
  }

  function clearIpcHandlers() {
    while (registeredChannels.length > 0) {
      const channel = registeredChannels.pop()
      try { ipcMain.removeHandler?.(channel) } catch { /* ignore */ }
    }
  }

  function handleSupervisorState(state) {
    if (isQuitting) return
    if (state.phase === 'ready' && state.url) {
      serverUrl = state.url
      statusPageUrl = null
      const dest = pendingRoute && pendingRoute !== '/' ? `${serverUrl}${pendingRoute}` : serverUrl
      pendingRoute = null
      pageLoadedReady = true
      void win?.loadURL?.(dest)
    } else if (state.phase === 'starting' || state.phase === 'restarting' || state.phase === 'failed' || state.phase === 'stopped') {
      showStatusPage(state)
    }
    sendStatus(state)
  }

  async function boot() {
    if (typeof app.whenReady === 'function') {
      await app.whenReady()
    }

    autoStart = createAutoStartController({
      app,
      stateFile: resolvedStateFile,
      execPath,
      args: autoStartArgs,
      logger,
    })

    notifyServer = createDesktopNotifyServer({
      token: resolvedNotifyToken,
      host,
      port: 0,
      showNotification: showNativeNotification,
      onNavigateToday: () => navigateAndShow('/'),
    })
    const listenInfo = await notifyServer.listen()
    notifyUrl = listenInfo.url

    win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 920,
      minHeight: 620,
      title: '玄枢',
      show: true,
      backgroundColor: '#f7f5f0',
      webPreferences: {
        preload: resolvedPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      },
    })

    win.webContents.setWindowOpenHandler?.(({ url }) => {
      if (isHttpExternalUrl(url)) {
        void shell?.openExternal?.(url)
      }
      return { action: 'deny' }
    })

    win.webContents.on?.('will-navigate', (event, url) => {
      if (!isAllowedNavigationUrl(url, { serverUrl, statusPageUrl })) {
        event?.preventDefault?.()
        if (isHttpExternalUrl(url)) {
          void shell?.openExternal?.(url)
        }
      }
    })

    win.on?.('close', (event) => {
      if (isQuitting) return
      event?.preventDefault?.()
      win.hide?.()
      maybeShowHideNotice()
    })

    registerIpc('xuanshu:get-status', () =>
      publicStatusSnapshot(supervisor?.getState?.(), { maxAttempts, logPath: resolvedLogPath }),
    )
    registerIpc('xuanshu:get-autostart', () => autoStart.getAutoStart())
    registerIpc('xuanshu:set-autostart', (enabled) => autoStart.setAutoStart(enabled))
    registerIpc('xuanshu:retry-server', () => {
      const phase = supervisor?.getState?.().phase
      if (phase !== 'failed' && phase !== 'stopped') {
        return { ok: false, restarted: false, reason: `当前状态无需重试：${phase}` }
      }
      supervisor.start()
      return { ok: true, restarted: true }
    })
    registerIpc('xuanshu:quit-app', () => {
      void quit()
      return { ok: true }
    })
    registerIpc('xuanshu:navigate', (route) => {
      if (!isAllowedDesktopRoute(route)) {
        throw new TypeError(`非法路由：${String(route)}`)
      }
      navigateAndShow(route)
      return { ok: true }
    })

    if (typeof Tray === 'function' && typeof Menu?.buildFromTemplate === 'function') {
      trayController = createDesktopTray({
        Tray,
        Menu,
        nativeImage,
        icon,
        tooltip: '玄枢',
        onOpenApp: () => focusWindow(),
        onNavigate: (route) => navigateAndShow(route),
        onQuit: () => { void quit() },
      })
    }

    app.on?.('window-all-closed', () => {
      // 关窗退后台到托盘时保持应用常驻，仅通过 quit() 真正退出
    })
    app.on?.('activate', () => focusWindow())
    app.on?.('before-quit', (event) => {
      if (exitReady) return
      event?.preventDefault?.()
      void quit()
    })

    supervisor = createDesktopSupervisor({
      spawn,
      serverEntry,
      home: safeHome,
      host,
      port,
      nodeBin,
      baseEnv,
      notifyUrl,
      notifyToken: resolvedNotifyToken,
      timers,
      restart: policy,
      stopTimeoutMs,
      killTree,
      platform,
      onState: handleSupervisorState,
      logger,
    })

    supervisor.start()
  }

  function quit() {
    if (quitPromise) return quitPromise
    isQuitting = true
    quitPromise = (async () => {
      const serverPid = supervisor?.getState?.().childPid
      let stopResult = { stopped: true, forced: false }
      if (supervisor) {
        try {
          stopResult = await supervisor.stop()
        } catch (err) {
          logger?.warn?.(`[desktop] 停止本地服务异常：${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (typeof cleanupExtra === 'function') {
        try {
          await cleanupExtra({
            pid: serverPid,
            forced: stopResult.forced,
            state: supervisor?.getState?.(),
          })
        } catch (err) {
          logger?.warn?.(`[desktop] 清理衍生进程异常：${err instanceof Error ? err.message : String(err)}`)
        }
      }
      if (notifyServer) {
        try {
          await notifyServer.close()
        } catch (err) {
          logger?.warn?.(`[desktop] 关闭回环通知服务异常：${err instanceof Error ? err.message : String(err)}`)
        }
        notifyServer = null
      }
      clearIpcHandlers()
      trayController?.destroy()
      trayController = null
      if (win && !win.isDestroyed?.()) {
        win.destroy?.()
      }
      win = null
      activeNotifications.clear()
      exitReady = true
      app.quit?.()
    })()
    return quitPromise
  }

  let bootPromise = null
  function start() {
    const result = bootstrapSingleInstance({
      app,
      start: () => {
        bootPromise = boot()
      },
      showExisting: focusWindow,
      logger,
    })
    if (!result.first) {
      return Promise.resolve(result)
    }
    return Promise.resolve(bootPromise).then(() => result)
  }

  return {
    start,
    quit,
    focusWindow,
    navigate: navigateAndShow,
    getHome: () => safeHome,
    getNotifyUrl: () => notifyUrl,
    getState: () => supervisor?.getState?.() ?? { phase: 'stopped', attempt: 0 },
    getIpcChannels: () => [...IPC_CHANNELS],
  }
}
