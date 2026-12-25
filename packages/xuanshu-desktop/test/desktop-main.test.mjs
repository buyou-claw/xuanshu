import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_DESKTOP_ROUTES,
  createDesktopMain,
  isAllowedNavigationUrl,
  isTrustedSender,
} from '../src/index.mjs'

const tempDirs = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

function makeTempHome(prefix = 'xuanshu-desktop-main-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeChild(pid = 5001) {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kills = []
  child.exited = false
  child.kill = (sig) => {
    child.kills.push(sig)
    return true
  }
  return child
}

function makeFakeTimers() {
  let seq = 1
  const map = new Map()
  return {
    setTimeout(fn, ms) {
      const id = seq++
      map.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      map.delete(id)
    },
    runNext() {
      const entry = map.entries().next().value
      if (!entry) return false
      map.delete(entry[0])
      entry[1].fn()
      return true
    },
    pending: () => [...map.values()],
  }
}

function makeFakeElectron({ singleInstanceLock = true, notificationSupported = true, initialAutoStart = false } = {}) {
  const appEvents = new Map()
  const ipcHandlers = new Map()
  const windows = []
  const trays = []
  const notifications = []
  const openExternalCalls = []
  let quitCount = 0
  let openAtLogin = initialAutoStart
  const loginSetCalls = []

  const app = {
    requestSingleInstanceLock: vi.fn(() => singleInstanceLock),
    whenReady: vi.fn(() => Promise.resolve()),
    on: (ev, fn) => {
      const list = appEvents.get(ev) || []
      list.push(fn)
      appEvents.set(ev, list)
    },
    emit: (ev, ...args) => {
      for (const fn of appEvents.get(ev) || []) fn(...args)
    },
    quit: vi.fn(() => {
      quitCount += 1
      const event = { prevented: false, preventDefault() { this.prevented = true } }
      for (const fn of appEvents.get('before-quit') || []) fn(event)
      return event
    }),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin })),
    setLoginItemSettings: vi.fn((opts) => {
      loginSetCalls.push(opts)
      openAtLogin = Boolean(opts.openAtLogin)
    }),
  }

  class FakeWebContents extends EventEmitter {
    constructor() {
      super()
      this.mainFrame = { name: 'main' }
      this.sent = []
      this.windowOpenHandler = null
      this.currentUrl = ''
      this.destroyed = false
    }
    getURL() { return this.currentUrl }
    setWindowOpenHandler(fn) { this.windowOpenHandler = fn }
    send(channel, payload) { this.sent.push({ channel, payload }) }
    isDestroyed() { return this.destroyed }
  }

  class FakeBrowserWindow extends EventEmitter {
    constructor(opts) {
      super()
      this.opts = opts
      this.webContents = new FakeWebContents()
      this.loadedUrls = []
      this.visible = true
      this.minimized = false
      this.focused = false
      this.destroyed = false
      this.actions = []
      windows.push(this)
    }
    async loadURL(url) {
      this.loadedUrls.push(url)
      this.webContents.currentUrl = url
      this.webContents.emit('did-finish-load')
    }
    show() { this.visible = true; this.actions.push('show') }
    hide() { this.visible = false; this.actions.push('hide') }
    isMinimized() { return this.minimized }
    restore() { this.minimized = false; this.actions.push('restore') }
    focus() { this.focused = true; this.actions.push('focus') }
    isDestroyed() { return this.destroyed }
    destroy() { this.destroyed = true; this.webContents.destroyed = true; this.actions.push('destroy') }
  }

  class FakeTray extends EventEmitter {
    constructor(icon) {
      super()
      this.icon = icon
      this.tooltip = ''
      this.contextMenu = null
      this.balloons = []
      this.destroyed = false
      trays.push(this)
    }
    setToolTip(t) { this.tooltip = t }
    setContextMenu(m) { this.contextMenu = m }
    displayBalloon(info) { this.balloons.push(info) }
    destroy() { this.destroyed = true }
  }

  const Menu = {
    buildFromTemplate(template) {
      return { template }
    },
  }

  class FakeNotification extends EventEmitter {
    static isSupported() { return notificationSupported }
    constructor(opts) {
      super()
      this.opts = opts
      this.shown = false
      notifications.push(this)
    }
    show() { this.shown = true }
  }

  const ipcMain = {
    handle: vi.fn((channel, handler) => {
      ipcHandlers.set(channel, handler)
    }),
    removeHandler: vi.fn((channel) => {
      ipcHandlers.delete(channel)
    }),
  }

  const shell = {
    openExternal: vi.fn((url) => {
      openExternalCalls.push(url)
      return Promise.resolve()
    }),
  }

  const nativeImage = {
    createFromBuffer: vi.fn(() => ({ isEmpty: () => false })),
    createFromDataURL: vi.fn(() => ({ isEmpty: () => false })),
    createEmpty: vi.fn(() => ({ isEmpty: () => true })),
  }

  return {
    electron: { app, BrowserWindow: FakeBrowserWindow, Tray: FakeTray, Menu, Notification: FakeNotification, ipcMain, shell, nativeImage },
    app,
    windows,
    trays,
    notifications,
    ipcHandlers,
    openExternalCalls,
    loginSetCalls,
    getQuitCount: () => quitCount,
    invokeIpc: (channel, event, ...args) => {
      const fn = ipcHandlers.get(channel)
      if (!fn) throw new Error(`missing IPC handler: ${channel}`)
      return fn(event, ...args)
    },
  }
}

