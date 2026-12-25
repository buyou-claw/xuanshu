import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAutoStartController } from '../src/autostart.mjs'
import { buildStatusPageUrl, escapeHtml, renderStatusPageHtml } from '../src/status-page.mjs'
import { buildTrayMenuTemplate, createDesktopTray, createTrayIcon } from '../src/tray.mjs'

const tempDirs = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xuanshu-desktop-gui-'))
  tempDirs.push(dir)
  return dir
}

describe('status-page', () => {
  it('转义 HTML 并生成包含重试/退出按钮且无外部 CDN 的自持状态页', () => {
    expect(escapeHtml('<script>"x"&\'y\'</script>')).toBe('&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;')

    const html = renderStatusPageHtml({
      phase: 'failed',
      attempt: 5,
      maxAttempts: 5,
      detail: '端口被占用 <bad>&"err"',
      logPath: 'C:\\qa\\xuanshu\\logs\\desktop.log',
    })

    expect(html).toContain('prefers-color-scheme: dark')
    expect(html).toContain('#f7f5f0')
    expect(html).toContain('#111317')
    expect(html).toContain('端口被占用 &lt;bad&gt;&amp;&quot;err&quot;')
    expect(html).toContain('C:\\qa\\xuanshu\\logs\\desktop.log')
    expect(html).toContain('已停止重试')
    expect(html).toContain('重新启动服务')
    expect(html).toContain('退出玄枢')
    expect(html).toContain('window.xuanshuDesktop')
    expect(html).toContain('retryServer')
    expect(html).toContain('quitApp')
    expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1|localhost)/i)
    expect(html).toMatch(/Content-Security-Policy/i)

    const startingHtml = renderStatusPageHtml({ phase: 'starting' })
    expect(startingHtml).toContain('正在启动')

    const restartingHtml = renderStatusPageHtml({ phase: 'restarting', attempt: 2, maxAttempts: 5, nextRetryMs: 1000 })
    expect(restartingHtml).toContain('2 / 5')
    expect(restartingHtml).toContain('重试')

    const url = buildStatusPageUrl({ phase: 'failed', detail: 'oops' })
    expect(url.startsWith('data:text/html;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(url.slice('data:text/html;charset=utf-8,'.length))).toContain('oops')
  })
})

describe('tray', () => {
  it('构建包含打开玄枢、今日、问事与退出玄枢的托盘菜单并支持双击恢复', () => {
    const events = []
    const menuCalls = []
    class FakeTray {
      constructor(icon) {
        this.icon = icon
        this.handlers = new Map()
        this.tooltip = ''
        this.contextMenu = null
        this.destroyed = false
      }
      setToolTip(t) { this.tooltip = t }
      setContextMenu(m) { this.contextMenu = m }
      on(ev, fn) { this.handlers.set(ev, fn) }
      destroy() { this.destroyed = true }
    }
    const FakeMenu = {
      buildFromTemplate(template) {
        menuCalls.push(template)
        return { template }
      },
    }
    const fakeIcon = { isEmpty: () => false, kind: 'png' }
    const fakeNativeImage = {
      createFromBuffer: vi.fn((buf) => {
        expect(Buffer.isBuffer(buf)).toBe(true)
        expect(buf.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
        return fakeIcon
      }),
      createFromDataURL: vi.fn(() => fakeIcon),
      createEmpty: vi.fn(() => ({ isEmpty: () => true, kind: 'empty' })),
    }

    const ctrl = createDesktopTray({
      Tray: FakeTray,
      Menu: FakeMenu,
      nativeImage: fakeNativeImage,
      onOpenApp: () => events.push('open'),
      onNavigate: (route) => events.push(`nav:${route}`),
      onQuit: () => events.push('quit'),
    })

    const tpl = buildTrayMenuTemplate({
      onOpenApp: () => events.push('open'),
      onNavigate: (route) => events.push(`nav:${route}`),
      onQuit: () => events.push('quit'),
    })
    expect(tpl.filter((item) => item.label).map((item) => item.label)).toEqual([
      '打开玄枢',
      '今日',
      '问事',
      '退出玄枢',
    ])

    expect(ctrl.tray.tooltip).toBe('玄枢')
    expect(menuCalls).toHaveLength(1)
    const itemsByLabel = new Map(ctrl.tray.contextMenu.template.filter((i) => i.label).map((i) => [i.label, i]))
    itemsByLabel.get('打开玄枢').click()
    itemsByLabel.get('今日').click()
    itemsByLabel.get('问事').click()
    itemsByLabel.get('退出玄枢').click()
    ctrl.tray.handlers.get('double-click')()
    expect(events).toEqual(['open', 'nav:/', 'nav:/consult', 'quit', 'open'])

    ctrl.destroy()
    expect(ctrl.tray.destroyed).toBe(true)
  })

  it('图标回退：createFromBuffer 为空时回退 createFromDataURL，再回退 createEmpty', () => {
    const empty = { isEmpty: () => true, kind: 'empty' }
    const dataUrlIcon = { isEmpty: () => false, kind: 'dataurl' }
    const ni1 = {
      createFromBuffer: () => empty,
      createFromDataURL: () => dataUrlIcon,
      createEmpty: () => empty,
    }
    expect(createTrayIcon(ni1)).toBe(dataUrlIcon)

    const ni2 = {
      createFromBuffer: () => { throw new Error('boom') },
      createFromDataURL: () => empty,
      createEmpty: () => empty,
    }
    expect(createTrayIcon(ni2)).toBe(empty)
  })
})

describe('autostart', () => {
  it('读写 Windows 登录项并持久化状态以检测外部变更/防误判', () => {
    const dir = makeTempDir()
    const stateFile = join(dir, 'desktop-state.json')
    let openAtLogin = false
    const setCalls = []
    const app = {
      getLoginItemSettings: () => ({ openAtLogin }),
      setLoginItemSettings: (opts) => {
        setCalls.push(opts)
        openAtLogin = Boolean(opts.openAtLogin)
      },
    }

    const ctrl = createAutoStartController({ app, stateFile, execPath: 'C:\\XuanShu\\XuanShu.exe' })
    expect(ctrl.getAutoStart()).toMatchObject({ supported: true, enabled: false })

    const onRes = ctrl.setAutoStart(true)
    expect(onRes).toMatchObject({ supported: true, enabled: true })
    expect(setCalls[0]).toMatchObject({ openAtLogin: true, path: 'C:\\XuanShu\\XuanShu.exe' })
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).autoStart).toBe(true)

    // 模拟用户在 Windows 设置中手动关掉了自启
    openAtLogin = false
    expect(ctrl.getAutoStart()).toMatchObject({ supported: true, enabled: false, outOfSync: true })

    const offRes = ctrl.setAutoStart(false)
    expect(offRes).toMatchObject({ supported: true, enabled: false })
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).autoStart).toBe(false)

    // 非法参数硬拒
    expect(() => ctrl.setAutoStart('true')).toThrow(TypeError)
  })

  it('不支持登录项 API 时优雅返回 supported: false', () => {
    const dir = makeTempDir()
    const stateFile = join(dir, 'desktop-state.json')
    writeFileSync(stateFile, JSON.stringify({ autoStart: true }))
    const ctrl = createAutoStartController({ app: {}, stateFile })
    expect(ctrl.getAutoStart()).toMatchObject({ supported: false, enabled: false })
    expect(ctrl.setAutoStart(true)).toMatchObject({ supported: false, enabled: false })
  })
})

