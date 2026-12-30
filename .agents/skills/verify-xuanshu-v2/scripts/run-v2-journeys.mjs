#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { startMockHorosaMcp } from './lib/mock-mcp.mjs'
import { resolveRealLlmConfig, runRealLlmSmoke } from './lib/real-llm-smoke.mjs'
import { assertNoSecrets, readHorosaMcpToken, redactText, redactValue } from './lib/redact.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..', '..', '..')
const CORE_SRC = join(REPO_ROOT, 'packages', 'xuanshu-core', 'src')
const DEFAULT_DIST = join(REPO_ROOT, 'packages', 'xuanshu-web', 'dist')
const FALLBACK_PW_DIR = 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'

const SPECIFIER_MAP = {
  '@xuanshu/core': pathToFileURL(join(CORE_SRC, 'index.mjs')).href,
  '@xuanshu/core/home': pathToFileURL(join(CORE_SRC, 'home.mjs')).href,
  '@xuanshu/core/db': pathToFileURL(join(CORE_SRC, 'db.mjs')).href,
  '@xuanshu/core/constants': pathToFileURL(join(CORE_SRC, 'constants.mjs')).href,
}

// Always resolve @xuanshu/core* to this checkout/worktree's source (even in junctioned worktrees).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (Object.hasOwn(SPECIFIER_MAP, specifier)) {
      return { url: SPECIFIER_MAP[specifier], shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

const {
  addSuijiEntry,
  getSafeFreePort,
  isUnsafeBrowserPort,
  listenAvoidingUnsafePorts,
  openXuanshuDb,
} = await import('@xuanshu/core')
const { createDesktopNotifyServer } = await import('../../../../packages/xuanshu-desktop/src/notify-server.mjs')
const { createXuanshuServer } = await import('../../../../packages/xuanshu-server/src/server.mjs')

const JOURNEY_IDS = [
  'coldstart-bazi-and-edit',
  'model-config-key-isolation',
  'pu-create-edit-unsaved-delete',
  'cang-isolation-and-edge',
  'scan-shiji-digao-tombstone',
  'consult-reasoning-stream-and-errors',
  'horosa-tools-evidence-card',
  'synastry-compare-consult-and-delete-restart',
  'cang-mount-exclusion-and-sediment',
  'bestof-concurrent-fallback',
  'recipe-draft-export-mount',
  'toast-stack-occlusion-and-route-cleanup',
  'responsive-theme-overflow-and-aria',
  'lazy-chunks-routes-and-overlays',
  'hecan-suiji-and-command-palette',
  'dual-style-vfx-and-consult-abort',
  'touch-catchup-backup-restart',
]

const args = process.argv.slice(2)
if (args.includes('--list')) {
  for (const id of JOURNEY_IDS) console.log(id)
  process.exit(0)
}
if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Usage: node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs [options]',
    '',
    'Options:',
    '  --list                   List all 17 journey IDs and exit',
    '  --only <csv>             Run only matching journey IDs (comma-separated; prerequisites run automatically)',
    '  --skip-matrix            Skip 12-screenshot responsive matrix step',
    '  --out <dir>              Evidence output directory (default: ux-reports/verify-xuanshu-v2-<timestamp>)',
    '  --playwright-dir <dir>   Path to playwright package directory',
    '  --channel <name>         Browser channel override (default: msedge when installed)',
    '  --headed                 Launch browser with visible window',
    '  --with-real-horosa       Start real local horosa-skill v0.57.0 MCP instead of loopback mock MCP',
    '  --with-real-llm          Run minimal real-LLM smoke closed loop (fails loudly if config missing/invalid)',
    '  --llm-config <path>      Path to isolated JSON config for --with-real-llm (never ~/.dsh)',
    '  --help                   Show this help',
    '',
    'Real-LLM env vars (alternative to --llm-config):',
    '  XUANSHU_REAL_LLM_CONFIG    Path to isolated JSON config file',
    '  XUANSHU_REAL_LLM_BASE_URL  HTTP(S) endpoint base URL',
    '  XUANSHU_REAL_LLM_MODEL     Model identifier',
    '  XUANSHU_REAL_LLM_API_KEY   API key (optional only for protocol "本地服务")',
    '  XUANSHU_REAL_LLM_PROTOCOL  "OpenAI 兼容" (default) | "Anthropic 原生" | "本地服务"',
  ].join('\n'))
  process.exit(0)
}

function readFlag(name, fallback) {
  const idx = args.indexOf(name)
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
}

async function loadPlaywright() {
  const explicit = readFlag('--playwright-dir', process.env.XUANSHU_PLAYWRIGHT_DIR)
  const candidates = [explicit, FALLBACK_PW_DIR].filter(Boolean)
  try {
    return await import('playwright')
  } catch {
    for (const dir of candidates) {
      const entry = join(dir, 'index.mjs')
      if (existsSync(entry)) return await import(pathToFileURL(entry).href)
      const cjsEntry = join(dir, 'index.js')
      if (cjsEntry && existsSync(cjsEntry)) {
        const mod = await import(pathToFileURL(cjsEntry).href)
        return mod.default ?? mod
      }
    }
  }
  throw new Error('Playwright not found. Pass --playwright-dir <path> or set XUANSHU_PLAYWRIGHT_DIR.')
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

async function getFreePort(host = '127.0.0.1') {
  return getSafeFreePort(host)
}

function checkPortFree(port, host = '127.0.0.1') {
  return new Promise((resolvePort) => {
    const sock = net.createConnection({ port, host })
    sock.setTimeout(500)
    sock.once('connect', () => {
      sock.destroy()
      resolvePort(false)
    })
    sock.once('error', () => {
      sock.destroy()
      resolvePort(true)
    })
    sock.once('timeout', () => {
      sock.destroy()
      resolvePort(true)
    })
  })
}

function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

async function assertToastsDoNotOcclude(page, buttonLocator, label) {
  const toasts = page.locator('[data-toast-item="true"]')
  const toastCount = await toasts.count()
  const btnCount = await buttonLocator.count()
  let checkedPairs = 0
  for (let i = 0; i < toastCount; i += 1) {
    const tEl = toasts.nth(i)
    if (!(await tEl.isVisible().catch(() => false))) continue
    const tBox = await tEl.boundingBox()
    if (!tBox) continue
    for (let j = 0; j < btnCount; j += 1) {
      const bEl = buttonLocator.nth(j)
      if (!(await bEl.isVisible().catch(() => false))) continue
      const bBox = await bEl.boundingBox()
      if (!bBox) continue
      checkedPairs += 1
      assert.equal(
        rectsOverlap(tBox, bBox),
        false,
        `toast #${i + 1} overlaps primary button "${label}" (#${j + 1}): toast=${JSON.stringify(tBox)} btn=${JSON.stringify(bBox)}`,
      )
    }
  }
  return { toastCount, checkedPairs }
}

async function ensureTheme(page, targetTheme) {
  const current = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  if (current === targetTheme) return
  const toggleName = targetTheme === 'dark' ? '切换为深色模式' : '切换为浅色模式'
  await page.getByRole('button', { name: toggleName }).click()
  await page.waitForTimeout(200)
  const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'))
  assert.equal(after, targetTheme, `data-theme switched to ${targetTheme} (got ${after})`)
}

async function checkViewportLayout(page, label) {
  const metrics = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth
    const docScrollWidth = document.documentElement.scrollWidth
    const overflowContainers = []
    const scrollables = [...document.querySelectorAll('main > div, main section, header, nav')]
    for (const el of scrollables) {
      const style = window.getComputedStyle(el)
      if (style.overflowX === 'auto' || style.overflowX === 'scroll') continue
      if (el.scrollWidth > el.clientWidth + 2) {
        overflowContainers.push({
          tag: el.tagName.toLowerCase(),
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        })
      }
    }

    const clipped = []
    const targets = [...document.querySelectorAll('header button, nav button, main h1, main h2')]
    for (const el of targets) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) continue
      const style = window.getComputedStyle(el)
      if (style.visibility === 'hidden' || style.opacity === '0') continue
      const text = (el.textContent || '').trim().slice(0, 28)
      if (rect.right > vw + 2 || rect.left < -2) {
        clipped.push({ reason: 'viewport-x', text, left: Math.round(rect.left), right: Math.round(rect.right), vw })
      }
      if (el.tagName === 'BUTTON' && el.scrollHeight > el.clientHeight + 6) {
        clipped.push({ reason: 'button-y', text, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight })
      }
    }
    return { vw, docScrollWidth, overflowContainers, clipped }
  })

  assert.ok(
    metrics.docScrollWidth <= metrics.vw + 1,
    `[${label}] horizontal overflow detected: scrollWidth=${metrics.docScrollWidth} > clientWidth=${metrics.vw}`,
  )
  assert.equal(
    metrics.clipped.length,
    0,
    `[${label}] clipped/truncated header/nav/heading elements: ${JSON.stringify(metrics.clipped)}`,
  )
  return metrics
}

