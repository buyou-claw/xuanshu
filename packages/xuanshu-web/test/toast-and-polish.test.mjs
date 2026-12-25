import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MAX_TOAST_STACK,
  enqueueToast,
  getToastDurationMs,
  getTopLevelRoute,
  pruneToastsForRoute,
} from '../src/components/ui/ToastProvider.tsx'
import { isRedundantBestOfIntro } from '../src/pages/ConsultPage.tsx'

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC_ROOT = join(WEB_ROOT, 'src')

function relativeLuminance(hex) {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrastRatio(fg, bg) {
  const l1 = relativeLuminance(fg)
  const l2 = relativeLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function extractThemeVars(css, theme) {
  const marker = theme === 'dark' ? ":root[data-theme='dark']" : ":root[data-theme='light']"
  const start = css.indexOf(marker)
  if (start === -1) throw new Error(`Missing theme block for ${theme}`)
  const blockStart = css.indexOf('{', start)
  const blockEnd = css.indexOf('}', blockStart)
  const block = css.slice(blockStart + 1, blockEnd)
  const vars = {}
  for (const match of block.matchAll(/(--xs-[a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[match[1]] = match[2]
  }
  return vars
}

describe('Toast stack, duration, and route-scoped cleanup (#104)', () => {
  it('caps stacked toasts at MAX_TOAST_STACK (2) and deduplicates identical notices', () => {
    expect(MAX_TOAST_STACK).toBe(2)

    let list = []
    list = enqueueToast(list, { id: 1, tone: 'info', title: '提示 1', routeKey: 'settings' })
    list = enqueueToast(list, { id: 2, tone: 'info', title: '提示 2', routeKey: 'settings' })
    list = enqueueToast(list, { id: 3, tone: 'success', title: '提示 3', routeKey: 'settings' })
    list = enqueueToast(list, { id: 4, tone: 'warning', title: '提示 4', routeKey: 'settings' })
    expect(list.map((t) => t.id)).toEqual([3, 4])

    // Duplicate message replaces older identical entry without evicting the unrelated toast
    list = enqueueToast(list, { id: 5, tone: 'warning', title: '提示 4', routeKey: 'settings' })
    expect(list.map((t) => t.id)).toEqual([3, 5])
  })

  it('computes top-level route keys and clears unrelated toasts on top-level navigation', () => {
    expect(getTopLevelRoute('/')).toBe('today')
    expect(getTopLevelRoute('/archive/pu')).toBe('archive')
    expect(getTopLevelRoute('/archive/digao')).toBe('archive')
    expect(getTopLevelRoute('/settings/models')).toBe('settings')
    expect(getTopLevelRoute('/settings/scan')).toBe('settings')
    expect(getTopLevelRoute('/consult')).toBe('consult')
    expect(getTopLevelRoute('/cang')).toBe('cang')
    expect(getTopLevelRoute('/workshop')).toBe('workshop')

    const toasts = [
      { id: 1, tone: 'success', title: '已保存密钥', routeKey: 'settings' },
      { id: 2, tone: 'info', title: '已导出配方', routeKey: 'workshop', persistAcrossRoutes: true },
    ]

    // Sub-tab switch within settings keeps settings toast
    expect(pruneToastsForRoute(toasts, 'settings').map((t) => t.id)).toEqual([1, 2])
    // Switching to cang clears settings toast, preserves persistent toast
    expect(pruneToastsForRoute(toasts, 'cang').map((t) => t.id)).toEqual([2])
  })

  it('assigns longer auto-dismiss durations to warning, danger, and actionable toasts', () => {
    expect(getToastDurationMs('info', false)).toBe(3200)
    expect(getToastDurationMs('success', false)).toBe(3200)
    expect(getToastDurationMs('warning', false)).toBe(4500)
    expect(getToastDurationMs('danger', false)).toBe(6000)
    expect(getToastDurationMs('success', true)).toBeGreaterThanOrEqual(6000)
    expect(getToastDurationMs('info', true)).toBeGreaterThanOrEqual(6000)
  })
})

describe('BestOf intro deduplication and TodayPage copy (#104)', () => {
  it('detects backend-generated BestOf intro copy so decided/open rounds omit redundant prose', () => {
    expect(
      isRedundantBestOfIntro('已发起 **多 AI 合参（2 路并列）**，各路独立作答且不带工具。请审阅后由你拍板「采用 / 合并 / 否决」。'),
    ).toBe(true)
    expect(isRedundantBestOfIntro('已发起 多 AI 合参（3 路并列），各路独立作答且不带工具。')).toBe(true)
    expect(isRedundantBestOfIntro('稳健视角建议：先收口已验证任务，再考虑新合作。')).toBe(false)
    expect(isRedundantBestOfIntro('')).toBe(false)
  })

  it('removes leftover prototype error demo copy from TodayPage', () => {
    const todaySource = readFileSync(join(SRC_ROOT, 'pages', 'TodayPage.tsx'), 'utf8')
    expect(todaySource).not.toContain('原型错误态演示')
  })
})

describe('Design tokens contrast and reduced-motion (#104)', () => {
  it('meets WCAG AA (>= 4.5:1) for light and dark text tokens against app, sidebar, and surface backgrounds', () => {
    const css = readFileSync(join(SRC_ROOT, 'styles', 'tokens.css'), 'utf8')
    for (const theme of ['light', 'dark']) {
      const vars = extractThemeVars(css, theme)
      for (const fgKey of ['--xs-text-primary', '--xs-text-secondary', '--xs-text-tertiary', '--xs-text-muted']) {
        for (const bgKey of ['--xs-bg-app', '--xs-bg-sidebar', '--xs-bg-surface']) {
          const ratio = contrastRatio(vars[fgKey], vars[bgKey])
          expect(ratio, `${theme} ${fgKey} (${vars[fgKey]}) on ${bgKey} (${vars[bgKey]})`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('disables animations and transitions globally under prefers-reduced-motion: reduce', () => {
    const css = readFileSync(join(SRC_ROOT, 'styles', 'tokens.css'), 'utf8')
    const rmIdx = css.indexOf('@media (prefers-reduced-motion: reduce)')
    expect(rmIdx).toBeGreaterThan(-1)
    const rmBlock = css.slice(rmIdx, css.indexOf('\n\n', rmIdx) === -1 ? css.length : css.indexOf('\n\n', rmIdx))
    expect(rmBlock).toContain('animation-duration: 0.01ms !important')
    expect(rmBlock).toContain('transition-duration: 0.01ms !important')
  })
})