describe('preload.cjs minimal sandboxed bridge', () => {
  it('仅暴露最小白名单方法且绝不泄露 Node/Electron 对象，并严格校验路由与参数', async () => {
    const preloadPath = join(import.meta.dirname, '..', 'src', 'preload.cjs')
    const source = readFileSync(preloadPath, 'utf8')

    let exposedKey = null
    let exposedApi = null
    const invokeCalls = []
    const listeners = new Map()
    const fakeIpcRenderer = {
      invoke: (channel, ...args) => {
        invokeCalls.push({ channel, args })
        return Promise.resolve({ ok: true })
      },
      on: (channel, fn) => {
        const list = listeners.get(channel) || []
        list.push(fn)
        listeners.set(channel, list)
      },
      removeListener: (channel, fn) => {
        const list = listeners.get(channel) || []
        listeners.set(channel, list.filter((item) => item !== fn))
      },
    }
    const fakeContextBridge = {
      exposeInMainWorld: (key, api) => {
        exposedKey = key
        exposedApi = api
      },
    }

    // 模拟 sandboxed preload：require 只允许 'electron'
    const sandboxRequire = (id) => {
      if (id === 'electron') {
        return { contextBridge: fakeContextBridge, ipcRenderer: fakeIpcRenderer }
      }
      throw new Error(`sandboxed preload 不允许 require('${id}')`)
    }
    const ctx = vm.createContext({
      require: sandboxRequire,
      Object,
      Set,
      Promise,
      TypeError,
      console,
    })
    vm.runInContext(source, ctx, { filename: 'preload.cjs' })

    expect(exposedKey).toBe('xuanshuDesktop')
    expect(Object.isFrozen(exposedApi)).toBe(true)
    const keys = Object.keys(exposedApi).sort()
    expect(keys).toEqual([
      'getAutoStart',
      'getStatus',
      'navigate',
      'onNavigate',
      'onStatus',
      'quitApp',
      'retryServer',
      'setAutoStart',
    ])
    for (const forbidden of ['require', 'process', 'fs', 'ipcRenderer', 'electron', 'Buffer', 'shell']) {
      expect(exposedApi).not.toHaveProperty(forbidden)
    }

    await exposedApi.getStatus()
    await exposedApi.getAutoStart()
    await exposedApi.setAutoStart(true)
    await exposedApi.retryServer()
    await exposedApi.quitApp()
    await exposedApi.navigate('/consult')

    await expect(exposedApi.setAutoStart('yes')).rejects.toThrow(TypeError)
    await expect(exposedApi.navigate('/evil')).rejects.toThrow(TypeError)
    await expect(exposedApi.navigate('https://example.com')).rejects.toThrow(TypeError)

    expect(invokeCalls).toEqual([
      { channel: 'xuanshu:get-status', args: [] },
      { channel: 'xuanshu:get-autostart', args: [] },
      { channel: 'xuanshu:set-autostart', args: [true] },
      { channel: 'xuanshu:retry-server', args: [] },
      { channel: 'xuanshu:quit-app', args: [] },
      { channel: 'xuanshu:navigate', args: ['/consult'] },
    ])

    const seenRoutes = []
    const unsub = exposedApi.onNavigate((route) => seenRoutes.push(route))
    for (const fn of listeners.get('xuanshu:navigate') || []) {
      fn({}, '/')
      fn({}, '/evil')
      fn({}, '/settings')
    }
    unsub()
    for (const fn of listeners.get('xuanshu:navigate') || []) {
      fn({}, '/consult')
    }
    expect(seenRoutes).toEqual(['/', '/settings'])

    const realRequire = createRequire(import.meta.url)
    expect(typeof realRequire).toBe('function')
  })
})
