import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB_ROOT = fileURLToPath(new URL('..', import.meta.url))
const SRC_ROOT = join(WEB_ROOT, 'src')

function collectFiles(dir) {
  const results = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const st = statSync(full)
    if (st.isDirectory()) {
      results.push(...collectFiles(full))
    } else {
      results.push(full)
    }
  }
  return results
}

const TOP_LEVEL_PAGES = [
  'TodayPage',
  'ConsultPage',
  'ArchivePage',
  'CangPage',
  'WorkshopPage',
  'SettingsPage',
]

const LAZY_OVERLAYS = [
  'MingpanDrawer',
  'BaziWizardModal',
  'TouchDetailDrawer',
  'MountDrawer',
  'SedimentModal',
  'PuEditDrawer',
  'PuCreateWizardModal',
  'CangRegisterDrawer',
]

describe('xuanshu-web production naming and route splitting (#103)', () => {
  it('contains no leftover prototype/mock paths or identifiers in src/', () => {
    const files = collectFiles(SRC_ROOT)
    const hits = []
    for (const file of files) {
      const rel = relative(SRC_ROOT, file).replace(/\\/g, '/')
      if (/prototype|mock/i.test(rel)) {
        hits.push(`filename: ${rel}`)
      }
      const content = readFileSync(file, 'utf8')
      const lines = content.split(/\r?\n/)
      lines.forEach((line, idx) => {
        if (/prototype|mock/i.test(line)) {
          hits.push(`${rel}:${idx + 1}: ${line.trim()}`)
        }
      })
    }
    expect(hits).toEqual([])
  })

  it('lazy-loads all six top-level pages and all eight overlays inside Suspense', () => {
    const appSource = readFileSync(join(SRC_ROOT, 'App.tsx'), 'utf8')

    expect(appSource).toMatch(/\blazy\s*\(/)
    expect(appSource).toMatch(/<Suspense\b/)

    for (const page of TOP_LEVEL_PAGES) {
      expect(appSource, `${page} must not be statically imported`).not.toMatch(
        new RegExp(`^import\\s+\\{[^}]*\\b${page}\\b[^}]*\\}\\s+from\\s+['"]\\.\\/pages\\/${page}['"]`, 'm'),
      )
      expect(appSource, `${page} must be dynamically imported`).toMatch(
        new RegExp(`import\\(['"]\\.\\/pages\\/${page}['"]\\)`),
      )
    }

    for (const overlay of LAZY_OVERLAYS) {
      expect(appSource, `${overlay} must not be statically imported`).not.toMatch(
        new RegExp(`^import\\s+\\{[^}]*\\b${overlay}\\b[^}]*\\}\\s+from\\s+['"]\\.\\/components\\/overlays\\/${overlay}['"]`, 'm'),
      )
      expect(appSource, `${overlay} must be dynamically imported`).toMatch(
        new RegExp(`import\\(['"]\\.\\/components\\/overlays\\/${overlay}['"]\\)`),
      )
    }
  })

  it('uses AppStoreProvider and useAppStore from store/app-store', () => {
    const appSource = readFileSync(join(SRC_ROOT, 'App.tsx'), 'utf8')
    const storeSource = readFileSync(join(SRC_ROOT, 'store', 'app-store.tsx'), 'utf8')

    expect(appSource).toMatch(/from\s+['"]\.\/store\/app-store['"]/)
    expect(appSource).toContain('<AppStoreProvider>')
    expect(storeSource).toContain('export function AppStoreProvider')
    expect(storeSource).toContain('export function useAppStore')
  })
})
