#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createDesktopNotifyServer } from '../../../../packages/xuanshu-desktop/src/notify-server.mjs'
import { createXuanshuServer } from '../../../../packages/xuanshu-server/src/server.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..', '..', '..')
const DEFAULT_DIST = join(REPO_ROOT, 'packages', 'xuanshu-web', 'dist')
const FALLBACK_PW_DIR = 'C:/Users/Administrator/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'

const args = process.argv.slice(2)
if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Usage: node .agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs [options]',
    '',
    'Options:',
    '  --out <dir>              Evidence output directory (default: ux-reports/verify-xuanshu-v2-<timestamp>)',
    '  --playwright-dir <dir>   Path to playwright package directory',
    '  --channel <name>         Browser channel override (default: msedge when installed)',
    '  --headed                 Launch browser with visible window',
    '  --with-real-horosa       Start real local horosa-skill v0.57.0 MCP and verify bazi + huangli',
    '  --help                   Show this help',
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
      if (existsSync(cjsEntry)) {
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

function getFreePort(host = '127.0.0.1') {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer()
    srv.once('error', rejectPort)
    srv.listen(0, host, () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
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
    const sys = String(parsed.messages?.[0]?.content || '')
    const lastUser = [...(parsed.messages || [])].reverse().find((m) => m.role === 'user')?.content || ''
    capturedRequests.push({
      url: req.url,
      stream: Boolean(parsed.stream),
      maxTokens: parsed.max_tokens,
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

    if (lastUser.includes('[EXHAUST]')) {
      send({ choices: [{ delta: { role: 'assistant', reasoning_content: '正在展开超长推理链条…' } }] })
      await sleep(300)
      send({ choices: [{ delta: {}, finish_reason: 'length' }] })
      res.write('data: [DONE]\n\n')
      res.end()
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

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const addr = server.address()
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    capturedRequests,
    close: () => new Promise((resolveClose) => server.close(() => resolveClose())),
  }
}

async function doctorCheck(baseUrl, expectedHome) {
  const res = await fetch(`${baseUrl}/api/health`)
  assert.equal(res.status, 200, 'health endpoint returns 200')
  const health = await res.json()
  assert.equal(health.ok, true, 'health.ok is true')
  assert.equal(health.isolatedFromDsh, true, 'server reports isolatedFromDsh')
  assert.ok(health.schemaVersion >= 2, `schemaVersion >= 2 (got ${health.schemaVersion})`)
  assert.equal(health.ftsEnabled, true, 'FTS5 search enabled')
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

  const withRealHorosa = args.includes('--with-real-horosa')
  const syntheticApiKey = `sk-verify-${createHash('sha256').update(stamp).digest('hex').slice(0, 16)}`
  const notifyToken = `nt-verify-${createHash('sha256').update(`${stamp}-n`).digest('hex').slice(0, 16)}`
  const receivedNotifications = []
  const report = {
    startedAt: new Date().toISOString(),
    outDir,
    mode: withRealHorosa ? 'real-horosa-v0.57.0+mock-llm' : 'isolated-mock-reasoning-llm',
    browser: null,
    doctor: {},
    steps: [],
    knownBugsObserved: {},
    consoleErrors: [],
    expectedConsoleErrors: [],
    pageErrors: [],
    persistence: {},
    cleanup: {},
    ok: false,
  }

  const record = (name, ok, detail = '') => {
    report.steps.push({ name, ok, detail })
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`)
  }

  const capture = async (page, label) => {
    await page.screenshot({ path: join(screensDir, `${label}.png`) })
    const aria = await page.locator('body').ariaSnapshot()
    writeFileSync(join(screensDir, `${label}.aria.txt`), aria, 'utf8')
  }

  let mockLlm = null
  let notifySrv = null
  let notifyUrl = null
  let srv = null
  let browser = null
  let chosenPort = null
  let horosaPort = 8765

  try {
    mockLlm = await startMockReasoningLlm()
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
    const dataDir = srv.dataDir
    report.doctor.initial = await doctorCheck(srv.url, tempHome)
    assert.equal(report.doctor.initial.notifyChannel, 'desktop-loopback', 'notifyChannel reports desktop-loopback')
    record('doctor-initial', true, `url=${srv.url} schema=v${report.doctor.initial.schemaVersion} notify=desktop-loopback${withRealHorosa ? ` horosaPort=${horosaPort}` : ''}`)

    const pw = await loadPlaywright()
    const edgeExe = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
    const channel = readFlag('--channel', existsSync(edgeExe) ? 'msedge' : undefined)
    browser = await pw.chromium.launch({
      headless: !args.includes('--headed'),
      ...(channel ? { channel } : {}),
    })
    report.browser = channel || 'playwright-chromium'

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    page.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()) })
    page.on('pageerror', (e) => report.pageErrors.push(e.message))

    const now = new Date()
    const todayDatePrefix = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日`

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
      await page.waitForTimeout(550)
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

    // Multi-person bazi profile add -> switch -> verify
    await page.getByRole('button', { name: '新增命盘' }).click()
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
    // Switch back to 本人
    await page.getByRole('button', { name: /^本人/ }).click()
    await page.waitForTimeout(450)
    assert.ok(((await page.textContent('body')) || '').includes('1998-11-23'), 'switching back to 本人 restores 1998-11-23 chart')
    record('coldstart-bazi-and-edit', true, 'prefill+customCoords+multiProfile verified, no MOCK_BAZI leak, single archive edit button')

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
    assert.ok(!provApiText.includes(syntheticApiKey), 'plaintext API key never returned by API')
    await capture(page, '03-settings-model')
    if (withRealHorosa) {
      await page.getByRole('button', { name: '玄学底座' }).click()
      await page.waitForTimeout(400)
      const hBody = (await page.textContent('body')) || ''
      assert.ok(hBody.includes('回环就绪') && hBody.includes('0.57.0'), 'settings horosa page reports 回环就绪 v0.57.0')
      await capture(page, '03b-settings-horosa-ready')
    }
    record('model-config-key-isolation', true, 'secret absent in UI and API')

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
    await page.getByText('结合当前节奏').first().click()
    await page.waitForTimeout(350)
    record('consult-reasoning-stream-and-errors', true, `maxTokens=${streamReq.maxTokens}, FTS5 + exhaust + trunc verified`)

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
    await page.getByRole('button', { name: '发起 2 路合参' }).click()
    await page.getByRole('button', { name: '确认发起合参' }).click()
    await page.waitForTimeout(1200)
    const judgeFallbackText = (await page.textContent('body')) || ''
    assert.ok(judgeFallbackText.includes('结构化判定不可用'), 'invalid judge JSON triggers fallback when >=2 lanes succeed')
    await page.getByRole('button', { name: '采用这一路' }).first().click()
    await page.waitForTimeout(350)
    await capture(page, '09-bestof-round')
    record('bestof-concurrent-fallback', true, `lane2OutageIsolated + invalidJudgeFallback + adopted, failedAdoptBtnBug=${report.knownBugsObserved.bestOfFailedCandidateAdoptEnabled}`)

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
    page2.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()) })
    page2.on('pageerror', (e) => report.pageErrors.push(e.message))

    await page2.goto(srv.url, { waitUntil: 'networkidle' })
    await page2.waitForTimeout(450)
    const catchupBody = (await page2.textContent('body')) || ''
    assert.ok(catchupBody.includes('早间日课') && catchupBody.includes('补') && catchupBody.includes('00:00'), 'catchup badge 补 and updated 00:00 time visible on Today')
    await capture(page2, '11-today-catchup')
    await page2.getByText('早间日课').first().click()
    await page2.waitForTimeout(350)
    assert.ok(await page2.getByRole('dialog').last().isVisible(), 'TouchDetailDrawer opens')
    await page2.getByRole('dialog').last().getByRole('button', { name: '关闭抽屉' }).click()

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
      if (readFileSync(targetFile).includes(Buffer.from(syntheticApiKey))) secretLeaked = true
    }
    assert.equal(secretLeaked, false, 'synthetic API key never appears inside any backup file')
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
    const context3 = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page3 = await context3.newPage()
    page3.on('console', (m) => { if (m.type() === 'error') report.consoleErrors.push(m.text()) })
    page3.on('pageerror', (e) => report.pageErrors.push(e.message))

    await page3.goto(srv.url, { waitUntil: 'networkidle' })
    await page3.waitForTimeout(400)
    assert.ok(((await page3.textContent('body')) || '').includes('1998-11-23'), 'birth info survived final restart')
    assert.ok(((await page3.textContent('body')) || '').includes('伴侣'), 'secondary bazi profile survived final restart')
    await page3.getByRole('button', { name: '删除命盘 伴侣' }).click()
    await page3.getByRole('button', { name: '确认删除' }).click()
    await page3.waitForTimeout(400)
    assert.equal(await page3.getByRole('button', { name: /^伴侣/ }).count(), 0, 'secondary bazi profile deleted cleanly')
    await page3.getByRole('button', { name: '问事', exact: true }).click()
    await page3.waitForTimeout(350)
    assert.ok(((await page3.textContent('body')) || '').includes('结合当前节奏'), 'consult sessions survived final restart')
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
    const shijiCount = roDb.prepare('SELECT COUNT(*) AS c FROM shiji_entries').get().c
    const frozenShijiCount = roDb.prepare('SELECT COUNT(*) AS c FROM shiji_entries WHERE frozen_at IS NOT NULL').get().c
    const bestOfAdoptedCount = roDb.prepare('SELECT COUNT(*) AS c FROM bestof_runs WHERE adopted_candidate_id IS NOT NULL').get().c
    const providersCount = roDb.prepare("SELECT COUNT(*) AS c FROM providers WHERE name = '离线验证模型'").get().c
    const rikkeRow = roDb.prepare("SELECT is_catchup, unread FROM touch_ledger WHERE kind = 'rikke' LIMIT 1").get()
    roDb.close()
    assert.ok(sessionsCount >= 2 && messagesCount >= 8, `SQLite sessions=${sessionsCount}, messages=${messagesCount}`)
    assert.ok(errorMsgCount >= 1, 'reasoning-exhausted turn stored with status=error')
    assert.ok(shijiCount >= 2 && frozenShijiCount >= 2, `SQLite shiji=${shijiCount}, frozen=${frozenShijiCount}`)
    assert.ok(bestOfAdoptedCount >= 2, `bestof adopted runs persisted (got ${bestOfAdoptedCount})`)
    assert.equal(providersCount, 1, 'custom provider persisted across restart')
    assert.equal(rikkeRow?.is_catchup, 1, 'rikke is_catchup persisted as 1')
    assert.equal(rikkeRow?.unread, 0, 'rikke unread persisted as 0 after reading')
    assert.ok(readFileSync(puContentFile, 'utf8').includes('遇到高消耗周期优先保证睡眠与书面确认'), 'sediment persisted on disk')
    assert.ok(readFileSync(join(dataDir, 'digao', 'digao.md'), 'utf8').includes('proj-alpha'), 'digao.md persisted on disk')
    assert.ok(existsSync(join(dataDir, 'skills', '验证配方', 'SKILL.md')) || readdirSync(join(dataDir, 'skills')).some((n) => !n.startsWith('_') && existsSync(join(dataDir, 'skills', n, 'SKILL.md'))), 'exported recipe SKILL.md persisted on disk')
    report.persistence.sqlite = { sessionsCount, messagesCount, errorMsgCount, shijiCount, frozenShijiCount, bestOfAdoptedCount, providersCount, rikkeRow, notificationsDelivered: receivedNotifications.length }
    record('touch-catchup-backup-restart', true, `hashes=${sumsLines.length}, sessions=${sessionsCount}, messages=${messagesCount}, frozen=${frozenShijiCount}, bestof=${bestOfAdoptedCount}, rikkeRead=${rikkeRow.unread === 0}, notify=${receivedNotifications.length}`)

    assert.equal(report.consoleErrors.length, 0, `unexpected console errors: ${report.consoleErrors.join('; ')}`)
    assert.equal(report.pageErrors.length, 0, `page errors: ${report.pageErrors.join('; ')}`)
    record('zero-unexpected-browser-errors', true, `0 unexpected console errors (${report.expectedConsoleErrors.length} expected 400: _base guard + rejected nested backup), 0 page errors`)
    report.ok = true
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err)
    record('journey-aborted', false, report.error)
    process.exitCode = 1
  } finally {
    if (browser) await browser.close().catch(() => {})
    if (srv) await srv.close().catch(() => {})
    if (notifySrv) await notifySrv.close().catch(() => {})
    if (mockLlm) await mockLlm.close().catch(() => {})
    report.cleanup.portReleased = chosenPort ? await checkPortFree(chosenPort) : true
    if (withRealHorosa) {
      await sleep(500)
      report.cleanup.horosaPortReleased = await checkPortFree(horosaPort)
    }
    rmSync(scratchRoot, { recursive: true, force: true })
    report.cleanup.tempHomeRemoved = !existsSync(scratchRoot)
    report.finishedAt = new Date().toISOString()
    writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
    console.log(`\nReport saved: ${join(outDir, 'report.json')}`)
    console.log(`Cleanup: portReleased=${report.cleanup.portReleased}, tempHomeRemoved=${report.cleanup.tempHomeRemoved}`)
    console.log(`Known bugs observed: ${JSON.stringify(report.knownBugsObserved)}`)
    if (!report.ok || !report.cleanup.portReleased) process.exitCode = 1
  }
}

await main()
