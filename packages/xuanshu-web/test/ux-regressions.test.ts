import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createSessionStreamRegistry } from '../src/lib/session-streams'
import { formatManualCoordLabel } from '../src/lib/format'

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC_ROOT = join(WEB_ROOT, 'src')

describe('Per-session streaming isolation registry', () => {
  it('isolates streaming state and AbortController per session without cross-session clobber', () => {
    const reg = createSessionStreamRegistry()
    const ctrlA = reg.start('sess-a')
    expect(reg.isStreaming('sess-a')).toBe(true)
    expect(reg.isStreaming('sess-b')).toBe(false)

    // Stopping idle session B must not abort session A
    expect(reg.stop('sess-b')).toBe(false)
    expect(ctrlA.signal.aborted).toBe(false)
    expect(reg.isStreaming('sess-a')).toBe(true)

    // Starting session B does not overwrite or abort session A
    const ctrlB = reg.start('sess-b')
    expect(reg.isStreaming('sess-a')).toBe(true)
    expect(reg.isStreaming('sess-b')).toBe(true)
    expect(ctrlA.signal.aborted).toBe(false)

    // Stopping session A aborts only session A; session B keeps streaming
    expect(reg.stop('sess-a')).toBe(true)
    expect(ctrlA.signal.aborted).toBe(true)
    expect(ctrlB.signal.aborted).toBe(false)
    expect(reg.isStreaming('sess-a')).toBe(false)
    expect(reg.isStreaming('sess-b')).toBe(true)

    // Finishing stale ctrlA after a new stream started on sess-a must not clear the new stream
    const ctrlA2 = reg.start('sess-a')
    reg.finish('sess-a', ctrlA)
    expect(reg.isStreaming('sess-a')).toBe(true)
    reg.finish('sess-a', ctrlA2)
    expect(reg.isStreaming('sess-a')).toBe(false)
    reg.finish('sess-b', ctrlB)
    expect(reg.isStreaming('sess-b')).toBe(false)
  })
})

describe('Manual coordinate hemisphere formatting', () => {
  it('formats positive and negative longitude/latitude with accurate E/W and N/S labels', () => {
    expect(formatManualCoordLabel(104.0668, 30.5728)).toBe('104.07°E, 30.57°N')
    expect(formatManualCoordLabel(-118.2437, 34.0522)).toBe('118.24°W, 34.05°N')
    expect(formatManualCoordLabel(-74.006, -33.8688)).toBe('74.01°W, 33.87°S')
    expect(formatManualCoordLabel(151.2093, -33.8688)).toBe('151.21°E, 33.87°S')
  })

  it('uses formatManualCoordLabel in BaziWizardModal Step 3 preview without hardcoded °E/°N', () => {
    const src = readFileSync(join(SRC_ROOT, 'components', 'overlays', 'BaziWizardModal.tsx'), 'utf8')
    expect(src).toContain('formatManualCoordLabel')
    expect(src).not.toContain('`${lon}°E, ${lat}°N`')
  })
})

describe('Overlay Escape stack, Ctrl+K dirty guard, hit target, and honest notices', () => {
  it('registers CommandPalette on shared useDialogEscape stack to prevent double-Escape leak', () => {
    const primSrc = readFileSync(join(SRC_ROOT, 'components', 'ui', 'primitives.tsx'), 'utf8')
    const palSrc = readFileSync(join(SRC_ROOT, 'components', 'shell', 'CommandPalette.tsx'), 'utf8')
    expect(primSrc).toContain('export function useDialogEscape')
    expect(primSrc).toContain('onCloseRef')
    expect(primSrc).not.toContain('}, [open, onClose])')
    expect(palSrc).toContain('useDialogEscape(open, onClose, 10)')
    expect(palSrc).not.toMatch(/if\s*\(\s*event\.key\s*===\s*['"]Escape['"]\s*\)/)
  })

  it('routes CommandPalette Pu switches through PuEditDrawer unsaved-dirty guard', () => {
    const appSrc = readFileSync(join(SRC_ROOT, 'App.tsx'), 'utf8')
    const storeSrc = readFileSync(join(SRC_ROOT, 'store', 'app-store.tsx'), 'utf8')
    expect(storeSrc).toContain('requestOpenPuEdit')
    expect(storeSrc).toContain('registerPuEditGuard')
    expect(appSrc).toContain('requestOpenPuEdit(pu.slug')
  })

  it('uses per-session streaming map and preserves loaded messages across refreshAll deep-link race', () => {
    const storeSrc = readFileSync(join(SRC_ROOT, 'store', 'app-store.tsx'), 'utf8')
    expect(storeSrc).toContain('createSessionStreamRegistry')
    expect(storeSrc).not.toContain('streamAbortRef')
    expect(storeSrc).toContain('activeSessionIdRef')
    expect(storeSrc).not.toContain('setSessions(list)')
  })

  it('enforces >=24px hit target on MingpanBoard profile delete buttons', () => {
    const mpSrc = readFileSync(join(SRC_ROOT, 'components', 'MingpanBoard.tsx'), 'utf8')
    const idx = mpSrc.indexOf('aria-label={`删除命盘 ${p.label}`}')
    expect(idx).toBeGreaterThan(-1)
    const snippet = mpSrc.slice(idx, idx + 260)
    expect(snippet).toContain('h-6 w-6')
  })

  it('surfaces digao fallback note in reading view and backup truncation warning in SettingsPage', () => {
    const archiveSrc = readFileSync(join(SRC_ROOT, 'pages', 'ArchivePage.tsx'), 'utf8')
    const settingsSrc = readFileSync(join(SRC_ROOT, 'pages', 'SettingsPage.tsx'), 'utf8')
    expect(archiveSrc).toContain('digaoNote')
    expect(settingsSrc).toContain('res.truncated')
  })
})
