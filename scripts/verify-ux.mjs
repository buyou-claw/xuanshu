#!/usr/bin/env node
/**
 * 玄枢 v2 零 Playwright 依赖定量 UX 体检门禁（Node 24 + 系统 Edge CDP）。
 *
 * 覆盖：
 *   1. 2×2 双视觉风格（astral / paper × light / dark）× 双视口（1280×900 / 1024×768）× 核心页面 9 项定量探针；
 *   2. prefers-reduced-motion: reduce 实机停绘粒子与禁动画校验；
 *   3. 9 项活体 DOM 变异金丝雀单向抓红自证；
 *   4. 严格基线棘轮比对（tests/ux-baselines/xuanshu-web.json）+ 落盘 2×2 实拍截图与 ux-report.json。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launchCdpSession } from './lib/cdp.mjs'
import { CANARY_MUTATIONS, compareAgainstBaseline, runCanarySuite, runUxProbes } from './lib/ux-probes.mjs'
import { startMockHorosaMcp } from '../.agents/skills/verify-xuanshu-v2/scripts/lib/mock-mcp.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const CORE_SRC = join(REPO_ROOT, 'packages', 'xuanshu-core', 'src')
const DEFAULT_DIST = join(REPO_ROOT, 'packages', 'xuanshu-web', 'dist')
const BASELINE_PATH = join(REPO_ROOT, 'tests', 'ux-baselines', 'xuanshu-web.json')

const SPECIFIER_MAP = {
  '@xuanshu/core': pathToFileURL(join(CORE_SRC, 'index.mjs')).href,
  '@xuanshu/core/home': pathToFileURL(join(CORE_SRC, 'home.mjs')).href,
  '@xuanshu/core/db': pathToFileURL(join(CORE_SRC, 'db.mjs')).href,
  '@xuanshu/core/constants': pathToFileURL(join(CORE_SRC, 'constants.mjs')).href,
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(SPECIFIER_MAP, specifier)) {
      return { url: SPECIFIER_MAP[specifier], shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const { addSuijiEntry, openXuanshuDb } = await import('@xuanshu/core')
const { createXuanshuServer } = await import('../packages/xuanshu-server/src/server.mjs')

const args = process.argv.slice(2)
function readFlag(name, fallback) {
  const idx = args.indexOf(name)
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
}

if (!existsSync(join(DEFAULT_DIST, 'index.html'))) {
  console.error('[FAIL] packages/xuanshu-web/dist/index.html missing. Run `pnpm build:v2` first.')
  process.exit(1)
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const outDir = resolve(readFlag('--out', join(REPO_ROOT, 'ux-reports', `verify-ux-${stamp}`)))
const screensDir = join(outDir, 'screens')
mkdirSync(screensDir, { recursive: true })

const scratchRoot = mkdtempSync(join(tmpdir(), 'xuanshu-ux-'))
const tempHome = join(scratchRoot, 'home')
const sampleCangFile = join(scratchRoot, 'ux-cang-note.txt')
mkdirSync(tempHome, { recursive: true })
writeFileSync(sampleCangFile, 'ux test cang target\n', 'utf8')

const baseline = existsSync(BASELINE_PATH)
  ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
  : { allowedFindings: [] }

let mockMcp = null
let srv = null
let cdp = null

const report = {
  startedAt: new Date().toISOString(),
  outDir,
  scenes: [],
  reducedMotion: null,
  canaries: [],
  totalMeasurements: 0,
  unexpectedFindings: [],
  staleBaselineKeys: [],
  consoleErrors: [],
  pageErrors: [],
  ok: false,
}

async function seedRealisticData(baseUrl, dbPath) {
  // 1. Cast self + partner bazi snapshots via mock MCP
  const cast1 = await fetch(`${baseUrl}/api/bazi/cast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      label: '本人',
      relation: '本人',
      gender: '女',
      date: '1998-11-23',
      time: '14:25',
      place: '湖北 · 武汉',
      longitude: 114.3055,
      latitude: 30.5928,
      zone: 'Asia/Shanghai',
      timeAlg: 1,
    }),
  })
  assert.equal(cast1.status, 200, `seed self bazi succeeded (${cast1.status})`)

  const cast2 = await fetch(`${baseUrl}/api/bazi/cast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      isNew: true,
      label: '伴侣',
      relation: '伴侣',
      gender: '男',
      date: '1995-03-09',
      time: '08:15',
      place: '浙江 · 杭州',
      longitude: 120.1551,
      latitude: 30.2741,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
    }),
  })
  assert.equal(cast2.status, 200, `seed partner bazi succeeded (${cast2.status})`)

  // Switch back to self
  await fetch(`${baseUrl}/api/bazi/profiles/switch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 'self' }),
  })

  // 2. Seed a user Pu + a Cang pointer + a Consult session + Suiji entry
  await fetch(`${baseUrl}/api/pu`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: '长期复利原则',
      level: 'base',
      description: '用于定量 UX 检查的示例个人谱',
      summary: '重大决定落书面，先收口再扩张。',
      body: '## 原则\n\n- 先收口已验证事项\n- 重大决定书面确认',
    }),
  })

  await fetch(`${baseUrl}/api/cang`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '示例本地指针',
      path: sampleCangFile,
      tags: ['参考'],
      note: '仅本地验证',
    }),
  })

  await fetch(`${baseUrl}/api/consult/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '季度节奏复盘与决策' }),
  })

  const handle = openXuanshuDb({ dbPath })
  try {
    addSuijiEntry(handle.db, {
      profileId: 'self',
      entryDate: '2026-12-25',
      content: '今天推进了自动化测试框架升级，状态清晰。',
      tags: ['复盘'],
    })
  } finally {
    handle.close()
  }
}

try {
  mockMcp = await startMockHorosaMcp()
  srv = await createXuanshuServer({
    home: tempHome,
    port: 0,
    horosaPort: mockMcp.port,
    webDistDir: DEFAULT_DIST,
    enableScheduler: false,
    autoStartHorosa: false,
  })
  const health = await (await fetch(`${srv.url}/api/health`)).json()
  assert.equal(health.ok, true, 'health ok')
  assert.ok(health.schemaVersion >= 5, `schemaVersion >= 5 (got ${health.schemaVersion})`)

  await seedRealisticData(srv.url, health.dbPath)

  cdp = await launchCdpSession({ width: 1280, height: 900, headless: true })

  const matrix = [
    { name: '1280x900-astral-light-today', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/', shot: true },
    { name: '1280x900-astral-light-consult', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/consult', shot: false },
    { name: '1280x900-astral-light-mingpan', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/archive/mingpan', shot: true },
    { name: '1280x900-astral-light-pu', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/archive/pu', shot: false },
    { name: '1280x900-astral-light-cang', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/cang', shot: false },
    { name: '1280x900-astral-light-appearance', w: 1280, h: 900, style: 'astral', theme: 'light', path: '/settings/appearance', shot: false },
    { name: '1280x900-astral-dark-today', w: 1280, h: 900, style: 'astral', theme: 'dark', path: '/', shot: true },
    { name: '1280x900-astral-dark-mingpan', w: 1280, h: 900, style: 'astral', theme: 'dark', path: '/archive/mingpan', shot: false },
    { name: '1280x900-paper-light-today', w: 1280, h: 900, style: 'paper', theme: 'light', path: '/', shot: true },
    { name: '1280x900-paper-light-mingpan', w: 1280, h: 900, style: 'paper', theme: 'light', path: '/archive/mingpan', shot: false },
    { name: '1280x900-paper-dark-today', w: 1280, h: 900, style: 'paper', theme: 'dark', path: '/', shot: true },
    { name: '1280x900-paper-dark-consult', w: 1280, h: 900, style: 'paper', theme: 'dark', path: '/consult', shot: false },
    { name: '1024x768-astral-light-today', w: 1024, h: 768, style: 'astral', theme: 'light', path: '/', shot: true },
    { name: '1024x768-astral-light-consult', w: 1024, h: 768, style: 'astral', theme: 'light', path: '/consult', shot: false },
    { name: '1024x768-astral-light-mingpan', w: 1024, h: 768, style: 'astral', theme: 'light', path: '/archive/mingpan', shot: false },
    { name: '1024x768-astral-light-models', w: 1024, h: 768, style: 'astral', theme: 'light', path: '/settings/models', shot: false },
  ]

  // Prime localStorage on origin first
  await cdp.goto(srv.url, { settleMs: 350 })

  for (const item of matrix) {
    await cdp.setViewport(item.w, item.h)
    await cdp.evaluate(`(() => {
      localStorage.setItem('xuanshu-v2-style', ${JSON.stringify(item.style)});
      localStorage.setItem('xuanshu-v2-theme', ${JSON.stringify(item.theme)});
    })()`)
    await cdp.goto(`${srv.url}${item.path}`, { settleMs: 450 })
    const res = await runUxProbes(cdp, { scene: item.name, mobile: false })
    assert.equal(res.style, item.style, `${item.name} applied style=${item.style}`)
    assert.equal(res.theme, item.theme, `${item.name} applied theme=${item.theme}`)
    report.scenes.push(res)
    report.totalMeasurements += res.measurements
    if (item.shot) {
      await cdp.captureScreenshot(join(screensDir, `${item.name}.png`))
    }
    console.log(`[UX] ${item.name} — measurements=${res.measurements}, findings=${res.findings.length}`)
    for (const f of res.findings) {
      console.log(`     - [${f.probe}] (${f.severity}) ${f.target}: ${f.detail}`)
    }
  }

  // Phase B: prefers-reduced-motion: reduce check on astral/light (static single frame, zero animation drift)
  await cdp.setViewport(1280, 900)
  await cdp.evaluate(`(() => {
    localStorage.setItem('xuanshu-v2-style', 'astral');
    localStorage.setItem('xuanshu-v2-theme', 'light');
  })()`)
  await cdp.setReducedMotion(true)
  await cdp.goto(`${srv.url}/`, { settleMs: 350 })
  const rmCheck = await cdp.evaluate(`(async () => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canvas = document.querySelector('canvas[data-particle-preset]');
    const snap1 = canvas ? canvas.toDataURL() : null;
    await new Promise((r) => setTimeout(r, 320));
    const snap2 = canvas ? canvas.toDataURL() : null;
    const orbit = document.querySelector('.xs-orbit-slow');
    const orbitAnim = orbit ? window.getComputedStyle(orbit).animationName : 'none';
    return {
      prefersReduced,
      hasCanvas: Boolean(canvas),
      canvasStatic: snap1 === snap2,
      orbitAnim,
    };
  })()`)
  await cdp.setReducedMotion(false)
  report.reducedMotion = rmCheck
  assert.equal(rmCheck.prefersReduced, true, 'CDP emulated prefers-reduced-motion: reduce')
  assert.equal(rmCheck.canvasStatic, true, 'SpiritParticles stays completely static under prefers-reduced-motion: reduce')
  assert.equal(rmCheck.orbitAnim, 'none', 'astral orbit CSS animation disabled under prefers-reduced-motion: reduce')
  console.log(`[PASS] reduced-motion — prefersReduced=${rmCheck.prefersReduced}, canvasStatic=${rmCheck.canvasStatic}, orbitAnim=${rmCheck.orbitAnim}`)

  // Phase C: 9 live DOM canary mutations
  await cdp.goto(`${srv.url}/`, { settleMs: 350 })
  report.canaries = await runCanarySuite(cdp)
  const caughtCount = report.canaries.filter((c) => c.caught).length
  console.log(`[CANARY] caught ${caughtCount}/${CANARY_MUTATIONS.length}`)
  for (const c of report.canaries) {
    if (!c.caught) console.error(`  [FAIL] canary missed: ${c.probe}`)
  }
  assert.equal(caughtCount, CANARY_MUTATIONS.length, `expected all ${CANARY_MUTATIONS.length} canaries caught (got ${caughtCount})`)

  // Baseline comparison
  const cmp = compareAgainstBaseline(report.scenes, baseline)
  report.unexpectedFindings = cmp.unexpected
  report.staleBaselineKeys = cmp.staleBaselineKeys
  report.consoleErrors = [...cdp.consoleErrors]
  report.pageErrors = [...cdp.pageErrors]

  assert.equal(report.consoleErrors.length, 0, `unexpected console errors: ${report.consoleErrors.join('; ')}`)
  assert.equal(report.pageErrors.length, 0, `unexpected page errors: ${report.pageErrors.join('; ')}`)
  assert.equal(cmp.ok, true, `UX probes reported ${cmp.unexpected.length} unexpected findings`)

  report.ok = true
  console.log(`[PASS] verify-ux: ${report.scenes.length} scenes, ${report.totalMeasurements} measurements, 0 unexpected findings, ${caughtCount}/${CANARY_MUTATIONS.length} canaries caught`)
} catch (err) {
  report.error = err instanceof Error ? err.message : String(err)
  console.error(`[FAIL] verify-ux — ${report.error}`)
  process.exitCode = 1
} finally {
  if (cdp) await cdp.close().catch(() => {})
  if (srv) await srv.close().catch(() => {})
  if (mockMcp) await mockMcp.close().catch(() => {})
  rmSync(scratchRoot, { recursive: true, force: true })
  report.finishedAt = new Date().toISOString()
  writeFileSync(join(outDir, 'ux-report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  console.log(`UX Report saved: ${join(outDir, 'ux-report.json')}`)
}
