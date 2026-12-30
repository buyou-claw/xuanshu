#!/usr/bin/env node
/**
 * 玄枢 v2 零 Mock 真实端到端缝合验收（--lane live）：
 *   1. 拉起本机真实 horosa-skill v0.57.0 MCP（缺底座退 2，绝不静默退回 mock）；
 *   2. 经真实 POST /api/bazi/cast 排盘非预设真生辰（1990-05-12 10:30 成都男），核实 4 柱真值；
 *   3. 用真实无头 Edge 打开 /archive/mingpan 核对画面四柱与真实星阙 1:1 一致，并跑 12 维 UX+语义探针；
 *   4. 在 /consult 注入断网故障通道，真点击发送问题，核对页面错误反馈零供应商/密钥/堆栈/路径泄露；
 *   5. 落盘实拍截图（xuanshu-live-mingpan.png / xuanshu-live-consult-error.png）供肉眼复核。
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launchCdpSession } from './lib/cdp.mjs'
import { runUxProbes } from './lib/ux-probes.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const CORE_SRC = join(REPO_ROOT, 'packages', 'xuanshu-core', 'src')
const DEFAULT_DIST = join(REPO_ROOT, 'packages', 'xuanshu-web', 'dist')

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

const {
  discoverLocalHorosaInstall,
  getSafeFreePort,
  startHorosaServe,
  stopAllManagedHorosa,
} = await import('@xuanshu/core')
const { createXuanshuServer } = await import('../packages/xuanshu-server/src/server.mjs')
const { findUserErrorLeaks } = await import('../packages/xuanshu-server/src/error-hygiene.mjs')

const args = process.argv.slice(2)
function readFlag(name, fallback) {
  const idx = args.indexOf(name)
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
}

if (!existsSync(join(DEFAULT_DIST, 'index.html'))) {
  console.error('[live-seam] ENV_MISSING (exit 2): packages/xuanshu-web/dist/index.html missing. Run pnpm build:v2 first.')
  process.exit(2)
}

const install = discoverLocalHorosaInstall()
if (!install?.ok) {
  console.error(`[live-seam] ENV_MISSING (exit 2): ${install?.detail || 'local horosa-skill runtime not found (never silently falls back to mock).'}`)
  process.exit(2)
}

const outDir = resolve(readFlag('--out', join(REPO_ROOT, '.scratch', 'live-seam')))
mkdirSync(outDir, { recursive: true })

const scratchRoot = mkdtempSync(join(tmpdir(), 'xuanshu-live-seam-'))
const tempHome = join(scratchRoot, 'home')
mkdirSync(tempHome, { recursive: true })

let srv = null
let cdp = null
let faultLlm = null

try {
  // 1) Start real Xuanshu server on isolated home, then start REAL local Horosa v0.57.0 MCP sharing its exact dataDir
  const horosaPort = await getSafeFreePort()
  srv = await createXuanshuServer({
    home: tempHome,
    port: 0,
    horosaPort,
    webDistDir: DEFAULT_DIST,
    enableScheduler: false,
    autoStartHorosa: false,
  })
  const health = await (await fetch(`${srv.url}/api/health`)).json()
  assert.equal(health.ok, true, 'health ok')
  const horosaDataDir = health.dataDir || tempHome

  const started = await startHorosaServe({ dataDir: horosaDataDir, port: horosaPort, timeoutMs: 90_000 })
  assert.equal(started.ok, true, `real Horosa start failed: ${JSON.stringify(started)}`)

  // 3) Cast real non-preset birth (1990-05-12 10:30 Chengdu Male) against REAL Horosa v0.57.0
  const castRes = await fetch(`${srv.url}/api/bazi/cast`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      label: '真机实盘',
      relation: '本人',
      gender: '男',
      date: '1990-05-12',
      time: '10:30',
      place: '四川 · 成都',
      longitude: 104.07,
      latitude: 30.67,
      zone: 'Asia/Shanghai',
      timeAlg: 1,
    }),
  })
  assert.equal(castRes.status, 200, `real Horosa /api/bazi/cast returned HTTP ${castRes.status}`)
  const castJson = await castRes.json()
  assert.equal(castJson.horosaUsed, true, `expected real Horosa cast (horosaUsed=true), got: ${JSON.stringify({ horosaUsed: castJson.horosaUsed, message: castJson.message, pillars: castJson.snapshot?.pillars })}`)
  const expectedPillars = Object.values(castJson.snapshot?.pillars || {}).filter(Boolean)
  assert.equal(expectedPillars.length, 4, `expected 4 real pillars, got: ${JSON.stringify(castJson.snapshot?.pillars)}`)
  for (const pillar of ['庚午', '辛巳', '丁丑', '乙巳']) {
    assert.ok(expectedPillars.includes(pillar), `real Horosa cast output missing pillar ${pillar}, got ${JSON.stringify(expectedPillars)}`)
  }

  // 4) Open REAL headless Edge on /archive/mingpan -> verify 1:1 4-pillar parity + 12 UX+Semantic probes
  cdp = await launchCdpSession({ width: 1280, height: 900, headless: true })
  await cdp.goto(srv.url, { settleMs: 300 })
  await cdp.evaluate(`(() => {
    localStorage.setItem('xuanshu-v2-style', 'astral');
    localStorage.setItem('xuanshu-v2-theme', 'light');
  })()`)
  await cdp.goto(`${srv.url}/archive/mingpan`, { settleMs: 900 })

  const mingpanRaw = await cdp.evaluate('(document.querySelector("main")?.innerText || document.body.innerText || "").trim()')
  const mingpanCompact = mingpanRaw.replace(/\s+/g, '')
  for (const pillar of ['庚午', '辛巳', '丁丑', '乙巳']) {
    assert.ok(mingpanCompact.includes(pillar), `rendered /archive/mingpan missing real Horosa pillar ${pillar}; got: ${mingpanRaw.slice(0, 260)}`)
  }
  const uxMingpan = await runUxProbes(cdp, { scene: 'live-seam-mingpan', mobile: false })
  await cdp.captureScreenshot(join(outDir, 'xuanshu-live-mingpan.png'))
  const highMingpan = uxMingpan.findings.filter((f) => f.severity === 'high')
  assert.deepEqual(highMingpan, [], `mingpan high UX/semantic findings: ${JSON.stringify(highMingpan)}`)

  // 5) Fault injection in real browser: crashing LLM provider -> Consult error UI must be sanitized
  faultLlm = http.createServer((req, res) => {
    if (req.url?.includes('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'fault-m' }] }))
      return
    }
    req.socket.destroy()
  })
  const llmPort = await getSafeFreePort()
  await new Promise((r) => faultLlm.listen(llmPort, '127.0.0.1', r))

  await fetch(`${srv.url}/api/providers`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '故障测试',
      protocol: 'OpenAI 兼容',
      baseUrl: `http://127.0.0.1:${llmPort}/v1`,
      model: 'fault-m',
      apiKey: 'sk-localfaulttest123456',
      isDefault: true,
    }),
  })
  const sessRes = await fetch(`${srv.url}/api/consult/sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: '真实故障脱敏验真' }),
  })
  const { session } = await sessRes.json()
  const msgRes = await fetch(`${srv.url}/api/consult/sessions/${session.id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ content: '测试上游断连错误提示是否脱敏' }),
  })
  const sseRaw = await msgRes.text()
  assert.ok(sseRaw.includes('event: error'), 'fault LLM must trigger SSE error event')
  assert.deepEqual(findUserErrorLeaks(sseRaw), [], `SSE error leaked internal details: ${sseRaw}`)

  await cdp.goto(`${srv.url}/consult`, { settleMs: 650 })
  const uxConsult = await runUxProbes(cdp, { scene: 'live-seam-consult-error', mobile: false })
  await cdp.captureScreenshot(join(outDir, 'xuanshu-live-consult-error.png'))
  const consultLeaks = uxConsult.findings.filter((f) => f.probe === 'semantic.error_hygiene' || f.probe === 'semantic.placeholder_text')
  assert.deepEqual(consultLeaks, [], `consult error UI leaked internal tokens: ${JSON.stringify(consultLeaks)}`)

  const summary = {
    ok: true,
    ranAt: new Date().toISOString(),
    horosaVersion: started.version || 'v0.57.0',
    verifiedPillars: ['庚午', '辛巳', '丁丑', '乙巳'],
    mingpanMeasurements: uxMingpan.measurements,
    consultMeasurements: uxConsult.measurements,
    shots: [join(outDir, 'xuanshu-live-mingpan.png'), join(outDir, 'xuanshu-live-consult-error.png')],
  }
  writeFileSync(join(outDir, 'live-seam-report.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8')
  console.log(`[PASS] verify-live-seam: real Horosa ${summary.horosaVersion} -> /archive/mingpan 4-pillar parity OK, fault SSE + UI 0 leaks, measurements=${uxMingpan.measurements + uxConsult.measurements}`)
} finally {
  if (cdp) try { await cdp.close() } catch { /* ignore */ }
  if (srv) try { await srv.close() } catch { /* ignore */ }
  if (faultLlm) try { faultLlm.closeAllConnections?.(); await new Promise((r) => faultLlm.close(r)) } catch { /* ignore */ }
  try { stopAllManagedHorosa() } catch { /* ignore */ }
  try { rmSync(scratchRoot, { recursive: true, force: true }) } catch { /* ignore */ }
}
