import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ALLOWED_DESKTOP_ROUTES,
  getDesktopBridge,
  subscribeDesktopNavigate,
} from '../src/desktop-bridge'

const originalWindow = (globalThis as { window?: unknown }).window

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window
  } else {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

describe('desktop-bridge', () => {
  it('普通浏览器模式无桌面桥接时安全返回 null 且不抛错', () => {
    delete (globalThis as { window?: unknown }).window
    expect(getDesktopBridge()).toBeNull()

    ;(globalThis as { window?: unknown }).window = {}
    expect(getDesktopBridge()).toBeNull()

    const navigated: string[] = []
    const unsub = subscribeDesktopNavigate((route) => navigated.push(route))
    unsub()
    expect(navigated).toEqual([])
  })

  it('桌面壳存在时安全返回桥接对象，并只转发白名单路由导航事件', async () => {
    let listener: ((route: string) => void) | null = null
    const unsubscribe = vi.fn()
    const bridge = {
      getStatus: vi.fn(async () => ({ phase: 'ready', attempt: 0, maxAttempts: 5 })),
      getAutoStart: vi.fn(async () => ({ supported: true, enabled: false })),
      setAutoStart: vi.fn(async (enabled: boolean) => ({ supported: true, enabled })),
      retryServer: vi.fn(async () => ({ ok: true, restarted: true })),
      quitApp: vi.fn(async () => ({ ok: true })),
      navigate: vi.fn(async () => ({ ok: true })),
      onNavigate: vi.fn((cb: (route: string) => void) => {
        listener = cb
        return unsubscribe
      }),
      onStatus: vi.fn(() => () => {}),
    }

    ;(globalThis as { window?: unknown }).window = { xuanshuDesktop: bridge }
    expect(getDesktopBridge()).toBe(bridge)
    expect(ALLOWED_DESKTOP_ROUTES).toEqual(['/', '/consult', '/archive', '/cang', '/workshop', '/settings'])

    const seen: string[] = []
    const off = subscribeDesktopNavigate((route) => seen.push(route))
    listener?.('/')
    listener?.('/consult')
    listener?.('/unknown-route')
    off()

    expect(seen).toEqual(['/', '/consult'])
    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('不完整的 window.xuanshuDesktop 对象会被视作不可用返回 null', () => {
    ;(globalThis as { window?: unknown }).window = { xuanshuDesktop: { getStatus: () => null } }
    expect(getDesktopBridge()).toBeNull()
  })

  it('ALLOWED_DESKTOP_ROUTES 与 desktop-main.mjs / preload.cjs 跨包完全一致，App.tsx 与 SettingsPage 正确接线', () => {
    const srcRoot = join(import.meta.dirname, '..', 'src')
    const desktopSrcRoot = join(import.meta.dirname, '..', '..', 'xuanshu-desktop', 'src')
    const appSource = readFileSync(join(srcRoot, 'App.tsx'), 'utf8')
    const settingsSource = readFileSync(join(srcRoot, 'pages', 'SettingsPage.tsx'), 'utf8')
    const desktopMainSource = readFileSync(join(desktopSrcRoot, 'desktop-main.mjs'), 'utf8')
    const preloadSource = readFileSync(join(desktopSrcRoot, 'preload.cjs'), 'utf8')

    const extractQuotedList = (source: string, pattern: RegExp, label: string): string[] => {
      const match = pattern.exec(source)
      if (!match) throw new Error(`未在 ${label} 中找到路由白名单定义`)
      return [...match[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1])
    }
    const mainRoutes = extractQuotedList(
      desktopMainSource,
      /ALLOWED_DESKTOP_ROUTES\s*=\s*Object\.freeze\(\[([^\]]*)\]\)/,
      'desktop-main.mjs',
    )
    const preloadRoutes = extractQuotedList(
      preloadSource,
      /ALLOWED_ROUTES\s*=\s*new Set\(\[([^\]]*)\]\)/,
      'preload.cjs',
    )

    expect([...ALLOWED_DESKTOP_ROUTES]).toEqual(mainRoutes)
    expect([...ALLOWED_DESKTOP_ROUTES]).toEqual(preloadRoutes)

    expect(appSource).toContain('useDesktopNavigate(navigate)')
    expect(settingsSource).toContain('getDesktopBridge')
    expect(settingsSource).toContain("window.addEventListener('focus'")
    expect(settingsSource).toContain("window.removeEventListener('focus'")
    expect(settingsSource).toContain('开机自启动')
    expect(settingsSource).toContain('桌面壳安装后可启用')
  })
})
