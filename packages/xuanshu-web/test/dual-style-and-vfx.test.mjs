import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getWuXingRelations } from '../src/components/vfx/WuXingStarMap.tsx'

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

function extractAstralVars(css, theme) {
  const marker = theme === 'dark'
    ? ":root[data-style='astral'][data-theme='dark']"
    : ":root[data-style='astral'][data-theme='light']"
  const start = css.indexOf(marker)
  if (start === -1) throw new Error(`Missing astral block for ${theme}`)
  const blockStart = css.indexOf('{', start)
  const blockEnd = css.indexOf('}', blockStart)
  const block = css.slice(blockStart + 1, blockEnd)
  const vars = {}
  for (const match of block.matchAll(/(--xs-[a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[match[1]] = match[2]
  }
  return vars
}

describe('Dual visual style (astral / paper) and Five-Elements VFX', () => {
  it('meets WCAG AA (>= 4.5:1) for astral light and dark text tokens against app, sidebar, and surface', () => {
    const css = readFileSync(join(SRC_ROOT, 'styles', 'skins.css'), 'utf8')
    for (const theme of ['light', 'dark']) {
      const vars = extractAstralVars(css, theme)
      for (const fgKey of ['--xs-text-primary', '--xs-text-secondary', '--xs-text-tertiary', '--xs-text-muted']) {
        for (const bgKey of ['--xs-bg-app', '--xs-bg-sidebar', '--xs-bg-surface']) {
          const ratio = contrastRatio(vars[fgKey], vars[bgKey])
          expect(ratio, `astral ${theme} ${fgKey} (${vars[fgKey]}) on ${bgKey} (${vars[bgKey]})`).toBeGreaterThanOrEqual(4.5)
        }
      }
    }
  })

  it('disables astral orbital, shimmer, dash, aura, and stamp animations under prefers-reduced-motion: reduce', () => {
    const css = readFileSync(join(SRC_ROOT, 'styles', 'skins.css'), 'utf8')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    const rmBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(rmBlock).toContain('.xs-orbit-slow')
    expect(rmBlock).toContain('.xs-dash-animate')
    expect(rmBlock).toContain('.xs-el-meter-fill::after')
    expect(rmBlock).toContain('.xs-stamp-seal')
    expect(rmBlock).toContain('animation: none !important')
  })

  it('computes mathematically exact Five-Elements sheng/ke relations for every element', () => {
    expect(getWuXingRelations('木')).toEqual({ shengMe: '水', meSheng: '火', keMe: '金', meKe: '土' })
    expect(getWuXingRelations('火')).toEqual({ shengMe: '木', meSheng: '土', keMe: '水', meKe: '金' })
    expect(getWuXingRelations('土')).toEqual({ shengMe: '火', meSheng: '金', keMe: '木', meKe: '水' })
    expect(getWuXingRelations('金')).toEqual({ shengMe: '土', meSheng: '水', keMe: '火', meKe: '木' })
    expect(getWuXingRelations('水')).toEqual({ shengMe: '金', meSheng: '木', keMe: '土', meKe: '火' })
  })

  it('defaults visualStyle to astral, persists xuanshu-v2-style, and keeps boosted lightweight particle counts', () => {
    const themeSrc = readFileSync(join(SRC_ROOT, 'theme.tsx'), 'utf8')
    const particlesSrc = readFileSync(join(SRC_ROOT, 'components', 'vfx', 'SpiritParticles.tsx'), 'utf8')
    expect(themeSrc).toContain("STYLE_STORAGE_KEY = 'xuanshu-v2-style'")
    expect(themeSrc).toContain("return 'astral'")
    expect(themeSrc).toContain("setAttribute('data-style', visualStyle)")
    expect(particlesSrc).toContain("if (visualStyle !== 'astral') return null")
    expect(particlesSrc).toContain("preset === 'today' ? 36 : 42")
    expect(particlesSrc).toContain("visibilitychange")
    expect(particlesSrc).toContain('prefers-reduced-motion: reduce')
  })
})