async function startMockReasoningLlm() {
  const capturedRequests = []
  let bestOfLaneSeen = 0
  const server = http.createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const rawBody = Buffer.concat(chunks).toString('utf8')
    let parsed = {}
    try {
      parsed = JSON.parse(rawBody || '{}')
    } catch {
      parsed = {}
    }
    const messages = Array.isArray(parsed.messages) ? parsed.messages : []
    const sys = String(messages[0]?.content || '')
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || ''
    const toolResults = messages.filter((m) => m.role === 'tool')
    capturedRequests.push({
      url: req.url,
      stream: Boolean(parsed.stream),
      maxTokens: parsed.max_tokens,
      toolsCount: Array.isArray(parsed.tools) ? parsed.tools.length : 0,
      toolResultsCount: toolResults.length,
      hasSynastrySystem: sys.includes('本次合盘对照依据'),
      sysHead: sys.slice(0, 60),
      lastUser: String(lastUser).slice(0, 120),
    })

    if (!parsed.stream) {
      if (lastUser.includes('[BESTOF-FAIL]') && sys.includes('视角')) {
        bestOfLaneSeen += 1
        if (bestOfLaneSeen === 2) {
          res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: { message: 'simulated lane 2 outage' } }))
          return
        }
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          choices: [{ message: { content: '稳健视角建议：先收口已验证任务，保留六个月现金缓冲，再启动新合作。' }, finish_reason: 'stop' }],
        }))
        return
      }
      if (lastUser.includes('[BESTOF-JUDGE]') && sys.includes('视角')) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({
          choices: [{ message: { content: '独立视角建议：重大承诺落书面，先完成确定事项再考虑扩张。' }, finish_reason: 'stop' }],
        }))
        return
      }
      if (sys.includes('合参判官')) {
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ choices: [{ message: { content: '非 JSON 判官输出，触发降级回落。' }, finish_reason: 'stop' }] }))
        return
      }
      let content = 'OK'
      if (sys.includes('个人谱整理')) {
        content = JSON.stringify({
          summary: '围绕长期复利与稳健节奏的工作原则。',
          body: '## 核心脉络\n\n- 优先收口确定事项\n- 重大承诺落书面',
        })
      } else if (sys.includes('长期沉淀') || sys.includes('Markdown 要点')) {
        content = '- 遇到高消耗周期优先保证睡眠与书面确认。\n- 先收口旧案，再启动新合作。'
      } else if (sys.includes('工作流配方助手')) {
        content = JSON.stringify({
          reply: '已按指令增加复核步骤，请查看右侧配方预览后自行判定是否导出。',
          skillMarkdown: '---\nname: verify-recipe\ndescription: 验证配方\n---\n\n## 步骤\n\n1. 梳理输入要点\n2. 执行人工复核步骤\n',
        })
      } else if (sys.includes('今天注意什么') || sys.includes('黄历流日骨架')) {
        content = '今日宜先收口旧事，重要约定尽量落书面，避免临时口头拍板。'
      } else if (sys.includes('个人底稿提炼')) {
        content = '当前正在推进本地工作区整理，并持续沉淀长期个人原则谱。'
      }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }))
      return
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    })
    const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`)

    if (lastUser.includes('[HOROSA-TOOL]')) {
      if (toolResults.length === 0) {
        send({
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: 'tc-search-1',
                type: 'function',
                function: { name: 'xuanshu_search_horosa_tools', arguments: JSON.stringify({ query: '黄历' }) },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        })
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      if (toolResults.length === 1) {
        send({
          choices: [{
            delta: {
              tool_calls: [{
                index: 0,
                id: 'tc-huangli-1',
                type: 'function',
                function: { name: 'horosa_cn_huangli', arguments: JSON.stringify({ date: '2026-12-25' }) },
              }],
            },
            finish_reason: 'tool_calls',
          }],
        })
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      send({ choices: [{ delta: { role: 'assistant', reasoning_content: '已读取黄历技法依据，整理可执行结论。' } }] })
      await sleep(150)
      send({ choices: [{ delta: { content: '已依据底座技法实查结果整理：今日宜梳理旧案、书面沟通，重要约定尽量落书面。' } }] })
      send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }

    if (lastUser.includes('[EXHAUST]')) {
      send({ choices: [{ delta: { role: 'assistant', reasoning_content: '正在展开超长推理链条…' } }] })
      await sleep(300)
      send({ choices: [{ delta: {}, finish_reason: 'length' }] })
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }

    if (lastUser.includes('[STOP]')) {
      let aborted = false
      req.on('close', () => { aborted = true })
      res.on('close', () => { aborted = true })
      send({ choices: [{ delta: { role: 'assistant', reasoning_content: '正在缓慢展开慢流测试…' } }] })
      await sleep(180)
      for (let tick = 1; tick <= 60 && !aborted; tick += 1) {
        if (res.writableEnded || res.destroyed) break
        send({ choices: [{ delta: { content: `第 ${tick} 段慢流输出。` } }] })
        await sleep(250)
      }
      if (!aborted && !res.writableEnded && !res.destroyed) {
        send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
        res.write('data: [DONE]\n\n')
        res.end()
      }
      return
    }

    if (lastUser.includes('[TRUNC]')) {
      send({ choices: [{ delta: { role: 'assistant', reasoning_content: '先列要点' } }] })
      await sleep(250)
      send({ choices: [{ delta: { content: '## 半截输出示例\n\n第一条建议已开始展开但' } }] })
      send({ choices: [{ delta: {}, finish_reason: 'length' }] })
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }

    send({ choices: [{ delta: { role: 'assistant', reasoning_content: '先核对出生时间与当前节奏，' } }] })
    await sleep(450)
    send({ choices: [{ delta: { reasoning_content: '再拆解工作、财务与睡眠三条主线。' } }] })
    await sleep(450)
    const answerParts = [
      '## 阶段研判\n\n',
      '当前阶段需要稳住底盘、减少无谓扩张。',
      '结合个人原则，优先完成确定事项，把重要约定落到书面。\n\n',
      '### 行动建议\n\n',
      '1. 先收口手头旧案，再考虑新合作。\n',
      '2. 保留充足现金缓冲与规律作息。\n',
      '3. 每周留半天做无干扰复盘。',
    ]
    for (const part of answerParts) {
      send({ choices: [{ delta: { content: part } }] })
      await sleep(40)
    }
    send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
    res.write('data: [DONE]\n\n')
    res.end()
  })

  await listenAvoidingUnsafePorts(server, 0, '127.0.0.1')
  const addr = server.address()
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    capturedRequests,
    close: () => new Promise((resolveClose) => {
      try { server.closeAllConnections?.() } catch { /* ignore */ }
      server.close(() => resolveClose())
    }),
  }
}

async function doctorCheck(baseUrl, expectedHome) {
  const res = await fetch(`${baseUrl}/api/health`)
  assert.equal(res.status, 200, 'health endpoint returns 200')
  const health = await res.json()
  assert.equal(health.ok, true, 'health.ok is true')
  assert.equal(health.isolatedFromDsh, true, 'server reports isolatedFromDsh')
  assert.ok(health.schemaVersion >= 5, `schemaVersion >= 5 (got ${health.schemaVersion})`)
  assert.equal(health.ftsEnabled, true, 'FTS5 search enabled')
  assert.equal(isUnsafeBrowserPort(new URL(baseUrl).port), false, 'server port avoids WHATWG unsafe browser ports')
  assert.ok(
    resolve(health.dataDir).toLowerCase().startsWith(resolve(expectedHome).toLowerCase()),
    `dataDir (${health.dataDir}) lives inside temp home (${expectedHome})`,
  )
  return health
}

function collectFiles(rootDir, prefix = '') {
  const out = []
  for (const ent of readdirSync(rootDir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name
    const full = join(rootDir, ent.name)
    if (ent.isDirectory()) out.push(...collectFiles(full, rel))
    else out.push(rel)
  }
  return out
}

function findDirContaining(rootDir, fileName) {
  for (const ent of readdirSync(rootDir, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue
    const candidate = join(rootDir, ent.name)
    if (existsSync(join(candidate, fileName))) return candidate
  }
  return null
}

async function main() {
  const withRealHorosa = args.includes('--with-real-horosa')
  const withRealLlm = args.includes('--with-real-llm')
  const skipMatrix = args.includes('--skip-matrix')
  const onlyRaw = readFlag('--only', '')
  const onlySet = onlyRaw
    ? new Set(onlyRaw.split(',').map((s) => s.trim()).filter(Boolean))
    : null
  if (onlySet) {
    const unknown = [...onlySet].filter((id) => !JOURNEY_IDS.includes(id))
    if (unknown.length > 0) {
      console.error(`[FAIL] unknown --only journey(s): ${unknown.join(', ')}. Use --list to inspect valid IDs.`)
      process.exitCode = 1
      return
    }
  }
  const wantJourney = (id) => !onlySet || onlySet.has(id)
  const secretRegistry = []
  const registerSecret = (val) => {
    if (typeof val === 'string' && val.trim().length >= 4 && !secretRegistry.includes(val.trim())) {
      secretRegistry.push(val.trim())
    }
  }
  const safeLog = (msg) => console.log(redactText(msg, secretRegistry))
  const safeError = (msg) => console.error(redactText(msg, secretRegistry))

  // 若启用 --with-real-llm，先于任何临时目录/端口创建完成严格校验（缺凭据/非法配置大声报错，绝不回退 mock）
  let realLlmConfig = null
  if (withRealLlm) {
    try {
      realLlmConfig = resolveRealLlmConfig({ args, env: process.env })
      if (realLlmConfig.apiKey) registerSecret(realLlmConfig.apiKey)
    } catch (err) {
      safeError(`[FAIL] real-llm-config — ${err instanceof Error ? err.message : String(err)}`)
      process.exitCode = 1
      return
    }
  }

  if (!existsSync(join(DEFAULT_DIST, 'index.html'))) {
    throw new Error('packages/xuanshu-web/dist/index.html missing. Run `pnpm build:v2` first.')
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir = resolve(readFlag('--out', join(REPO_ROOT, 'ux-reports', `verify-xuanshu-v2-${stamp}`)))
  const screensDir = join(outDir, 'screens')
  mkdirSync(screensDir, { recursive: true })

  const scratchRoot = mkdtempSync(join(tmpdir(), 'xuanshu-v2-journey-'))
  const tempHome = join(scratchRoot, 'home')
  const backupTarget = join(scratchRoot, 'backup-out')
  const workspaceDir = join(scratchRoot, 'scan-ws')
  const syntheticCangFile = join(scratchRoot, 'private-notes.txt')
  const ephemeralCangFile = join(scratchRoot, 'ephemeral-cang.txt')

  mkdirSync(tempHome, { recursive: true })
  mkdirSync(backupTarget, { recursive: true })
  mkdirSync(join(workspaceDir, 'proj-alpha'), { recursive: true })
  mkdirSync(join(workspaceDir, 'proj-beta'), { recursive: true })
  mkdirSync(join(workspaceDir, 'node_modules', 'ignored'), { recursive: true })
  writeFileSync(syntheticCangFile, 'synthetic local-only pointer target\n', 'utf8')
  writeFileSync(ephemeralCangFile, 'temporary pointer for invalidation check\n', 'utf8')
  writeFileSync(join(workspaceDir, 'proj-alpha', 'README.md'), '# proj-alpha\nAlpha project metadata\n', 'utf8')
  writeFileSync(join(workspaceDir, 'proj-beta', 'README.md'), '# proj-beta\nBeta project metadata\n', 'utf8')
  writeFileSync(join(workspaceDir, 'node_modules', 'ignored', 'README.md'), '# ignored\nShould be excluded\n', 'utf8')

  const syntheticApiKey = `sk-verify-${createHash('sha256').update(stamp).digest('hex').slice(0, 16)}`
  const notifyToken = `nt-verify-${createHash('sha256').update(`${stamp}-n`).digest('hex').slice(0, 16)}`
  registerSecret(syntheticApiKey)
  registerSecret(notifyToken)

  const receivedNotifications = []
  const modeLabel = withRealLlm
    ? `${withRealHorosa ? 'real-horosa-v0.57.0' : 'mock-horosa-mcp'}+real-llm-smoke`
    : `${withRealHorosa ? 'real-horosa-v0.57.0' : 'mock-horosa-mcp'}+mock-llm`

  const report = {
    startedAt: new Date().toISOString(),
    outDir,
    mode: modeLabel,
    browser: null,
    doctor: {},
    steps: [],
    knownBugsObserved: {},
    uiChecks: {},
    realLlm: null,
    consoleErrors: [],
    expectedConsoleErrors: [],
    pageErrors: [],
    persistence: {},
    cleanup: {},
    ok: false,
  }

  const record = (name, ok, detail = '') => {
    const cleanDetail = redactText(detail, secretRegistry)
    report.steps.push({ name, ok, detail: cleanDetail })
    safeLog(`[${ok ? 'PASS' : 'FAIL'}] ${name}${cleanDetail ? ` — ${cleanDetail}` : ''}`)
  }

  const capture = async (page, label) => {
    await page.screenshot({ path: join(screensDir, `${label}.png`) })
    const rawAria = await page.locator('body').ariaSnapshot()
    const aria = redactText(rawAria, secretRegistry)
    assertNoSecrets(aria, secretRegistry, `screens/${label}.aria.txt`)
    writeFileSync(join(screensDir, `${label}.aria.txt`), aria, 'utf8')
  }

  let mockLlm = null
  let mockMcp = null
  let notifySrv = null
  let notifyUrl = null
  let srv = null
  let browser = null
  let chosenPort = null
  let dataDir = null
  let horosaPort = 8765

  try {
    if (!withRealLlm) {
      mockLlm = await startMockReasoningLlm()
    }
    notifySrv = createDesktopNotifyServer({
      token: notifyToken,
      showNotification: (payload) => {
        receivedNotifications.push(payload)
        return { shown: true }
      },
    })
    const notifyListening = await notifySrv.listen()
    notifyUrl = notifyListening.url

    if (withRealHorosa) {
      horosaPort = await getFreePort()
    } else {
      mockMcp = await startMockHorosaMcp()
      horosaPort = mockMcp.port
    }

    srv = await createXuanshuServer({
      home: tempHome,
      port: 0,
      horosaPort,
      webDistDir: DEFAULT_DIST,
      enableScheduler: false,
      autoStartHorosa: withRealHorosa,
      notifyUrl,
      notifyToken,
    })
    chosenPort = srv.port
    dataDir = srv.dataDir
    registerSecret(readHorosaMcpToken(dataDir))

    report.doctor.initial = await doctorCheck(srv.url, tempHome)
    assert.equal(report.doctor.initial.notifyChannel, 'desktop-loopback', 'notifyChannel reports desktop-loopback')
    record(
      'doctor-initial',
      true,
      `url=${srv.url} schema=v${report.doctor.initial.schemaVersion} notify=desktop-loopback horosa=${withRealHorosa ? `real:${horosaPort}` : `mock:${horosaPort}`}`,
    )

    const pw = await loadPlaywright()
    const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    const channel = readFlag('--channel', existsSync(edgeExe) ? 'msedge' : undefined)
    browser = await pw.chromium.launch({
      headless: !args.includes('--headed'),
      ...(channel ? { channel } : {}),
    })
    report.browser = channel || 'playwright-chromium'

    // ─── 分支 A：显式 --with-real-llm 最小真实闭环冒烟 ───
    if (withRealLlm) {
      const realCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const realPage = await realCtx.newPage()
      realPage.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(redactText(m.text(), secretRegistry)) })
      realPage.on('pageerror', (e) => report.pageErrors.push(redactText(e.message, secretRegistry)))

      report.realLlm = await runRealLlmSmoke({
        page: realPage,
        srvUrl: srv.url,
        llmConfig: realLlmConfig,
        capture,
        record,
        secrets: secretRegistry,
      })
      assert.equal(report.consoleErrors.length, 0, `unexpected console errors: ${report.consoleErrors.join('; ')}`)
      assert.equal(report.pageErrors.length, 0, `page errors: ${report.pageErrors.join('; ')}`)
      record('zero-unexpected-browser-errors', true, '0 unexpected console errors, 0 page errors')
      await realPage.close()
      await realCtx.close()
      report.ok = true
      return
    }

    // ─── 分支 B：默认离线全旅程（保留全部既有 10 条老旅程 + 新增 5 条 v2.1 旅程） ───
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(redactText(m.text(), secretRegistry)) })
    page.on('pageerror', (e) => report.pageErrors.push(redactText(e.message, secretRegistry)))

    const now = new Date()
    const todayDatePrefix = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日`

    // 1. coldstart-bazi-and-edit
    await page.goto(srv.url, { waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    const coldBody = (await page.textContent('body')) || ''
    assert.ok(coldBody.includes(todayDatePrefix), `today header matches local date ${todayDatePrefix}`)
    assert.ok(coldBody.includes('先天底座 · 尚未立盘'), 'empty home shows cold start card')
    await capture(page, '01-coldstart-today')

    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '命盘' }).click()
    await page.waitForTimeout(250)
    const noModelMingpanBody = (await page.textContent('body')) || ''
    report.knownBugsObserved.mockBaziLeakInNoModel =
      noModelMingpanBody.includes('1994-05-18') && noModelMingpanBody.includes('浙江 · 杭州')
    assert.equal(report.knownBugsObserved.mockBaziLeakInNoModel, false, 'empty home never leaks MOCK_BAZI on /archive/mingpan')

    await page.getByRole('button', { name: /^今日/ }).click()
    await page.getByRole('button', { name: '开始录入出生信息' }).click()
    await page.getByRole('button', { name: '女', exact: true }).click()
    await page.locator('input[type="date"]').fill('1998-11-23')
    await page.locator('input[type="time"]').fill('14:25')
    const citiesPromise = page.waitForResponse((r) => r.url().includes('/api/bazi/cities') && r.status() === 200).catch(() => null)
    await page.getByRole('button', { name: '下一步' }).click()
    await citiesPromise
    await page.waitForTimeout(200)
    await page.getByRole('button', { name: /湖北 · 武汉/ }).click()
    await page.getByRole('button', { name: '下一步' }).click()
    await page.getByRole('dialog').locator('select').selectOption('1')
    await page.getByRole('button', { name: '确认立盘' }).click()
    if (withRealHorosa) {
      let baziReady = false
      for (let i = 0; i < 160; i++) {
        await sleep(500)
        const bJson = await (await fetch(`${srv.url}/api/bazi`)).json().catch(() => null)
        if (bJson?.state === 'ready' && bJson?.snapshot?.pillars?.day && bJson?.snapshot?.horosa?.ready) {
          baziReady = true
          break
        }
      }
      assert.equal(baziReady, true, 'real horosa-skill v0.57.0 returned 4 pillars')
      await page.waitForTimeout(600)
    } else {
      await page.waitForTimeout(600)
    }
    const afterCast = (await page.textContent('body')) || ''
    assert.ok(afterCast.includes('1998-11-23') && afterCast.includes('14:25') && afterCast.includes('湖北 · 武汉'), 'non-default birth info renders on Today')
    if (withRealHorosa) {
      const baziJson = await (await fetch(`${srv.url}/api/bazi`)).json()
      assert.equal(baziJson.snapshot.horosa.ready, true, 'horosa.ready is true')
      assert.ok(baziJson.snapshot.detail?.dayun?.steps?.length > 0, 'real horosa returned dayun steps')
      assert.ok(baziJson.snapshot.basis?.trueSolar, 'real horosa returned trueSolar')
      assert.ok(afterCast.includes('大运流年'), 'interactive MingpanBoard renders dayun/liunian tabs')
      await capture(page, '01b-real-horosa-mingpan')
    }
    const editBirthBtn = page.getByRole('button', { name: '修改出生信息' }).first()
    assert.ok(await editBirthBtn.isVisible(), 'edit birth info button visible directly on Today')

    await editBirthBtn.click()
    await page.waitForTimeout(250)
    const editDlg = page.getByRole('dialog').last()
    assert.equal(await editDlg.locator('input[type="date"]').inputValue(), '1998-11-23', 'edit wizard prefills non-default date')
    assert.equal(await editDlg.locator('input[type="time"]').inputValue(), '14:25', 'edit wizard prefills non-default time')
    assert.ok(((await editDlg.textContent()) || '').includes('取消'), 'edit mode left footer is cancel')
    await editDlg.locator('input[type="date"]').fill('2001-01-01')
    await editDlg.getByRole('button', { name: '下一步' }).click()
    await page.waitForTimeout(250)
    await capture(page, '02-edit-birth-prefill')
    await editDlg.getByRole('button', { name: '下一步' }).click()
    assert.ok(((await editDlg.textContent()) || '').includes('确认更新'), 'edit mode confirm button reads 确认更新')
    await editDlg.getByRole('button', { name: '取消', exact: true }).click()
    await page.waitForTimeout(200)
    assert.ok(((await page.textContent('body')) || '').includes('1998-11-23'), 'cancelling edit preserves original birth date')

    await editBirthBtn.click()
    await page.getByRole('dialog').last().getByRole('button', { name: '下一步' }).click()
    await page.getByRole('button', { name: '改用经纬度输入' }).click()
    const coordInputs = page.getByRole('dialog').last().locator('input')
    await coordInputs.nth(0).fill('104.0668')
    await coordInputs.nth(1).fill('30.5728')
    await page.getByRole('dialog').last().getByRole('button', { name: '下一步' }).click()
    await page.getByRole('dialog').last().getByRole('button', { name: '确认更新' }).click()
    await page.waitForTimeout(450)
    await editBirthBtn.click()
    await page.getByRole('dialog').last().getByRole('button', { name: '下一步' }).click()
    await page.waitForTimeout(250)
    const reopenedCoordsBody = (await page.getByRole('dialog').last().textContent()) || ''
    assert.ok(reopenedCoordsBody.includes('手动经纬度'), 'custom coord reopen restores manual mode')
    assert.equal(await page.getByRole('dialog').last().locator('input').nth(0).inputValue(), '104.0668', 'longitude prefilled')
    assert.equal(await page.getByRole('dialog').last().locator('input').nth(1).inputValue(), '30.5728', 'latitude prefilled')
    await page.getByRole('dialog').last().getByRole('button', { name: '取消', exact: true }).click()

    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '命盘' }).click()
    await page.waitForTimeout(250)
    report.knownBugsObserved.archiveDuplicateEditButtons = await page.getByRole('button', { name: '修改出生信息' }).count()
    assert.equal(report.knownBugsObserved.archiveDuplicateEditButtons, 1, '/archive/mingpan shows exactly one 修改出生信息 button')

    // Multi-person bazi profile add -> switch -> verify (note: SynastryPanel also shows 新增命盘 when profiles.length < 2)
    await page.getByRole('button', { name: '新增命盘' }).first().click()
    const addProfDlg = page.getByRole('dialog').last()
    await addProfDlg.getByPlaceholder(/伴侣、母亲/).fill('伴侣')
    await addProfDlg.locator('select').first().selectOption('伴侣')
    await addProfDlg.locator('input[type="date"]').fill('1995-03-09')
    await addProfDlg.locator('input[type="time"]').fill('08:15')
    await addProfDlg.getByRole('button', { name: '下一步' }).click()
    await page.waitForTimeout(200)
    await addProfDlg.getByRole('button', { name: '下一步' }).click()
    await addProfDlg.getByRole('button', { name: '保存并切换' }).click()
    let addedProfVisible = false
    for (let i = 0; i < 40; i++) {
      await sleep(250)
      const txt = (await page.textContent('body')) || ''
      if (txt.includes('伴侣') && txt.includes('1995-03-09')) {
        addedProfVisible = true
        break
      }
    }
    assert.equal(addedProfVisible, true, 'secondary profile added and activated')
    await page.getByRole('button', { name: /^本人/ }).first().click()
    await page.waitForTimeout(450)
    assert.ok(((await page.textContent('body')) || '').includes('1998-11-23'), 'switching back to 本人 restores 1998-11-23 chart')
    record('coldstart-bazi-and-edit', true, 'prefill+customCoords+multiProfile verified, no MOCK_BAZI leak, single archive edit button')

    // 2. model-config-key-isolation (+ dynamic horosa discovery check)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '添加自定义' }).click()
    const provModal = page.getByRole('dialog').last()
    await provModal.getByPlaceholder('如：本机 Ollama').fill('离线验证模型')
    await provModal.locator('input').nth(1).fill(mockLlm.baseUrl)
    await provModal.locator('input').nth(2).fill('verify-reasoner')
    await provModal.locator('input[type="password"]').fill(syntheticApiKey)
    await provModal.getByRole('button', { name: '保存', exact: true }).click()
    await page.waitForTimeout(450)
    const modelsText = (await page.textContent('body')) || ''
    assert.ok(modelsText.includes('离线验证模型'), 'custom provider saved and visible')
    assert.ok(!modelsText.includes(syntheticApiKey), 'plaintext API key never echoed in UI')
    const provApiRes = await fetch(`${srv.url}/api/providers`)
    assert.equal(provApiRes.ok, true, '/api/providers returns 200')
    const provApiText = await provApiRes.text()
    assertNoSecrets(provApiText, secretRegistry, '/api/providers')
    await capture(page, '03-settings-model')

    await page.getByRole('button', { name: '玄学底座' }).click()
    await page.waitForTimeout(450)
    const hBody = (await page.textContent('body')) || ''
    assert.ok(hBody.includes('回环就绪') && hBody.includes('可用技法动态发现'), 'settings horosa page reports 回环就绪 + dynamic discovery')
    if (withRealHorosa) {
      assert.ok(hBody.includes('0.57.0'), 'settings horosa page reports v0.57.0')
    } else {
      assert.ok(hBody.includes(`已发现 ${mockMcp.tools.length} 项`), `settings horosa reports exact dynamic count ${mockMcp.tools.length}`)
    }
    await capture(page, '03b-settings-horosa-ready')
    record('model-config-key-isolation', true, `secret absent in UI/API + horosa=${withRealHorosa ? 'real' : `mock(${mockMcp.tools.length})`}`)

    // 3. pu-create-edit-unsaved-delete
    const pusDir = join(dataDir, 'pus')
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '谱' }).click()
    await page.getByRole('button', { name: '创建新谱' }).first().click()
    await page.getByPlaceholder('例如：家庭协作边界').fill('_base')
    await page.getByRole('button', { name: '生成结构化预览' }).click()
    await page.waitForTimeout(350)
    const errsBeforeBaseReject = report.consoleErrors.length
    await page.getByRole('button', { name: '确认创建并落盘' }).click()
    await page.waitForTimeout(450)
    if (report.consoleErrors.length > errsBeforeBaseReject) {
      const added = report.consoleErrors.slice(errsBeforeBaseReject)
      report.consoleErrors = report.consoleErrors.slice(0, errsBeforeBaseReject)
      for (const errLine of added) {
        if (errLine.includes('400 (Bad Request)')) report.expectedConsoleErrors.push(`_base guard: ${errLine}`)
        else report.consoleErrors.push(errLine)
      }
    }
    assert.ok(!existsSync(join(pusDir, '_base', 'content.md')), '_base dir itself was not overwritten')
    const baseNormalizedDir = existsSync(join(pusDir, 'base', 'content.md'))
    report.knownBugsObserved.puBaseNameNormalizedToBaseSlug = baseNormalizedDir
    assert.equal(baseNormalizedDir, false, '_base is rejected and not silently normalized to pus/base')
    await page.getByRole('button', { name: '返回修改素材' }).click()
    await page.getByPlaceholder('例如：家庭协作边界').fill('验证原则谱')
    await page.getByPlaceholder(/把你的想法/).fill('重大决定优先书面确认，先收口旧事再开新坑。')
    await page.getByRole('button', { name: '生成结构化预览' }).click()
    await page.waitForTimeout(450)
    const previewDlgText = (await page.getByRole('dialog').last().textContent()) || ''
    assert.ok(previewDlgText.includes('尚未落盘'), 'wizard discloses preview is not yet written')
    const beforeConfirmDirs = existsSync(pusDir) ? readdirSync(pusDir) : []
    assert.equal(beforeConfirmDirs.filter((n) => n !== '_base').length, 0, 'no user pu dir written before confirmation')
    await page.getByRole('button', { name: '确认创建并落盘' }).click()
    await page.waitForTimeout(500)
    assert.ok(((await page.textContent('body')) || '').includes('验证原则谱'), 'created pu visible in Archive')
    const puDir = findDirContaining(pusDir, 'content.md')
    assert.ok(puDir && existsSync(join(puDir, 'manifest.md')) && existsSync(join(puDir, 'summary.md')), 'pu bundle written atomically')
    const puContentFile = join(puDir, 'content.md')
    const originalPuText = readFileSync(puContentFile, 'utf8')

    await page.getByText('验证原则谱').first().click()
    await page.waitForTimeout(250)
    const puDrawer = page.getByRole('dialog').last()
    const puTextarea = puDrawer.locator('textarea').last()
    await puTextarea.fill(`${originalPuText}\n临时未保存改动`)
    assert.ok(((await puDrawer.textContent()) || '').includes('未保存'), 'dirty edit shows 未保存 badge')
    await puDrawer.getByRole('button', { name: '关闭', exact: true }).click()
    await page.waitForTimeout(200)
    assert.ok(((await page.textContent('body')) || '').includes('还有未保存的修改'), 'unsaved leave confirm dialog appears')
    await page.getByRole('button', { name: '继续编辑' }).click()
    await page.waitForTimeout(150)
    assert.ok((await puTextarea.inputValue()).includes('临时未保存改动'), 'continuing edit keeps draft')
    await puDrawer.getByRole('button', { name: '关闭', exact: true }).click()
    await page.getByRole('button', { name: '放弃改动' }).click()
    await page.waitForTimeout(200)
    assert.equal(readFileSync(puContentFile, 'utf8'), originalPuText, 'discarding edit leaves disk untouched')

    await page.getByRole('button', { name: '创建新谱' }).first().click()
    await page.getByPlaceholder('例如：家庭协作边界').fill('临时删除谱')
    await page.getByPlaceholder(/把你的想法/).fill('仅用于删除测试')
    await page.getByRole('button', { name: '生成结构化预览' }).click()
    await page.waitForTimeout(350)
    await page.getByRole('button', { name: '确认创建并落盘' }).click()
    await page.waitForTimeout(400)
    await page.getByText('临时删除谱').first().click()
    await page.waitForTimeout(200)
    await page.getByRole('dialog').last().getByRole('button', { name: '删除谱' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.waitForTimeout(450)
    assert.equal(await page.getByText('临时删除谱', { exact: true }).count(), 0, 'deleted pu removed from UI')
    await capture(page, '04-archive-pu-created')
    record('pu-create-edit-unsaved-delete', true, '_base guard + preview gate + unsaved guard + delete verified')

    // 4. cang-isolation-and-edge
    await page.getByRole('button', { name: /藏库/ }).click()
    await page.getByRole('button', { name: '登记指针' }).first().click()
    const cangDlg = page.getByRole('dialog').last()
    const cangPathInput = cangDlg.getByPlaceholder('D:\\Books\\example.pdf')
    await cangPathInput.fill('relative.txt')
    await page.waitForTimeout(200)
    assert.equal(await cangDlg.getByRole('button', { name: '登记指针' }).isDisabled(), true, 'relative path rejected')
    await cangPathInput.fill(puContentFile)
    await page.waitForTimeout(450)
    assert.ok(((await cangDlg.textContent()) || '').includes('隔离'), 'path inside pus/ rejected')
    assert.equal(await cangDlg.getByRole('button', { name: '登记指针' }).isDisabled(), true, 'pus path disables submit')
    await cangPathInput.fill(dataDir)
    await page.waitForTimeout(450)
    assert.equal(await cangDlg.getByRole('button', { name: '登记指针' }).isDisabled(), true, 'parent dataDir containing pus/ rejected')

    await cangPathInput.fill(syntheticCangFile)
    await page.waitForTimeout(450)
    await cangDlg.getByPlaceholder('给这份文件或文件夹起个好认的名字').fill('合成私人笔记')
    const tagInput = cangDlg.getByPlaceholder('输入签名称后回车')
    await tagInput.fill('私密')
    await tagInput.press('Enter')
    await tagInput.fill('私密')
    await tagInput.press('Enter')
    await tagInput.fill('参考')
    await tagInput.press('Enter')
    assert.equal(await cangDlg.getByRole('button', { name: '移除签 私密' }).count(), 1, 'duplicate tag deduped to 1 chip')
    await cangDlg.getByRole('button', { name: '登记指针' }).click()
    await page.waitForTimeout(450)

    await page.getByRole('button', { name: '登记指针' }).first().click()
    await page.getByRole('dialog').last().getByPlaceholder('D:\\Books\\example.pdf').fill(ephemeralCangFile)
    await page.waitForTimeout(450)
    await page.getByRole('dialog').last().getByPlaceholder('给这份文件或文件夹起个好认的名字').fill('即将失效文件')
    await page.getByRole('dialog').last().getByRole('button', { name: '登记指针' }).click()
    await page.waitForTimeout(400)
    rmSync(ephemeralCangFile, { force: true })
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(400)
    assert.equal(await page.getByText('合成私人笔记').count(), 1, 'multi-tag item renders exactly once')
    assert.ok(((await page.textContent('body')) || '').includes('藏库永不进入 AI 上下文'), 'no-AI banner visible')
    await page.getByRole('tab', { name: /路径失效/ }).click()
    await page.waitForTimeout(200)
    assert.ok(((await page.textContent('body')) || '').includes('即将失效文件'), 'deleted target moves to 路径失效 tab')
    await page.getByRole('button', { name: '移除 即将失效文件' }).click()
    await page.getByRole('button', { name: '仅移除登记' }).click()
    await page.waitForTimeout(350)
    assert.equal(existsSync(syntheticCangFile), true, 'disk file preserved after registry removal')
    await page.getByRole('tab', { name: /全部/ }).click()
    await capture(page, '05-cang-registered')
    record('cang-isolation-and-edge', true, 'validation + tag dedupe + invalid tab + safe remove verified')

    // 5. scan-shiji-digao-tombstone
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '扫描目录' }).click()
    await page.getByPlaceholder(/粘贴本地工作区目录路径/).fill(workspaceDir)
    await page.getByRole('button', { name: '添加', exact: true }).click()
    await page.waitForTimeout(400)
    await page.getByRole('button', { name: '立即扫描' }).click()
    await page.waitForTimeout(550)
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '事记' }).click()
    await page.waitForTimeout(350)
    const shijiText = (await page.textContent('body')) || ''
    assert.ok(shijiText.includes('proj-alpha') && shijiText.includes('proj-beta'), 'scanned projects visible in 活跃事记')
    assert.ok(!shijiText.includes('ignored'), 'node_modules excluded by default rules')

    await page.locator('div').filter({ has: page.getByRole('heading', { name: 'proj-alpha', exact: true }) }).filter({ has: page.getByRole('button', { name: '删除' }) }).last().getByRole('button', { name: '删除' }).click()
    await page.getByRole('button', { name: '确认删除' }).click()
    await page.waitForTimeout(350)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '扫描目录' }).click()
    await page.getByRole('button', { name: '立即扫描' }).click()
    await page.waitForTimeout(450)
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '事记' }).click()
    await page.waitForTimeout(250)
    assert.equal(await page.getByText('proj-alpha', { exact: true }).count(), 0, 'tombstoned shiji does not resurrect after rescan')
    await page.getByRole('tab', { name: /已删除/ }).click()
    await page.waitForTimeout(200)
    await page.getByRole('button', { name: '恢复' }).first().click()
    await page.waitForTimeout(350)
    await page.getByRole('tab', { name: /活跃事记/ }).click()
    await page.waitForTimeout(200)
    assert.ok(((await page.textContent('body')) || '').includes('proj-alpha'), 'restored shiji returns to 活跃事记')

    await page.getByRole('tab', { name: '底稿' }).click()
    await page.getByRole('button', { name: '刷新底稿' }).click()
    await page.waitForTimeout(600)
    const digaoUiText = (await page.textContent('body')) || ''
    assert.ok(digaoUiText.includes('proj-alpha') && digaoUiText.includes('proj-beta'), 'digao reflects scanned shiji')
    assert.ok(readFileSync(join(dataDir, 'digao', 'digao.md'), 'utf8').includes('proj-alpha'), 'digao.md written on disk')
    await capture(page, '07b-archive-digao')
    record('scan-shiji-digao-tombstone', true, 'exclude + tombstone + restore + digao refresh verified')

    // 6. consult-reasoning-stream-and-errors
    await page.getByRole('button', { name: /^今日/ }).click()
    await page.waitForTimeout(250)
    await page.locator('#quick-ask').fill('结合当前节奏给我一份可执行的周度建议')
    await page.getByRole('button', { name: '开问' }).click()
    let sawThinking = false
    let thinkingCaptured = false
    const streamStart = Date.now()
    while (Date.now() - streamStart < 20_000) {
      await page.waitForTimeout(120)
      const body = (await page.textContent('body')) || ''
      if (body.includes('正在思考并组织回答')) {
        sawThinking = true
        if (!thinkingCaptured) {
          await capture(page, '06-consult-thinking')
          thinkingCaptured = true
        }
      }
      if (body.includes('每周留半天做无干扰复盘')) break
    }
    assert.ok(sawThinking, 'thinking indicator rendered during reasoning_content stream')
    assert.ok(((await page.textContent('body')) || '').includes('每周留半天做无干扰复盘'), 'full reply rendered without truncation')
    const streamReq = mockLlm.capturedRequests.find((r) => r.stream)
    assert.ok(streamReq && streamReq.maxTokens >= 8192, `max_tokens >= 8192 (got ${streamReq?.maxTokens})`)
    await page.waitForTimeout(300)
    await capture(page, '07-consult-answer-done')

    const composer = page.getByPlaceholder(/继续追问/)
    await composer.fill('补充关键词 zxqtoken77 [EXHAUST]')
    await page.getByRole('button', { name: '发送' }).click()
    await page.waitForTimeout(900)
    assert.ok(((await page.textContent('body')) || '').includes('模型在思考阶段用尽了单次输出上限'), 'reasoning exhaustion shows honest error')

    await composer.fill('请继续 [TRUNC]')
    await page.getByRole('button', { name: '发送' }).click()
    await page.waitForTimeout(900)
    assert.ok(((await page.textContent('body')) || '').includes('输出已达单次上限'), 'mid-reply truncation appends continuation hint')

    await page.getByRole('button', { name: '新问事', exact: true }).click()
    await page.waitForTimeout(250)
    await page.getByPlaceholder('搜索标题或正文…').fill('zxqtoken77')
    await page.waitForTimeout(550)
    const searchSidebar = (await page.locator('aside').nth(1).textContent()) || ''
    assert.ok(searchSidebar.includes('结合当前节奏'), 'FTS5 search matches original session body')
    await page.getByPlaceholder('搜索标题或正文…').fill('')
    await page.waitForTimeout(450)
    record('consult-reasoning-stream-and-errors', true, `maxTokens=${streamReq.maxTokens}, FTS5 + exhaust + trunc verified`)

    // 7. NEW v2.1 · horosa-tools-evidence-card
    const toolsJson = await (await fetch(`${srv.url}/api/horosa/tools`)).json()
    assert.equal(toolsJson.ok, true, '/api/horosa/tools returns ok')
    assert.equal(toolsJson.connected, true, 'horosa tools connected')
    if (withRealHorosa) {
      assert.ok(toolsJson.totalCount >= 100, `real horosa discovered ${toolsJson.totalCount} tools`)
      assert.ok(toolsJson.readOnlyCount >= 100, `real horosa calc/readOnly allowlist too strict: allowed=${toolsJson.readOnlyCount}, blocked=${toolsJson.blockedCount}`)
      assert.ok(toolsJson.blockedCount < toolsJson.totalCount, `real horosa blocked=${toolsJson.blockedCount}/${toolsJson.totalCount}`)
    } else {
      assert.equal(toolsJson.totalCount, mockMcp.tools.length, 'mock MCP dynamic totalCount matches tool list')
      assert.equal(toolsJson.blockedCount, 2, 'mock MCP write/admin tools blocked by policy')
    }

    await page.getByRole('button', { name: '新问事', exact: true }).click()
    await page.waitForTimeout(250)
    const autoToolBtn = page.getByRole('button', { name: /^底座技法/ })
    assert.equal(await autoToolBtn.getAttribute('aria-pressed'), 'true', '底座技法 toggle defaults to enabled when horosa ready')
    const horosaChatPromise = page.waitForResponse(
      (r) => r.url().includes('/api/consult/sessions/') && r.url().endsWith('/chat') && r.request().method() === 'POST',
    )
    await page.getByPlaceholder(/继续追问/).fill('请查一下今天黄历宜忌与节奏 [HOROSA-TOOL]')
    await page.getByRole('button', { name: '发送' }).click()
    const horosaChatRes = await horosaChatPromise
    const horosaSessionMatch = /\/api\/consult\/sessions\/([^/]+)\/chat/.exec(horosaChatRes.url())
    const horosaToolSessionId = horosaSessionMatch ? decodeURIComponent(horosaSessionMatch[1]) : ''
    assert.ok(horosaToolSessionId, 'captured horosa tool session id')

    let toolReplyReady = false
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(200)
      if (((await page.textContent('body')) || '').includes('已依据底座技法实查结果整理')) {
        toolReplyReady = true
        break
      }
    }
    assert.equal(toolReplyReady, true, 'assistant replied after tool_calls roundtrip')

    const huangliStripBtn = page.locator('button[aria-expanded]').filter({ hasText: 'horosa_cn_huangli' }).first()
    assert.ok(await huangliStripBtn.isVisible(), 'ToolCallStrip for horosa_cn_huangli visible')
    await huangliStripBtn.click()
    await page.waitForTimeout(250)
    assert.equal(await huangliStripBtn.getAttribute('aria-expanded'), 'true', 'ToolCallStrip expanded')
    const toolBodyText = (await page.textContent('body')) || ''
    assert.ok(toolBodyText.includes('来源工具：') && toolBodyText.includes('口径参数：') && toolBodyText.includes('关键结果：'), 'expanded evidence card shows source, params, and summary')
    assert.ok(toolBodyText.includes('依据已取'), 'evidence card shows 依据已取 badge')
    await capture(page, '07c-horosa-tool-evidence')
    record(
      'horosa-tools-evidence-card',
      true,
      `total=${toolsJson.totalCount}, blocked=${toolsJson.blockedCount}, ToolCallStrip expanded & verified`,
    )

    // 8. NEW v2.1 · synastry-compare-consult-and-delete-restart (delete+restart readback verified in step 14)
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '命盘' }).click()
    await page.waitForTimeout(300)
    assert.ok(((await page.textContent('body')) || '').includes('多人命盘合盘对照'), 'SynastryPanel visible on /archive/mingpan')
    await page.getByRole('button', { name: '生成合盘对照' }).click()
    let synRendered = false
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(250)
      const txt = (await page.textContent('body')) || ''
      if (txt.includes('基于此合盘开问') && txt.includes('四柱原局')) {
        synRendered = true
        break
      }
    }
    assert.equal(synRendered, true, 'synastry comparison table rendered')
    const synBody = (await page.textContent('body')) || ''
    assert.ok(synBody.includes('出生口径') && synBody.includes('日主与格局') && synBody.includes('五行分布') && synBody.includes('当前岁运'), 'synastry shows full comparison dimensions')
    assert.ok(synBody.includes('依据：'), 'synastry discloses engine basis')
    assert.ok(synBody.includes('出生口径差异提醒') && synBody.includes('钟表时') && synBody.includes('真太阳时'), 'synastry flags timeAlg difference between 本人 and 伴侣')
    await capture(page, '04b-synastry-compare')

    const consultCreatePromise = page.waitForResponse(
      (r) => r.url().includes('/api/bazi/compare/consult') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: '基于此合盘开问' }).click()
    const consultCreateRes = await consultCreatePromise
    const consultCreateJson = await consultCreateRes.json()
    assert.equal(consultCreateJson.ok, true, '/api/bazi/compare/consult returned ok')
    const synastrySessionId = consultCreateJson.session.id
    assert.equal(consultCreateJson.session.messages.length, 0, 'no fake user message created on synastry consult start')

    await page.waitForTimeout(450)
    const synConsultBody = (await page.textContent('body')) || ''
    assert.ok(synConsultBody.includes('已带入合盘对照依据，直接提问即可'), 'empty synastry consult state visible (no fake user message)')
    const capsuleBtn = page.getByRole('button', { name: /本次依据/ }).first()
    assert.ok(((await capsuleBtn.textContent()) || '').includes('合盘对照 2 人'), 'ContextCapsule pill summarizes synastry snapshot')
    await capsuleBtn.click()
    await page.waitForTimeout(250)
    const expandedCapsuleText = (await page.textContent('body')) || ''
    assert.ok(
      expandedCapsuleText.includes('本人') &&
      expandedCapsuleText.includes('伴侣') &&
      expandedCapsuleText.includes('此合盘对照快照已独立随会话持久化保存'),
      'expanded ContextCapsule renders full synastry participants and persistence notice',
    )
    await capture(page, '04c-synastry-consult')

    const synFollowupPromise = page.waitForResponse(
      (r) => r.url().includes(`/api/consult/sessions/${synastrySessionId}/chat`) && r.request().method() === 'POST',
    )
    await page.getByPlaceholder(/继续追问/).fill('我们在重大决定上如何协调节奏？')
    await page.getByRole('button', { name: '发送' }).click()
    await synFollowupPromise
    for (let i = 0; i < 60; i++) {
      await page.waitForTimeout(200)
      if (((await page.textContent('body')) || '').includes('每周留半天做无干扰复盘')) break
    }
    const synLlmReq = [...mockLlm.capturedRequests].reverse().find((r) => r.lastUser.includes('我们在重大决定上如何协调节奏'))
    assert.ok(synLlmReq && synLlmReq.hasSynastrySystem, 'synastry follow-up LLM request carried 本次合盘对照依据 in system prompt')
    record(
      'synastry-compare-consult-and-delete-restart',
      true,
      `basis=${consultCreateJson.synastry?.basis}, noFakeUserMsg=true, session=${synastrySessionId} (post-delete restart verified at end)`,
    )

    // 9. cang-mount-exclusion-and-sediment
    await page.getByText('结合当前节奏').first().click()
    await page.waitForTimeout(350)
    await page.getByRole('button', { name: '临时挂载' }).click()
    await page.waitForTimeout(300)
    const mountDlg1 = page.getByRole('dialog').last()
    assert.ok(!((await mountDlg1.textContent()) || '').includes('合成私人笔记'), 'cang excluded from mounts')
    await mountDlg1.getByRole('button', { name: '关闭抽屉' }).click()
    await page.waitForTimeout(200)

    const beforeSedHash = sha256File(puContentFile)
    await page.locator('header').getByRole('button', { name: '沉淀到谱' }).click()
    await page.getByRole('button', { name: '生成变更预览' }).click()
    await page.waitForTimeout(550)
    await page.getByRole('button', { name: '取消，不写入' }).click()
    await page.waitForTimeout(200)
    assert.equal(sha256File(puContentFile), beforeSedHash, 'cancelling sediment leaves pu file byte-identical')

    await page.locator('header').getByRole('button', { name: '沉淀到谱' }).click()
    await page.getByRole('button', { name: '生成变更预览' }).click()
    await page.waitForTimeout(550)
    await capture(page, '08-sediment-diff')
    await page.getByRole('button', { name: '确认写入目标谱' }).click()
    await page.waitForTimeout(500)
    const sedSavedText = readFileSync(puContentFile, 'utf8')
    assert.ok(sedSavedText.includes('问事沉淀') && sedSavedText.includes('遇到高消耗周期优先保证睡眠与书面确认') && !sedSavedText.includes('{"addition"'), 'confirmed sediment written as clean Markdown')
    record('cang-mount-exclusion-and-sediment', true, 'mount isolation + cancel hash + clean Markdown commit verified')

    // 10. bestof-concurrent-fallback
    await page.getByRole('button', { name: '新问事', exact: true }).click()
    await page.waitForTimeout(250)
    await page.getByRole('button', { name: '多 AI 合参（输出层）' }).click()
    await page.getByRole('button', { name: '2路' }).click()
    await page.getByPlaceholder(/输入问题，将同时交由/).fill('帮我评估下季度节奏 [BESTOF-FAIL]')
    await page.getByRole('button', { name: '发起 2 路多 AI 合参' }).click()
    await page.waitForTimeout(250)
    assert.ok(((await page.textContent('body')) || '').includes('确认发起 2 路多 AI 合参'), 'bestof confirm dialog appears')
    await page.getByRole('button', { name: '确认发起多 AI 合参' }).click()
    await page.waitForTimeout(1000)
    const failRoundText = (await page.textContent('body')) || ''
    assert.ok(failRoundText.includes('仅 1 路成功返回'), 'single-lane failure isolated honestly')
    assert.ok(failRoundText.includes('稳健视角建议'), 'surviving lane content rendered despite lane 2 500')
    const adoptButtonsCount = await page.getByRole('button', { name: '采用这一路' }).count()
    const disabledAdoptCount = await page.getByRole('button', { name: '不可采用' }).count()
    report.knownBugsObserved.bestOfFailedCandidateAdoptEnabled = adoptButtonsCount >= 2
    assert.equal(adoptButtonsCount, 1, 'only surviving lane offers 采用这一路')
    assert.equal(disabledAdoptCount, 1, 'failed lane shows disabled 不可采用 button')
    await page.getByRole('button', { name: '采用这一路' }).first().click()
    await page.waitForTimeout(350)

    await page.getByPlaceholder(/输入问题，将同时交由/).fill('再比一次判官降级 [BESTOF-JUDGE]')
    await page.getByRole('button', { name: '发起 2 路多 AI 合参' }).click()
    await page.getByRole('button', { name: '确认发起多 AI 合参' }).click()
    await page.waitForTimeout(1200)
    const judgeFallbackText = (await page.textContent('body')) || ''
    assert.ok(judgeFallbackText.includes('结构化判定不可用'), 'invalid judge JSON triggers fallback when >=2 lanes succeed')
    await page.getByRole('button', { name: '采用这一路' }).first().click()
    await page.waitForTimeout(350)
    await capture(page, '09-bestof-round')
    record('bestof-concurrent-fallback', true, `lane2OutageIsolated + invalidJudgeFallback + adopted, failedAdoptBtnBug=${report.knownBugsObserved.bestOfFailedCandidateAdoptEnabled}`)

    // 11. recipe-draft-export-mount
    await page.getByRole('button', { name: '配方', exact: true }).click()
    await page.waitForTimeout(250)
    await page.getByRole('button', { name: '新建', exact: true }).click()
    await page.getByPlaceholder('配方名称…').fill('验证配方')
    await page.getByRole('button', { name: '建', exact: true }).click()
    await page.waitForTimeout(400)
    await page.getByPlaceholder(/继续调整步骤/).fill('增加人工复核步骤')
    await page.getByPlaceholder(/继续调整步骤/).press('Enter')
    await page.waitForTimeout(600)
    await page.getByRole('button', { name: '问事', exact: true }).click()
    await page.getByRole('button', { name: '临时挂载' }).click()
    await page.waitForTimeout(250)
    const mountDlg2 = page.getByRole('dialog').last()
    assert.ok(!((await mountDlg2.textContent()) || '').includes('验证配方'), 'draft recipe hidden from AI mount drawer')
    await mountDlg2.getByRole('button', { name: '关闭抽屉' }).click()

    await page.getByRole('button', { name: '配方', exact: true }).click()
    await page.waitForTimeout(250)
    await page.getByRole('button', { name: /我认为跑通了/ }).click()
    await page.waitForTimeout(550)
    await capture(page, '10-workshop-exported')
    await page.getByRole('button', { name: '问事', exact: true }).click()
    await page.getByRole('button', { name: '临时挂载' }).click()
    await page.waitForTimeout(300)
    const mountDlg3 = page.getByRole('dialog').last()
    assert.ok(((await mountDlg3.textContent()) || '').includes('验证配方'), 'exported recipe appears in AI mount drawer')
    await mountDlg3.getByRole('button', { name: '关闭抽屉' }).click()
    record('recipe-draft-export-mount', true, 'draft hidden -> exported visible inside mount dialog')

    // 12. NEW v2.1 · toast-stack-occlusion-and-route-cleanup
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: 'AI 模型' }).click()
    await page.waitForTimeout(300)
    const saveKeyBtns = page.getByRole('button', { name: '保存密钥' })
    assert.ok((await saveKeyBtns.count()) >= 1, 'at least one 保存密钥 button visible on /settings/models')
    const enableCheckboxes = page.locator('label').filter({ hasText: '启用' }).locator('input[type="checkbox"]')
    assert.ok((await enableCheckboxes.count()) >= 3, 'three built-in provider checkboxes visible')
    for (let i = 0; i < 3; i += 1) {
      await enableCheckboxes.nth(i).click()
    }
    await page.waitForTimeout(180)
    const maxStackCheck = await assertToastsDoNotOcclude(page, saveKeyBtns, '保存密钥')
    assert.equal(maxStackCheck.toastCount, 2, `toast stack capped at 2 after 3 rapid actions (got ${maxStackCheck.toastCount})`)
    await page.getByRole('button', { name: /藏库/ }).click()
    await page.waitForTimeout(200)
    const afterRouteSwitchSettings = await page.locator('[data-toast-item="true"]').count()
    assert.equal(afterRouteSwitchSettings, 0, 'switching top-level route clears settings toasts immediately')

    // 恢复 3 个内置提供商为启用态
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: 'AI 模型' }).click()
    await page.waitForTimeout(250)
    for (let i = 0; i < 3; i += 1) {
      await enableCheckboxes.nth(i).click()
    }
    await page.waitForTimeout(150)
    assert.ok((await page.locator('[data-toast-item="true"]').count()) <= 2, 'toast stack remains <= 2 on restore')

    await page.getByRole('button', { name: '问事', exact: true }).click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator('[data-toast-item="true"]').count(), 0, 'switching from settings to consult clears toasts')
    await page.getByText('结合当前节奏').first().click()
    await page.waitForTimeout(300)
    await page.getByRole('button', { name: '复制' }).first().click()
    await page.waitForTimeout(120)
    const sendBtnCheck = await assertToastsDoNotOcclude(page, page.getByRole('button', { name: '发送' }), '发送')
    assert.ok(sendBtnCheck.toastCount >= 1 && sendBtnCheck.toastCount <= 2, 'copy toast visible and <= 2')

    await page.locator('header').getByRole('button', { name: '沉淀到谱' }).click()
    await page.getByRole('button', { name: '生成变更预览' }).click()
    await page.waitForTimeout(450)
    const commitBtnCheck = await assertToastsDoNotOcclude(page, page.getByRole('button', { name: '确认写入目标谱' }), '确认写入目标谱')
    await page.getByRole('button', { name: '取消，不写入' }).click()
    await page.waitForTimeout(150)
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.waitForTimeout(200)
    const afterRouteSwitchConsult = await page.locator('[data-toast-item="true"]').count()
    assert.equal(afterRouteSwitchConsult, 0, 'switching from consult to archive clears toasts')
    report.uiChecks.toast = {
      maxObservedStack: maxStackCheck.toastCount,
      saveKeyCheckedPairs: maxStackCheck.checkedPairs,
      sendCheckedPairs: sendBtnCheck.checkedPairs,
      commitCheckedPairs: commitBtnCheck.checkedPairs,
      commitToastStillLive: commitBtnCheck.toastCount > 0,
      clearedOnRouteSwitch: afterRouteSwitchSettings === 0 && afterRouteSwitchConsult === 0,
    }
    record(
      'toast-stack-occlusion-and-route-cleanup',
      true,
      `stack=${maxStackCheck.toastCount}<=2, overlaps=0 (saveKey=${maxStackCheck.checkedPairs}, send=${sendBtnCheck.checkedPairs}, commit=${commitBtnCheck.checkedPairs}), routeCleared=true`,
    )

    // 13. NEW v2.1 · responsive-theme-overflow-and-aria
    if (!skipMatrix && wantJourney('responsive-theme-overflow-and-aria')) {
      const matrixCombos = [
        { key: '1280x900-light', width: 1280, height: 900, theme: 'light' },
        { key: '1280x900-dark', width: 1280, height: 900, theme: 'dark' },
        { key: '1024x768-light', width: 1024, height: 768, theme: 'light' },
      ]
      const matrixViews = [
        {
          key: 'today',
          nav: async () => { await page.getByRole('button', { name: /^今日/ }).click() },
        },
        {
          key: 'consult',
          nav: async () => { await page.getByRole('button', { name: '问事', exact: true }).click() },
        },
        {
          key: 'archive-mingpan',
          nav: async () => {
            await page.getByRole('button', { name: '档案', exact: true }).click()
            await page.getByRole('tab', { name: '命盘' }).click()
          },
        },
        {
          key: 'settings-models',
          nav: async () => {
            await page.getByRole('button', { name: '设置', exact: true }).click()
            await page.getByRole('button', { name: 'AI 模型' }).click()
          },
        },
      ]
      const matrixResults = []
      for (const combo of matrixCombos) {
        await page.setViewportSize({ width: combo.width, height: combo.height })
        await ensureTheme(page, combo.theme)
        for (const view of matrixViews) {
          await view.nav()
          await page.waitForTimeout(250)
          const label = `matrix-${combo.key}-${view.key}`
          const m = await checkViewportLayout(page, label)
          await capture(page, label)
          const ariaSize = readFileSync(join(screensDir, `${label}.aria.txt`), 'utf8').trim().length
          assert.ok(ariaSize > 40, `ARIA snapshot non-empty for ${label}`)
          matrixResults.push({ label, vw: m.vw, docScrollWidth: m.docScrollWidth, ariaChars: ariaSize })
        }
      }
      await ensureTheme(page, 'light')
      await page.setViewportSize({ width: 1280, height: 900 })
      report.uiChecks.responsiveMatrix = matrixResults
      record('responsive-theme-overflow-and-aria', true, `${matrixResults.length} screenshots+ARIA (3 viewport/theme combos × 4 views), 0 overflow/clipping`)
    }

    // 14. NEW v2.1 · lazy-chunks-routes-and-overlays
    const distAssetsDir = join(DEFAULT_DIST, 'assets')
    const distJsFiles = existsSync(distAssetsDir) ? readdirSync(distAssetsDir).filter((f) => f.endsWith('.js')) : []
    assert.ok(distJsFiles.length >= 6, `expected >= 6 emitted JS chunks in dist/assets (got ${distJsFiles.length})`)

    const lazyCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const lazyPage = await lazyCtx.newPage()
    const lazyConsoleErrors = []
    const lazyPageErrors = []
    const assetErrors = []
    const loadedJsChunks = new Set()
    const loadedCssChunks = new Set()
    lazyPage.on('console', (m) => { if (m.type() === 'error') lazyConsoleErrors.push(redactText(m.text(), secretRegistry)) })
    lazyPage.on('pageerror', (e) => lazyPageErrors.push(redactText(e.message, secretRegistry)))
    lazyPage.on('response', (res) => {
      const urlPath = new URL(res.url()).pathname
      if (!urlPath.startsWith('/assets/')) return
      if (res.status() >= 400) assetErrors.push(`${res.status()} ${urlPath}`)
      if (urlPath.endsWith('.js')) loadedJsChunks.add(urlPath)
      if (urlPath.endsWith('.css')) loadedCssChunks.add(urlPath)
    })

    const openedOverlays = []
    await lazyPage.goto(srv.url, { waitUntil: 'networkidle' })
    await lazyPage.waitForTimeout(300)
    // Overlay 1: BaziWizardModal
    await lazyPage.getByRole('button', { name: '修改出生信息' }).first().click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'BaziWizardModal lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '取消', exact: true }).click()
    openedOverlays.push('BaziWizardModal')

    // Route 2: 问事 + Overlays 2 & 3: MountDrawer, SedimentModal
    await lazyPage.getByRole('button', { name: '问事', exact: true }).click()
    await lazyPage.waitForTimeout(300)
    await lazyPage.getByText('结合当前节奏').first().click()
    await lazyPage.waitForTimeout(250)
    await lazyPage.getByRole('button', { name: '临时挂载' }).click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'MountDrawer lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '关闭抽屉' }).click()
    openedOverlays.push('MountDrawer')
    await lazyPage.locator('header').getByRole('button', { name: '沉淀到谱' }).click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'SedimentModal lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '取消，不写入' }).click()
    openedOverlays.push('SedimentModal')

    // Route 3: 档案 (all 4 tabs) + Overlays 4 & 5: PuCreateWizardModal, PuEditDrawer
    await lazyPage.getByRole('button', { name: '档案', exact: true }).click()
    for (const tabName of ['底稿', '谱', '事记', '命盘']) {
      await lazyPage.getByRole('tab', { name: tabName }).click()
      await lazyPage.waitForTimeout(180)
    }
    await lazyPage.getByRole('tab', { name: '谱' }).click()
    await lazyPage.waitForTimeout(180)
    await lazyPage.getByRole('button', { name: '创建新谱' }).first().click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'PuCreateWizardModal lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '关闭弹窗' }).click()
    openedOverlays.push('PuCreateWizardModal')
    await lazyPage.getByText('验证原则谱').first().click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'PuEditDrawer lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '关闭', exact: true }).click()
    openedOverlays.push('PuEditDrawer')

    // Route 4: 藏库 + Overlay 6: CangRegisterDrawer
    await lazyPage.getByRole('button', { name: /藏库/ }).click()
    await lazyPage.waitForTimeout(250)
    await lazyPage.getByRole('button', { name: '登记指针' }).first().click()
    await lazyPage.waitForTimeout(250)
    assert.ok(await lazyPage.getByRole('dialog').last().isVisible(), 'CangRegisterDrawer lazy loaded')
    await lazyPage.getByRole('dialog').last().getByRole('button', { name: '关闭抽屉' }).click()
    openedOverlays.push('CangRegisterDrawer')

    // Route 5: 工坊 · 配方
    await lazyPage.getByRole('button', { name: '配方', exact: true }).click()
    await lazyPage.waitForTimeout(250)

    // Route 6: 设置 (all 6 sub-tabs)
    await lazyPage.getByRole('button', { name: '设置', exact: true }).click()
    for (const subLabel of ['AI 模型', '定时与通知', '玄学底座', '扫描目录', '数据与备份', '外观']) {
      await lazyPage.getByRole('button', { name: subLabel }).click()
      await lazyPage.waitForTimeout(160)
    }

    await lazyPage.close()
    await lazyCtx.close()
    assert.equal(assetErrors.length, 0, `asset chunk 4xx/5xx errors: ${assetErrors.join(', ')}`)
    assert.equal(lazyConsoleErrors.length, 0, `lazy-route console errors: ${lazyConsoleErrors.join('; ')}`)
    assert.equal(lazyPageErrors.length, 0, `lazy-route page errors: ${lazyPageErrors.join('; ')}`)
    assert.ok(loadedJsChunks.size >= 6, `expected >= 6 lazy JS chunks fetched at runtime (got ${loadedJsChunks.size})`)
    report.uiChecks.lazyChunks = {
      distJsChunksCount: distJsFiles.length,
      loadedJsChunksCount: loadedJsChunks.size,
      loadedCssChunksCount: loadedCssChunks.size,
      assetErrors,
      openedOverlays,
      note: 'TouchDetailDrawer verified in touch-catchup-backup-restart; MingpanDrawer is reachable only when pillarsReady===false',
    }
    record(
      'lazy-chunks-routes-and-overlays',
      true,
      `6 routes + ${openedOverlays.length} overlays, loadedJs=${loadedJsChunks.size}/${distJsFiles.length}, 0 chunk/console/page errors`,
    )

    // 15. NEW · hecan-suiji-and-command-palette
    let hecanSessionId = ''
    if (wantJourney('hecan-suiji-and-command-palette')) {
      await page.getByRole('button', { name: '问事', exact: true }).click()
      await page.getByRole('button', { name: '新问事', exact: true }).click()
      await page.waitForTimeout(250)
      await page.getByRole('button', { name: '底座 · 多技法合参' }).click()
      const hecanDlg = page.getByRole('dialog').last()
      await hecanDlg.waitFor({ state: 'visible', timeout: 5000 })
      assert.ok(((await hecanDlg.textContent()) || '').includes('多技法合参'), 'HecanLaunchModal opened')
      await hecanDlg.locator('textarea').fill('本月工作与决策节奏如何把控？')
      await hecanDlg.getByRole('button', { name: '2 路' }).click()
      const hecanPromise = page.waitForResponse(
        (r) => r.url().includes('/api/consult/sessions/') && r.url().endsWith('/hecan') && r.request().method() === 'POST',
      )
      await hecanDlg.getByRole('button', { name: '发起多技法合参' }).click()
      const hecanRes = await hecanPromise
      assert.equal(hecanRes.status(), 200, 'POST /hecan returned 200')
      const hecanMatch = /\/api\/consult\/sessions\/([^/]+)\/hecan/.exec(hecanRes.url())
      hecanSessionId = hecanMatch ? decodeURIComponent(hecanMatch[1]) : ''
      const hecanCard = page.locator('section[aria-label="底座多技法合参依据卡"]').first()
      await hecanCard.waitFor({ state: 'visible', timeout: 10_000 })
      assert.ok(((await hecanCard.textContent()) || '').includes('收敛判断'), 'HecanCard rendered convergence judgment')
      const laneBtn = hecanCard.locator('button[aria-expanded]').first()
      await laneBtn.click()
      await page.waitForTimeout(200)
      assert.equal(await laneBtn.getAttribute('aria-expanded'), 'true', 'HecanLaneRow expands on click')
      await capture(page, '10b-hecan-card')

      // Seed read-only suiji entries via core helper (self + non-self isolation check)
      const seedHandle = openXuanshuDb({ dbPath: report.doctor.initial.dbPath })
      try {
        addSuijiEntry(seedHandle.db, {
          profileId: 'self',
          entryDate: '2026-12-25',
          content: '今日复盘记录 suijitoken99，保持节奏稳健。',
          tags: ['复盘'],
        })
        addSuijiEntry(seedHandle.db, {
          profileId: 'other-person',
          entryDate: '2026-12-25',
          content: '他人视角私密随记 secretother88 不应出现在本人视图。',
          tags: ['隔离'],
        })
      } finally {
        seedHandle.close()
      }

      await page.getByRole('button', { name: '档案', exact: true }).click()
      await page.getByRole('tab', { name: '底稿' }).click()
      await page.waitForTimeout(350)
      const suijiSection = page.locator('section[aria-label*="随记"]').first()
      await suijiSection.waitFor({ state: 'visible', timeout: 5000 })
      await suijiSection.getByRole('button', { name: '刷新随记' }).click()
      await page.waitForTimeout(350)
      const suijiText = (await suijiSection.textContent()) || ''
      assert.ok(suijiText.includes('suijitoken99'), 'self suiji entry rendered on Archive')
      assert.ok(!suijiText.includes('secretother88'), 'non-self suiji entry isolated from self view')
      await suijiSection.getByLabel('搜索随记关键词').fill('no-such-suiji-xyz')
      await page.waitForTimeout(350)
      assert.ok(((await suijiSection.textContent()) || '').includes('没有符合当前日期或关键词筛选条件的随记'), 'empty suiji filter state renders cleanly')
      await suijiSection.getByRole('button', { name: '清空筛选' }).click()
      await page.waitForTimeout(350)
      assert.ok(((await suijiSection.textContent()) || '').includes('suijitoken99'), 'clearing suiji filter restores entry')

      // CommandPalette Ctrl+K keyboard navigation + double-Escape & unsaved-dirty guard
      await page.getByRole('tab', { name: '谱' }).click()
      await page.waitForTimeout(200)
      await page.getByText('验证原则谱').first().click()
      await page.waitForTimeout(250)
      const editDrawer = page.getByRole('dialog').last()
      const editArea = editDrawer.locator('textarea').last()
      const origDraftBody = await editArea.inputValue()
      await editArea.fill(`${origDraftBody}\nCtrlK 未保存保护检验`)
      assert.ok(((await editDrawer.textContent()) || '').includes('未保存'), 'PuEditDrawer entered dirty state')

      // Open CommandPalette on top of dirty PuEditDrawer and press Escape -> only CommandPalette closes
      await page.keyboard.press('Control+k')
      const paletteDlg = page.getByRole('dialog', { name: '命令面板' })
      await paletteDlg.waitFor({ state: 'visible', timeout: 5000 })
      await page.keyboard.press('Escape')
      await page.waitForTimeout(200)
      assert.equal(await paletteDlg.count(), 0, 'Escape closed top-most CommandPalette')
      assert.ok((await editArea.inputValue()).includes('CtrlK 未保存保护检验'), 'Escape did not close underlying PuEditDrawer or lose edits')

      // Re-open CommandPalette and pick a Pu -> triggers unsaved confirm instead of silent discard
      await page.keyboard.press('Control+k')
      await paletteDlg.waitFor({ state: 'visible', timeout: 5000 })
      const comboPu = paletteDlg.getByRole('combobox')
      await comboPu.fill('验证原则谱')
      await page.waitForTimeout(180)
      await comboPu.press('Enter')
      await page.waitForTimeout(250)
      assert.ok(((await page.textContent('body')) || '').includes('还有未保存的修改'), 'Ctrl+K Pu switch intercepted by unsaved dirty guard')
      await page.getByRole('button', { name: '继续编辑' }).click()
      await page.waitForTimeout(150)
      assert.ok((await editArea.inputValue()).includes('CtrlK 未保存保护检验'), '继续编辑 preserved draft after Ctrl+K guard')
      await editDrawer.getByRole('button', { name: '关闭', exact: true }).click()
      await page.getByRole('button', { name: '放弃改动' }).click()
      await page.waitForTimeout(200)

      await page.keyboard.press('Control+k')
      await paletteDlg.waitFor({ state: 'visible', timeout: 5000 })
      const combo = paletteDlg.getByRole('combobox')
      await combo.fill('外观')
      await page.waitForTimeout(180)
      await combo.press('Enter')
      await page.waitForTimeout(300)
      assert.equal(await paletteDlg.count(), 0, 'CommandPalette closes after Enter selection')
      assert.ok(((await page.textContent('body')) || '').includes('素雅笺纸'), 'Ctrl+K navigated to /settings/appearance')
      record('hecan-suiji-and-command-palette', true, `hecanSession=${hecanSessionId || 'ok'}, suijiIsolated=true, ctrlKEsc+dirtyGuard+nav=ok`)
    }

    // 16. NEW · dual-style-vfx-and-consult-abort
    if (wantJourney('dual-style-vfx-and-consult-abort')) {
      await page.getByRole('button', { name: '设置', exact: true }).click()
      await page.getByRole('button', { name: '外观' }).click()
      await page.waitForTimeout(250)
      await page.getByRole('button', { name: /素雅笺纸/ }).click()
      await page.waitForTimeout(200)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'paper', 'data-style switched to paper')
      await page.getByRole('button', { name: /^今日/ }).click()
      await page.waitForTimeout(250)
      assert.equal(await page.locator('canvas[data-particle-preset]').count(), 0, 'paper style omits SpiritParticles canvas')
      await page.getByRole('button', { name: '设置', exact: true }).click()
      await page.getByRole('button', { name: '外观' }).click()
      await page.waitForTimeout(200)
      await page.getByRole('button', { name: /星穹五行/ }).click()
      await page.waitForTimeout(200)
      assert.equal(await page.evaluate(() => document.documentElement.dataset.style), 'astral', 'data-style restored to astral')

      // Slow stream [STOP] cross-session isolation + abort check
      await page.getByRole('button', { name: '问事', exact: true }).click()
      await page.getByRole('button', { name: '新问事', exact: true }).click()
      await page.waitForTimeout(250)
      await page.getByPlaceholder(/继续追问/).fill('启动慢流后验证隔离并中止 [STOP]')
      await page.getByRole('button', { name: '发送' }).click()
      const stopBtn = page.getByRole('button', { name: '停止', exact: true })
      await stopBtn.waitFor({ state: 'visible', timeout: 8000 })
      // Switch to an idle session and verify its composer still shows 发送 (not 停止)
      await page.getByText('结合当前节奏').first().click()
      await page.waitForTimeout(200)
      assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isVisible(), true, 'idle session keeps 发送 button while another session streams')
      assert.equal(await page.getByRole('button', { name: '停止', exact: true }).count(), 0, 'idle session does not render 停止 from another streaming session')
      // Switch back to the streaming 新问事 session item (excluding the top 新问事 create button) and abort cleanly
      await page.locator('aside').nth(1).locator('button').filter({ hasText: '新问事' }).filter({ hasText: '轮' }).first().click()
      await stopBtn.waitFor({ state: 'visible', timeout: 8000 })
      await stopBtn.click()
      await page.waitForFunction(
        () => {
          const t = document.body.textContent || ''
          return t.includes('已停止生成')
        },
        null,
        { timeout: 8000 },
      )
      await page.waitForTimeout(300)
      record('dual-style-vfx-and-consult-abort', true, 'astral/paper toggle + zero canvas in paper + cross-session stream isolation + [STOP] abort verified')
    }

    // 17. touch-catchup-backup-restart (+ post-restart readback for tool evidence & synastry after profile deletion)
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '扫描目录' }).click()
    const scanDelBtn = page.getByRole('button', { name: /移除扫描目录/ }).first()
    assert.ok(await scanDelBtn.isVisible(), 'scan dir delete button has accessible label')
    await scanDelBtn.click()
    await page.waitForTimeout(350)
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '事记' }).click()
    await page.waitForTimeout(250)
    const frozenBadgesBeforeReload = await page.getByText('已冻结', { exact: true }).count()
    report.knownBugsObserved.staleShijiAfterScanDirRemove = frozenBadgesBeforeReload === 0
    assert.ok(frozenBadgesBeforeReload >= 1, 'removing scan dir immediately shows 已冻结 without reload')
    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForTimeout(350)
    const frozenBadgesAfterReload = await page.getByText('已冻结', { exact: true }).count()
    assert.ok(frozenBadgesAfterReload >= 1, `removing scan dir freezes shiji badge after reload (got ${frozenBadgesAfterReload})`)

    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: '定时与通知' }).click()
    await page.waitForTimeout(250)
    assert.ok(((await page.textContent('body')) || '').includes('桌面壳系统通知'), 'settings shows active desktop-loopback notification channel')
    const notifyCountBefore = receivedNotifications.length
    await page.getByRole('button', { name: '发送测试通知' }).click()
    await page.waitForTimeout(400)
    assert.equal(receivedNotifications.length, notifyCountBefore + 1, 'test notification delivered via loopback Bearer endpoint')
    const rikkeCard = page.locator('div').filter({ has: page.getByText('早间日课', { exact: true }) }).filter({ has: page.locator('input[type="time"]') }).last()
    const rikkeTimeInput = rikkeCard.locator('input[type="time"]')
    await rikkeTimeInput.fill('00:00')
    await rikkeTimeInput.blur()
    await page.waitForTimeout(450)

    await page.close()
    await context.close()
    await srv.close()
    assert.equal(await checkPortFree(chosenPort), true, `port ${chosenPort} released before catchup restart`)

    srv = await createXuanshuServer({
      home: tempHome,
      port: chosenPort,
      horosaPort,
      webDistDir: DEFAULT_DIST,
      enableScheduler: true,
      autoStartHorosa: withRealHorosa,
      notifyUrl,
      notifyToken,
    })
    report.doctor.afterCatchupRestart = await doctorCheck(srv.url, tempHome)

    let catchupReady = false
    for (let i = 0; i < 60; i++) {
      await sleep(250)
      const tRes = await (await fetch(`${srv.url}/api/touch`)).json()
      if ((tRes.entries || []).some((e) => e.kind === 'rikke' && e.isCatchup)) {
        catchupReady = true
        break
      }
    }
    assert.equal(catchupReady, true, 'startup catchup generated missed rikke entry marked isCatchup')
    assert.ok(receivedNotifications.some((n) => n.title.includes('早间日课')), 'catchup rikke dispatched desktop loopback notification')
    if (withRealHorosa) {
      const hStart = await (await fetch(`${srv.url}/api/horosa/start`, { method: 'POST' })).json()
      assert.equal(hStart.ok, true, `real horosa restarted ok (${hStart.detail})`)
      const genReal = await (await fetch(`${srv.url}/api/touch/generate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'rikke' }),
      })).json()
      assert.equal(genReal.ok, true, 'regenerated rikke with real horosa huangli')
      const rikkeReal = genReal.entry
      assert.ok(rikkeReal?.skeleton?.liuri && !rikkeReal.skeleton.liuri.includes('先收拢确定事项'), `real horosa_cn_huangli populated rikke skeleton (got ${rikkeReal?.skeleton?.liuri})`)
    }

    const context2 = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page2 = await context2.newPage()
    page2.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(redactText(m.text(), secretRegistry)) })
    page2.on('pageerror', (e) => report.pageErrors.push(redactText(e.message, secretRegistry)))

    await page2.goto(srv.url, { waitUntil: 'networkidle' })
    await page2.waitForTimeout(450)
    const catchupBody = (await page2.textContent('body')) || ''
    assert.ok(catchupBody.includes('早间日课') && catchupBody.includes('补') && catchupBody.includes('00:00'), 'catchup badge 补 and updated 00:00 time visible on Today')
    await capture(page2, '11-today-catchup')
    await page2.getByText('早间日课').first().click()
    await page2.waitForTimeout(350)
    assert.ok(await page2.getByRole('dialog').last().isVisible(), 'TouchDetailDrawer opens')
    await page2.getByRole('dialog').last().getByRole('button', { name: '关闭抽屉' }).click()
    if (report.uiChecks.lazyChunks?.openedOverlays) {
      report.uiChecks.lazyChunks.openedOverlays.push('TouchDetailDrawer')
    }

    await page2.getByRole('button', { name: '设置', exact: true }).click()
    await page2.getByRole('button', { name: '数据与备份' }).click()
    await page2.getByRole('button', { name: '一键备份' }).first().click()
    const nestedBad = join(dataDir, 'nested-backup-bad')
    const errsBeforeNested = report.consoleErrors.length
    await page2.getByRole('dialog').last().locator('input').fill(nestedBad)
    await page2.getByRole('dialog').last().getByRole('button', { name: '开始备份' }).click()
    await page2.waitForTimeout(400)
    assert.equal(existsSync(nestedBad), false, 'nested backup inside dataDir rejected')
    if (report.consoleErrors.length > errsBeforeNested) {
      const added = report.consoleErrors.slice(errsBeforeNested)
      report.consoleErrors = report.consoleErrors.slice(0, errsBeforeNested)
      for (const errLine of added) {
        if (errLine.includes('400 (Bad Request)')) report.expectedConsoleErrors.push(errLine)
        else report.consoleErrors.push(errLine)
      }
    }

    await page2.getByRole('dialog').last().locator('input').fill(backupTarget)
    await page2.getByRole('dialog').last().getByRole('button', { name: '开始备份' }).click()
    await page2.waitForTimeout(800)
    const backupEntries = readdirSync(backupTarget)
    assert.ok(backupEntries.length >= 1, 'external backup dir created')
    const latestBackup = join(backupTarget, backupEntries[0])
    const backedUpFiles = collectFiles(latestBackup)
    assert.ok(backedUpFiles.includes('SHA256SUMS.txt'), 'backup includes SHA256SUMS.txt')
    assert.ok(!backedUpFiles.some((f) => f.toLowerCase().includes('credential') || f.toLowerCase().startsWith('horosa/')), 'backup excludes credentials and horosa')

    const sumsLines = readFileSync(join(latestBackup, 'SHA256SUMS.txt'), 'utf8').trim().split(/\r?\n/).filter(Boolean)
    assert.ok(sumsLines.length >= 3, `SHA256SUMS.txt has ${sumsLines.length} entries`)
    let secretLeaked = false
    for (const line of sumsLines) {
      const m = /^([a-f0-9]{64})\s+\*?(.+)$/i.exec(line.trim())
      assert.ok(m, `valid SHA256SUMS line: ${line}`)
      const targetFile = join(latestBackup, m[2])
      assert.equal(sha256File(targetFile), m[1].toLowerCase(), `SHA-256 matches for ${m[2]}`)
      const buf = readFileSync(targetFile)
      for (const sec of secretRegistry) {
        if (buf.includes(Buffer.from(sec))) secretLeaked = true
      }
    }
    assert.equal(secretLeaked, false, 'no known secret ever appears inside any backup file')
    report.persistence.backupFilesCount = backedUpFiles.length
    report.persistence.verifiedHashes = sumsLines.length
    await capture(page2, '12-settings-backup')

    await page2.close()
    await context2.close()
    await srv.close()
    assert.equal(await checkPortFree(chosenPort), true, `port ${chosenPort} released before final restart`)

    srv = await createXuanshuServer({
      home: tempHome,
      port: chosenPort,
      horosaPort,
      webDistDir: DEFAULT_DIST,
      enableScheduler: false,
      autoStartHorosa: withRealHorosa,
      notifyUrl,
      notifyToken,
    })
    report.doctor.finalRestart = await doctorCheck(srv.url, tempHome)
    registerSecret(readHorosaMcpToken(dataDir))

    const context3 = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page3 = await context3.newPage()
    page3.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(redactText(m.text(), secretRegistry)) })
    page3.on('pageerror', (e) => report.pageErrors.push(redactText(e.message, secretRegistry)))

    await page3.goto(srv.url, { waitUntil: 'networkidle' })
    await page3.waitForFunction(
      () => {
        const text = document.body.textContent || ''
        return text.includes('1998-11-23') && text.includes('伴侣')
      },
      null,
      { timeout: 8000 },
    )
    const restartedHomeText = (await page3.textContent('body')) || ''
    assert.ok(restartedHomeText.includes('1998-11-23'), 'birth info survived final restart')
    assert.ok(restartedHomeText.includes('伴侣'), 'secondary bazi profile survived final restart')
    await page3.getByRole('button', { name: '删除命盘 伴侣' }).click()
    await page3.getByRole('button', { name: '确认删除' }).click()
    await page3.getByRole('button', { name: /^伴侣/ }).waitFor({ state: 'detached', timeout: 8000 })
    assert.equal(await page3.getByRole('button', { name: /^伴侣/ }).count(), 0, 'secondary bazi profile deleted cleanly')

    await page3.getByRole('button', { name: '问事', exact: true }).click()
    await page3.waitForFunction(
      () => (document.body.textContent || '').includes('结合当前节奏'),
      null,
      { timeout: 8000 },
    )
    assert.ok(((await page3.textContent('body')) || '').includes('结合当前节奏'), 'consult sessions survived final restart')

    // 验证技法依据卡跨重启回读
    await page3.goto(`${srv.url}/consult/${encodeURIComponent(horosaToolSessionId)}`, { waitUntil: 'networkidle' })
    const restartedToolStrip = page3.locator('button[aria-expanded]').filter({ hasText: 'horosa_cn_huangli' }).first()
    await restartedToolStrip.waitFor({ state: 'visible', timeout: 8000 })
    assert.ok(await restartedToolStrip.isVisible(), 'ToolCallStrip survived server restart')
    await restartedToolStrip.click()
    await page3.waitForFunction(
      () => {
        const text = document.body.textContent || ''
        return text.includes('来源工具：') && text.includes('依据已取')
      },
      null,
      { timeout: 8000 },
    )
    const restartedToolText = (await page3.textContent('body')) || ''
    assert.ok(restartedToolText.includes('来源工具：') && restartedToolText.includes('依据已取'), 'expanded ToolCallStrip readable after restart')

    // 验证删除第二份档案并重启服务后，合盘历史会话与依据胶囊仍完整可读
    await page3.goto(`${srv.url}/consult/${encodeURIComponent(synastrySessionId)}`, { waitUntil: 'networkidle' })
    const restartedCapsule = page3.getByRole('button', { name: /本次依据/ }).filter({ hasText: '合盘对照 2 人' }).first()
    await restartedCapsule.waitFor({ state: 'visible', timeout: 8000 })
    assert.ok(((await restartedCapsule.textContent()) || '').includes('合盘对照 2 人'), 'synastry ContextCapsule pill survived partner deletion + restart')
    await restartedCapsule.click()
    await page3.waitForFunction(
      () => {
        const text = document.body.textContent || ''
        return (
          text.includes('本人') &&
          text.includes('伴侣') &&
          text.includes('1995-03-09') &&
          text.includes('此合盘对照快照已独立随会话持久化保存')
        )
      },
      null,
      { timeout: 8000 },
    )
    const restartedSynText = (await page3.textContent('body')) || ''
    assert.ok(
      restartedSynText.includes('本人') &&
      restartedSynText.includes('伴侣') &&
      restartedSynText.includes('1995-03-09') &&
      restartedSynText.includes('此合盘对照快照已独立随会话持久化保存'),
      'full synastry snapshot remains readable after deleting secondary profile and restarting server',
    )

    await page3.getByRole('button', { name: '档案', exact: true }).click()
    await page3.getByRole('tab', { name: '谱' }).click()
    await page3.waitForTimeout(250)
    assert.ok(((await page3.textContent('body')) || '').includes('验证原则谱'), 'pu survived final restart')
    await page3.getByRole('button', { name: /藏库/ }).click()
    await page3.waitForTimeout(250)
    assert.ok(((await page3.textContent('body')) || '').includes('合成私人笔记'), 'cang entry survived final restart')
    await capture(page3, '13-after-restart-verify')

    const roDb = new DatabaseSync(report.doctor.finalRestart.dbPath, { readOnly: true })
    const sessionsCount = roDb.prepare('SELECT COUNT(*) AS c FROM sessions').get().c
    const messagesCount = roDb.prepare('SELECT COUNT(*) AS c FROM messages').get().c
    const errorMsgCount = roDb.prepare("SELECT COUNT(*) AS c FROM messages WHERE status = 'error'").get().c
    const toolCallMsgCount = roDb.prepare("SELECT COUNT(*) AS c FROM messages WHERE tool_calls_json LIKE '%horosa_cn_huangli%'").get().c
    const synastrySessRow = roDb.prepare('SELECT synastry_json FROM sessions WHERE id = ?').get(synastrySessionId)
    const shijiCount = roDb.prepare('SELECT COUNT(*) AS c FROM shiji_entries').get().c
    const frozenShijiCount = roDb.prepare('SELECT COUNT(*) AS c FROM shiji_entries WHERE frozen_at IS NOT NULL').get().c
    const bestOfAdoptedCount = roDb.prepare('SELECT COUNT(*) AS c FROM bestof_runs WHERE adopted_candidate_id IS NOT NULL').get().c
    const providersCount = roDb.prepare("SELECT COUNT(*) AS c FROM providers WHERE name = '离线验证模型'").get().c
    const rikkeRow = roDb.prepare("SELECT is_catchup, unread FROM touch_ledger WHERE kind = 'rikke' LIMIT 1").get()
    roDb.close()
    assert.ok(sessionsCount >= 4 && messagesCount >= 10, `SQLite sessions=${sessionsCount}, messages=${messagesCount}`)
    assert.ok(errorMsgCount >= 1, 'reasoning-exhausted turn stored with status=error')
    assert.ok(toolCallMsgCount >= 1, 'horosa tool call evidence persisted in messages.tool_calls_json')
    assert.ok(synastrySessRow?.synastry_json && synastrySessRow.synastry_json.includes('伴侣'), 'synastry snapshot persisted in sessions.synastry_json')
    assert.ok(shijiCount >= 2 && frozenShijiCount >= 2, `SQLite shiji=${shijiCount}, frozen=${frozenShijiCount}`)
    assert.ok(bestOfAdoptedCount >= 2, `bestof adopted runs persisted (got ${bestOfAdoptedCount})`)
    assert.equal(providersCount, 1, 'custom provider persisted across restart')
    assert.equal(rikkeRow?.is_catchup, 1, 'rikke is_catchup persisted as 1')
    assert.equal(rikkeRow?.unread, 0, 'rikke unread persisted as 0 after reading')
    assert.ok(readFileSync(puContentFile, 'utf8').includes('遇到高消耗周期优先保证睡眠与书面确认'), 'sediment persisted on disk')
    assert.ok(readFileSync(join(dataDir, 'digao', 'digao.md'), 'utf8').includes('proj-alpha'), 'digao.md persisted on disk')
    assert.ok(existsSync(join(dataDir, 'skills', '验证配方', 'SKILL.md')) || readdirSync(join(dataDir, 'skills')).some((n) => !n.startsWith('_') && existsSync(join(dataDir, 'skills', n, 'SKILL.md'))), 'exported recipe SKILL.md persisted on disk')
    report.persistence.sqlite = {
      sessionsCount,
      messagesCount,
      errorMsgCount,
      toolCallMsgCount,
      synastryPersisted: true,
      shijiCount,
      frozenShijiCount,
      bestOfAdoptedCount,
      providersCount,
      rikkeRow,
      notificationsDelivered: receivedNotifications.length,
    }
    record(
      'touch-catchup-backup-restart',
      true,
      `hashes=${sumsLines.length}, sessions=${sessionsCount}, messages=${messagesCount}, toolCards=${toolCallMsgCount}, synastryPostDelete=ok, frozen=${frozenShijiCount}, bestof=${bestOfAdoptedCount}, rikkeRead=${rikkeRow.unread === 0}, notify=${receivedNotifications.length}`,
    )

    assert.equal(report.consoleErrors.length, 0, `unexpected console errors: ${report.consoleErrors.join('; ')}`)
    assert.equal(report.pageErrors.length, 0, `page errors: ${report.pageErrors.join('; ')}`)
    record('zero-unexpected-browser-errors', true, `0 unexpected console errors (${report.expectedConsoleErrors.length} expected 400: _base guard + rejected nested backup), 0 page errors`)
    report.ok = true
  } catch (err) {
    report.error = redactText(err instanceof Error ? err.message : String(err), secretRegistry)
    record('journey-aborted', false, report.error)
    process.exitCode = 1
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (srv) await srv.close().catch(() => {})
    if (notifySrv) await notifySrv.close().catch(() => {})
    if (mockLlm) await mockLlm.close().catch(() => {})
    if (mockMcp) await mockMcp.close().catch(() => {})
    // 清理临时 home 前抓取可能生成的 horosa-mcp.token，确保报告与日志零泄露
    if (dataDir) registerSecret(readHorosaMcpToken(dataDir))

    report.cleanup.portReleased = chosenPort ? await checkPortFree(chosenPort) : true
    if (mockMcp) {
      report.cleanup.mockMcpPortReleased = await checkPortFree(mockMcp.port)
    }
    if (withRealHorosa) {
      await sleep(500)
      report.cleanup.horosaPortReleased = await checkPortFree(horosaPort)
    }
    rmSync(scratchRoot, { recursive: true, force: true })
    report.cleanup.tempHomeRemoved = !existsSync(scratchRoot)
    report.finishedAt = new Date().toISOString()

    const safeReport = redactValue(report, secretRegistry)
    const reportJson = JSON.stringify(safeReport, null, 2)
    assertNoSecrets(reportJson, secretRegistry, 'report.json')
    writeFileSync(join(outDir, 'report.json'), reportJson, 'utf8')
    safeLog(`\nReport saved: ${join(outDir, 'report.json')}`)
    safeLog(`Cleanup: portReleased=${report.cleanup.portReleased}${mockMcp ? `, mockMcpPortReleased=${report.cleanup.mockMcpPortReleased}` : ''}, tempHomeRemoved=${report.cleanup.tempHomeRemoved}`)
    safeLog(`Known bugs observed: ${JSON.stringify(safeReport.knownBugsObserved)}`)
    const allPortsReleased = report.cleanup.portReleased && (report.cleanup.mockMcpPortReleased !== false)
    if (!report.ok || !allPortsReleased) process.exitCode = 1
  }
}

await main()