function makeTrustedEvent(win, url) {
  return {
    sender: win.webContents,
    senderFrame: win.webContents.mainFrame,
    frameUrl: url ?? win.webContents.getURL(),
  }
}

function makeTrayClick(tray, label) {
  const item = tray.contextMenu.template.find((i) => i.label === label)
  if (!item) throw new Error(`missing tray item: ${label}`)
  item.click()
}

describe('desktop-main orchestration (#109)', () => {
  it('单实例锁：第二实例立即退出且不启动服务/窗口/托盘；第一实例收到 second-instance 唤起前台', async () => {
    const home = makeTempHome()
    const env2 = makeFakeElectron({ singleInstanceLock: false })
    const spawn2 = vi.fn(() => makeFakeChild())
    const main2 = createDesktopMain({
      electron: env2.electron,
      spawn: spawn2,
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
    })
    const res2 = await main2.start()
    expect(res2).toEqual({ first: false, started: false })
    expect(env2.getQuitCount()).toBe(1)
    expect(spawn2).not.toHaveBeenCalled()
    expect(env2.windows).toHaveLength(0)
    expect(env2.trays).toHaveLength(0)

    const env1 = makeFakeElectron({ singleInstanceLock: true })
    const child = makeFakeChild(5101)
    const main1 = createDesktopMain({
      electron: env1.electron,
      spawn: () => child,
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
    })
    try {
      const res1 = await main1.start()
      expect(res1.first).toBe(true)
      const win = env1.windows[0]
      win.hide()
      win.minimized = true
      env1.app.emit('second-instance')
      expect(win.visible).toBe(true)
      expect(win.minimized).toBe(false)
      expect(win.focused).toBe(true)
    } finally {
      const qp = main1.quit()
      child.emit('exit', 0, null)
      await qp
    }
  })

  it('严格执行最小权限 webPreferences、拦截外部导航/弹窗、并拒绝非可信 IPC 来源', async () => {
    const home = makeTempHome()
    const env = makeFakeElectron()
    const child = makeFakeChild(5201)
    const main = createDesktopMain({
      electron: env.electron,
      spawn: () => child,
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
      notifyToken: 'super-secret-token-xyz',
    })
    try {
      await main.start()
      const win = env.windows[0]
      expect(win.opts.webPreferences).toMatchObject({
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
      })

      // 初始状态页已加载
      const initialUrl = win.loadedUrls[0]
      expect(initialUrl.startsWith('data:text/html;charset=utf-8,')).toBe(true)

      // 服务就绪后加载回环 URL
      child.stdout.emit('data', '[xuanshu-server] 已就绪：http://127.0.0.1:4318 | schema=v2\n')
      await Promise.resolve()
      expect(win.webContents.getURL()).toBe('http://127.0.0.1:4318')

      // 外部弹窗拒绝并交给 openExternal；非 http(s) 协议不调用 openExternal
      const openRes1 = win.webContents.windowOpenHandler({ url: 'https://example.com/docs' })
      expect(openRes1).toEqual({ action: 'deny' })
      expect(env.openExternalCalls).toEqual(['https://example.com/docs'])

      const openRes2 = win.webContents.windowOpenHandler({ url: 'file:///C:/Windows/System32/cmd.exe' })
      expect(openRes2).toEqual({ action: 'deny' })
      expect(env.openExternalCalls).toEqual(['https://example.com/docs'])

      // 外部导航拦截
      const navEvent = { prevented: false, preventDefault() { this.prevented = true } }
      win.webContents.emit('will-navigate', navEvent, 'https://evil.example/phish')
      expect(navEvent.prevented).toBe(true)
      expect(isAllowedNavigationUrl('http://127.0.0.1:4318/consult', { serverUrl: 'http://127.0.0.1:4318', statusPageUrl: null })).toBe(true)
      expect(isAllowedNavigationUrl('https://evil.example/', { serverUrl: 'http://127.0.0.1:4318', statusPageUrl: null })).toBe(false)

      // IPC 来源硬校验：错误 sender / iframe / 外部 URL 全部拒绝
      const fakeOtherSender = { id: 'other' }
      await expect(
        env.invokeIpc('xuanshu:get-status', { sender: fakeOtherSender, senderFrame: win.webContents.mainFrame }),
      ).rejects.toThrow(/来源/)
      await expect(
        env.invokeIpc('xuanshu:get-status', { sender: win.webContents, senderFrame: { name: 'iframe', url: 'http://127.0.0.1:4318' } }),
      ).rejects.toThrow(/来源/)
      expect(
        isTrustedSender(
          { sender: win.webContents, senderFrame: { ...win.webContents.mainFrame, url: 'https://evil.example/' } },
          { win, serverUrl: 'http://127.0.0.1:4318', statusPageUrl: null },
        ),
      ).toBe(false)

      // 可信 IPC 返回状态，绝不回显 notifyToken
      const status = await env.invokeIpc('xuanshu:get-status', makeTrustedEvent(win, 'http://127.0.0.1:4318'))
      expect(status.phase).toBe('ready')
      expect(JSON.stringify(status)).not.toContain('super-secret-token-xyz')
    } finally {
      const qp = main.quit()
      child.emit('exit', 0, null)
      await qp
    }
  })

  it('关窗退后台且仅首次弹出轻量说明；托盘双击恢复与直达今日/问事；完整退出防重入清树', async () => {
    const home = makeTempHome()
    const env = makeFakeElectron()
    const child = makeFakeChild(5301)
    const timers = makeFakeTimers()
    const killedPids = []
    const cleanupCalls = []

    const main = createDesktopMain({
      electron: env.electron,
      spawn: () => child,
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
      timers,
      platform: 'linux',
      stopTimeoutMs: 150,
      killTree: (pid) => killedPids.push(pid),
      cleanupExtra: async (info) => { cleanupCalls.push(info) },
    })

    await main.start()
    const win = env.windows[0]
    const tray = env.trays[0]

    // 服务就绪前点托盘「问事」，就绪后直接加载 /consult
    makeTrayClick(tray, '问事')
    child.stdout.emit('data', '[xuanshu-server] 已就绪：http://127.0.0.1:4318 | schema=v2\n')
    await Promise.resolve()
    expect(win.webContents.getURL()).toBe('http://127.0.0.1:4318/consult')

    // 首次关闭：阻止真正关闭、隐藏到托盘、显示一次轻量说明并持久化标记
    const close1 = { prevented: false, preventDefault() { this.prevented = true } }
    win.emit('close', close1)
    expect(close1.prevented).toBe(true)
    expect(win.visible).toBe(false)
    expect(tray.balloons).toHaveLength(1)
    const stateFile = join(home, 'xuanshu', 'desktop-state.json')
    expect(existsSync(stateFile)).toBe(true)
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).hideNoticeShown).toBe(true)

    // 托盘双击恢复窗口
    tray.emit('double-click')
    expect(win.visible).toBe(true)

    // 第二次关闭：静默隐藏，不再重复轰炸
    const close2 = { prevented: false, preventDefault() { this.prevented = true } }
    win.emit('close', close2)
    expect(close2.prevented).toBe(true)
    expect(win.visible).toBe(false)
    expect(tray.balloons).toHaveLength(1)

    // 托盘菜单直达「今日」和「问事」
    makeTrayClick(tray, '今日')
    expect(win.visible).toBe(true)
    expect(win.webContents.sent.at(-1)).toEqual({ channel: 'xuanshu:navigate', payload: '/' })
    makeTrayClick(tray, '问事')
    expect(win.webContents.sent.at(-1)).toEqual({ channel: 'xuanshu:navigate', payload: '/consult' })

    // 防重入退出 + 超时强杀进程树 + cleanupExtra + 托盘销毁 + notifyServer 关闭
    const notifyUrl = main.getNotifyUrl()
    const quitPromise1 = main.quit()
    const quitPromise2 = main.quit()
    expect(child.kills).toEqual(['SIGTERM'])
    timers.runNext()
    expect(killedPids).toEqual([5301])
    expect(child.kills).toEqual(['SIGTERM', 'SIGKILL'])
    child.emit('exit', null, 'SIGKILL')
    await Promise.all([quitPromise1, quitPromise2])

    expect(cleanupCalls).toHaveLength(1)
    expect(cleanupCalls[0]).toMatchObject({ pid: 5301, forced: true })
    expect(tray.destroyed).toBe(true)
    expect(env.ipcHandlers.size).toBe(0)
    expect(env.getQuitCount()).toBe(1)

    // notifyServer 已关闭
    await expect(fetch(`${notifyUrl}/v1/notify`, { method: 'POST' })).rejects.toThrow()
  })

  it('崩溃有界退避重拉 -> 达到上限展示失败状态页 -> 手动重试重置退避预算并恢复', async () => {
    const home = makeTempHome()
    const env = makeFakeElectron()
    const children = []
    const timers = makeFakeTimers()
    const main = createDesktopMain({
      electron: env.electron,
      spawn: () => {
        const c = makeFakeChild(5400 + children.length)
        children.push(c)
        return c
      },
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
      timers,
      restart: { baseMs: 100, maxMs: 400, maxAttempts: 2 },
    })

    try {
      await main.start()
      const win = env.windows[0]

      // 崩溃 1 -> restarting 状态页
      children[0].emit('exit', 1, null)
      await Promise.resolve()
      const retryUrl = win.webContents.getURL()
      expect(retryUrl.startsWith('data:text/html;charset=utf-8,')).toBe(true)
      expect(decodeURIComponent(retryUrl)).toContain('1 / 2')

      // 触发退避重拉并再次崩溃 -> failed 状态页，停止重试
      timers.runNext()
      children[1].emit('exit', 1, null)
      await Promise.resolve()
      const failedUrl = win.webContents.getURL()
      expect(failedUrl.startsWith('data:text/html;charset=utf-8,')).toBe(true)
      const failedHtml = decodeURIComponent(failedUrl)
      expect(failedHtml).toContain('已停止重试')
      expect(failedHtml).toContain('重新启动服务')
      expect(timers.pending()).toHaveLength(0)

      // 用户在状态页点击「重新启动服务」 -> 重置尝试计数并允许恢复
      const retryRes = await env.invokeIpc('xuanshu:retry-server', makeTrustedEvent(win, failedUrl))
      expect(retryRes).toEqual({ ok: true, restarted: true })
      expect(children).toHaveLength(3)

      children[2].stdout.emit('data', '[xuanshu-server] 已就绪：http://127.0.0.1:4318 | schema=v2\n')
      await Promise.resolve()
      expect(win.webContents.getURL()).toBe('http://127.0.0.1:4318')
    } finally {
      const qp = main.quit()
      children.at(-1)?.emit('exit', 0, null)
      await qp
    }
  })

  it('开机自启 IPC 双向同步，回环 Bearer 通知鉴权及点击 Toast 唤起并直达今日（/）', async () => {
    const home = makeTempHome()
    const env = makeFakeElectron({ initialAutoStart: false })
    const child = makeFakeChild(5501)
    const main = createDesktopMain({
      electron: env.electron,
      spawn: () => child,
      home,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
      notifyToken: 'notify-tok-abc',
    })

    try {
      await main.start()
      const win = env.windows[0]
      child.stdout.emit('data', '[xuanshu-server] 已就绪：http://127.0.0.1:4318 | schema=v2\n')
      await Promise.resolve()

      // 开机自启开关读写
      expect(await env.invokeIpc('xuanshu:get-autostart', makeTrustedEvent(win))).toMatchObject({
        supported: true,
        enabled: false,
      })
      expect(await env.invokeIpc('xuanshu:set-autostart', makeTrustedEvent(win), true)).toMatchObject({
        supported: true,
        enabled: true,
      })
      expect(await env.invokeIpc('xuanshu:get-autostart', makeTrustedEvent(win))).toMatchObject({
        supported: true,
        enabled: true,
      })
      await expect(
        env.invokeIpc('xuanshu:set-autostart', makeTrustedEvent(win), 'bad'),
      ).rejects.toThrow(TypeError)

      // 回环通知鉴权 + 点击 Toast 直达今日（/）
      win.hide()
      const notifyUrl = main.getNotifyUrl()
      const bad = await fetch(`${notifyUrl}/v1/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
        body: JSON.stringify({ title: '日课' }),
      })
      expect(bad.status).toBe(401)
      expect(env.notifications).toHaveLength(0)

      const ok = await fetch(`${notifyUrl}/v1/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer notify-tok-abc' },
        body: JSON.stringify({ title: '早间日课', body: '今日宜收敛聚焦' }),
      })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ ok: true, delivered: true })
      expect(env.notifications).toHaveLength(1)
      expect(env.notifications[0].shown).toBe(true)

      env.notifications[0].emit('click')
      expect(win.visible).toBe(true)
      expect(win.focused).toBe(true)
      expect(win.webContents.sent.at(-1)).toEqual({ channel: 'xuanshu:navigate', payload: '/' })
    } finally {
      const qp = main.quit()
      child.emit('exit', 0, null)
      await qp
    }
  })

  it('硬拒 ~/.dsh 隔离越界且不启动任何子进程', () => {
    const fakeUserHome = makeTempHome('xuanshu-fake-user-')
    const forbiddenDsh = join(fakeUserHome, '.dsh')
    const env = makeFakeElectron()
    const spawn = vi.fn()
    expect(() =>
      createDesktopMain({
        electron: env.electron,
        spawn,
        home: forbiddenDsh,
        homedirPath: fakeUserHome,
        realHome: forbiddenDsh,
        serverEntry: 'packages/xuanshu-server/src/cli.mjs',
        preloadPath: 'packages/xuanshu-desktop/src/preload.cjs',
      }),
    ).toThrow(/\.dsh|HOME_POINTS_TO_REAL_DSH|DSH/)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('preload.cjs 路由白名单与 desktop-main 保持完全一致，且人工验收清单对齐关键入口', async () => {
    const preloadPath = join(import.meta.dirname, '..', 'src', 'preload.cjs')
    const source = readFileSync(preloadPath, 'utf8')
    let exposedApi = null
    const ctx = vm.createContext({
      require: (id) => {
        if (id !== 'electron') throw new Error(`unexpected require ${id}`)
        return {
          contextBridge: { exposeInMainWorld: (_k, api) => { exposedApi = api } },
          ipcRenderer: { invoke: () => Promise.resolve(), on: () => {}, removeListener: () => {} },
        }
      },
      Object,
      Set,
      Promise,
      TypeError,
    })
    vm.runInContext(source, ctx)
    for (const route of ALLOWED_DESKTOP_ROUTES) {
      await expect(exposedApi.navigate(route)).resolves.toBeUndefined()
    }
    await expect(exposedApi.navigate('/settings/models')).rejects.toThrow(TypeError)

    const checklist = readFileSync(
      join(import.meta.dirname, '..', '..', '..', 'docs', 'runbook', 'desktop-v2-checklist.md'),
      'utf8',
    )
    expect(checklist).toContain('今日')
    expect(checklist).toContain('问事')
    expect(checklist).toContain('退出玄枢')
    expect(checklist).toContain('开机自启')
    expect(checklist).toContain('崩溃有界退避')
  })
})
