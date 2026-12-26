#!/usr/bin/env node
/**
 * End-to-end headless Agent CLI verification script (Spec #113 / #121).
 *
 * Drives real `xuanshu` CLI subprocesses against an isolated temp home (zero desktop app),
 * checks every ADR-0019 contract, verifies read-back parity via `createXuanshuServer`,
 * releases all managed horosa processes/ports, and deletes temp directories in `finally`.
 *
 * Usage:
 *   node scripts/verify-agent-cli.mjs
 *   node scripts/verify-agent-cli.mjs --with-real-horosa
 *   node scripts/verify-agent-cli.mjs --out <dir>
 *   node scripts/verify-agent-cli.mjs --port <n>
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const CLI_ENTRY = join(REPO_ROOT, 'packages', 'xuanshu-cli', 'src', 'cli.mjs')
const CORE_SRC = join(REPO_ROOT, 'packages', 'xuanshu-core', 'src')
const STUB_MCP = join(HERE, 'fixtures', 'stub-agent-horosa-mcp.mjs')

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

const CORE_HOOK_URL = `data:text/javascript;base64,${Buffer.from([
  "import { registerHooks } from 'node:module'",
  `const SPECIFIER_MAP = ${JSON.stringify(SPECIFIER_MAP)}`,
  'registerHooks({',
  '  resolve(specifier, context, nextResolve) {',
  '    if (Object.hasOwn(SPECIFIER_MAP, specifier)) {',
  '      return { url: SPECIFIER_MAP[specifier], shortCircuit: true }',
  '    }',
  '    return nextResolve(specifier, context)',
  '  },',
  '})',
].join('\n'), 'utf8').toString('base64')}`

const {
  HOROSA_LAUNCHER_ENV,
  HOROSA_PORT,
  addProject,
  createPuStore,
  createRecipeStore,
  discoverLocalHorosaInstall,
  getTodayDateInZone,
  openXuanshuDb,
  refreshDigao,
  resolveDataDir,
  resolveHorosaLeasePath,
  scanProjectsIntoShiji,
} = await import('@xuanshu/core')
const { createXuanshuServer } = await import('../packages/xuanshu-server/src/server.mjs')

const args = process.argv.slice(2)

function readFlag(name, fallback = undefined) {
  const idx = args.indexOf(name)
  if (idx !== -1 && args[idx + 1] !== undefined) return args[idx + 1]
  return fallback
}

if (args.includes('--help') || args.includes('-h')) {
  console.log([
    'Usage: node scripts/verify-agent-cli.mjs [options]',
    '  --with-real-horosa   Use local horosa-skill v0.57.0 runtime instead of stub MCP',
    '  --port <n>           Override horosa-skill loopback port (default: ephemeral free port in stub mode, 8765 in real mode)',
    '  --out <dir>          Custom report output directory (default: ux-reports/verify-agent-cli-<timestamp>)',
  ].join('\n'))
  process.exit(0)
}

const withRealHorosa = args.includes('--with-real-horosa')
const explicitPortRaw = readFlag('--port')
const explicitPort = explicitPortRaw !== undefined ? Number(explicitPortRaw) : null
if (explicitPort !== null && (!Number.isInteger(explicitPort) || explicitPort < 1 || explicitPort > 65535)) {
  console.error(`[FAIL] invalid --port: ${explicitPortRaw}`)
  process.exit(1)
}

function getFreeLoopbackPort() {
  return new Promise((resolvePromise, reject) => {
    const srv = createNetServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePromise(port))
    })
  })
}

function checkPortFree(port) {
  return new Promise((resolvePromise) => {
    const srv = createNetServer()
    srv.unref()
    srv.once('error', () => resolvePromise(false))
    srv.listen(port, '127.0.0.1', () => {
      srv.close(() => resolvePromise(true))
    })
  })
}

function readTokenIfPresent(dataDir) {
  const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
  if (!existsSync(tokenPath)) return null
  try {
    const val = readFileSync(tokenPath, 'utf8').trim()
    return val || null
  } catch {
    return null
  }
}

function redact(text, secrets) {
  let out = String(text ?? '')
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join('[REDACTED]')
  }
  return out
}

function runCliSubprocess(cliArgs, { env = {}, timeoutMs = 45_000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    const childEnv = { ...process.env }
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete childEnv[k]
      else childEnv[k] = String(v)
    }

    const child = spawn(
      process.execPath,
      ['--import', CORE_HOOK_URL, CLI_ENTRY, ...cliArgs],
      {
        cwd: REPO_ROOT,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )

    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try { child.kill('SIGKILL') } catch { /* ignore */ }
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })

    child.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })

    child.once('exit', (exitCode, signal) => {
      clearTimeout(timer)
      if (timedOut) {
        reject(new Error(`xuanshu CLI timed out after ${timeoutMs}ms: ${cliArgs.join(' ')}`))
        return
      }
      const trimmed = stdout.trim()
      const lines = trimmed ? trimmed.split(/\r?\n/) : []
      let json = null
      let parseError = null
      try {
        json = JSON.parse(trimmed)
      } catch (err) {
        parseError = err instanceof Error ? err.message : String(err)
      }
      resolvePromise({ exitCode, signal, stdout, stderr, lines, json, parseError })
    })
  })
}

async function fetchJson(url) {
  const res = await fetch(url)
  const body = await res.json()
  return { status: res.status, body }
}

function isValidGanzhi(value) {
  return typeof value === 'string' && /^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/.test(value)
}

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const outDir = resolve(readFlag('--out', join(REPO_ROOT, 'ux-reports', `verify-agent-cli-${stamp}`)))
  mkdirSync(outDir, { recursive: true })

  if (withRealHorosa) {
    const installed = discoverLocalHorosaInstall()
    if (!installed.ok) {
      throw new Error(`--with-real-horosa requested, but local horosa-skill is not ready: ${installed.detail}`)
    }
  }

  const horosaPort = explicitPort ?? (withRealHorosa ? HOROSA_PORT : await getFreeLoopbackPort())
  const scratchRoot = mkdtempSync(join(tmpdir(), 'xuanshu-agent-cli-verify-'))
  const tempHome = join(scratchRoot, 'home')
  const noHorosaHome = join(scratchRoot, 'no-horosa-home')
  const workspaceDir = join(scratchRoot, 'workspace')
  const projectAlphaDir = join(workspaceDir, 'alpha-agent-proj')
  mkdirSync(tempHome, { recursive: true })
  mkdirSync(noHorosaHome, { recursive: true })
  mkdirSync(projectAlphaDir, { recursive: true })
  writeFileSync(join(projectAlphaDir, 'README.md'), '# alpha-agent-proj\nCLI end-to-end verification workspace\n', 'utf8')

  const dataDir = resolveDataDir({ home: tempHome })
  const noHorosaDataDir = resolveDataDir({ home: noHorosaHome })
  const dbPath = join(dataDir, 'xuanshu.db')
  const realDshPath = join(homedir(), '.dsh')
  const today = getTodayDateInZone('Asia/Shanghai')

  const stubLauncherJson = JSON.stringify([process.execPath, STUB_MCP])
  const cliEnvBase = withRealHorosa
    ? { [HOROSA_LAUNCHER_ENV]: undefined }
    : { [HOROSA_LAUNCHER_ENV]: stubLauncherJson, HOROSA_RUNTIME_ROOT: join(scratchRoot, 'no-runtime') }

  const secrets = []
  const captureSecrets = () => {
    const t = readTokenIfPresent(dataDir)
    if (t && !secrets.includes(t)) secrets.push(t)
  }

  const report = {
    startedAt: new Date().toISOString(),
    mode: withRealHorosa ? 'real-horosa-v0.57.0' : 'stub-horosa-mcp',
    horosaPort,
    outDir,
    invocations: 0,
    steps: [],
    cleanup: {},
    ok: false,
  }

  let serverHandle = null

  const run = async (cliArgs, { env = {}, expectedExit = 0, label, timeoutMs } = {}) => {
    const fullArgs = ['--home', tempHome, ...cliArgs]
    const res = await runCliSubprocess(fullArgs, { env: { ...cliEnvBase, ...env }, timeoutMs })
    report.invocations += 1
    captureSecrets()
    assert.equal(res.lines.length, 1, `${label || cliArgs.join(' ')}: stdout must be exactly 1 JSON line, got ${res.lines.length} (${redact(res.stdout, secrets)})`)
    assert.equal(res.parseError, null, `${label || cliArgs.join(' ')}: stdout must be valid JSON (${res.parseError})`)
    assert.equal(res.json?.schema, 'xuanshu/cli-result@1', `${label || cliArgs.join(' ')}: envelope schema mismatch`)
    for (const secret of secrets) {
      assert.equal(res.stdout.includes(secret), false, `${label || cliArgs.join(' ')}: stdout leaked horosa token`)
      assert.equal(res.stderr.includes(secret), false, `${label || cliArgs.join(' ')}: stderr leaked horosa token`)
    }
    if (expectedExit !== null) {
      assert.equal(
        res.exitCode,
        expectedExit,
        `${label || cliArgs.join(' ')}: expected exit ${expectedExit}, got ${res.exitCode} (${redact(res.stdout, secrets)})`,
      )
    }
    return res
  }

  const step = async (name, fn) => {
    const started = Date.now()
    try {
      const detail = await fn()
      const cleanDetail = redact(detail || '', secrets)
      report.steps.push({ name, ok: true, ms: Date.now() - started, detail: cleanDetail })
      console.log(`[PASS] ${name}${cleanDetail ? ` — ${cleanDetail}` : ''}`)
    } catch (error) {
      const cleanDetail = redact(error instanceof Error ? error.message : String(error), secrets)
      report.steps.push({ name, ok: false, ms: Date.now() - started, detail: cleanDetail })
      console.error(`[FAIL] ${name} — ${cleanDetail}`)
      throw error
    }
  }

  try {
    // 1. doctor + help + ADR-0003 zero cang + ADR-0006 ~/.dsh rejection
    await step('01-doctor-help-isolation', async () => {
      const doc = await run(['doctor', '--port', String(horosaPort)], { label: 'doctor' })
      assert.equal(doc.json.ok, true)
      assert.equal(doc.json.data.home.realDsh, false)
      assert.equal(doc.json.data.db.exists, false)
      assert.equal(existsSync(dbPath), false, 'doctor must not create xuanshu.db')
      assert.equal(existsSync(resolveHorosaLeasePath(dataDir)), false, 'doctor must not create horosa lease')

      const help = await run(['help'], { label: 'help' })
      assert.equal(help.json.ok, true)
      const cmds = help.json.data.commands
      assert.ok(Array.isArray(cmds) && cmds.length === 40, `expected 40 registered commands, got ${cmds?.length}`)
      const cangLeak = cmds.filter((c) => /(?:^|[.\s])(cang|藏)/i.test(`${c.name} ${c.path.join(' ')}`))
      assert.equal(cangLeak.length, 0, `cang commands leaked: ${JSON.stringify(cangLeak)}`)

      const cangBlocked = await run(['cang', 'list'], { expectedExit: 2, label: 'cang list' })
      assert.equal(cangBlocked.json.ok, false)
      assert.equal(cangBlocked.json.error.code, 'POLICY_BLOCKED')

      const dshRes = await runCliSubprocess(['--home', realDshPath, 'doctor'], { env: cliEnvBase })
      report.invocations += 1
      assert.equal(dshRes.lines.length, 1)
      assert.equal(dshRes.exitCode, 2, '~/.dsh must be hard-rejected with exit 2')
      assert.equal(dshRes.json.error.code, 'HOME_POINTS_TO_REAL_DSH')
      return `commands=${cmds.length}, cangBlocked=POLICY_BLOCKED, dshRejected=exit 2`
    })

    // 2. Day-1 bazi cities + clarification check + self cast
    let selfBaseline = null
    await step('02-day1-bazi-cities-and-cast', async () => {
      const cities = await run(['bazi', 'cities', '--query', '杭州'], { label: 'bazi cities' })
      assert.equal(cities.json.ok, true)
      assert.ok(cities.json.data.cities.length >= 1)
      assert.equal(existsSync(resolveHorosaLeasePath(dataDir)), false, 'bazi cities must not start horosa')

      const missing = await run(['bazi', 'cast', '--date', '1994-05-18'], { expectedExit: 2, label: 'bazi cast missing' })
      assert.equal(missing.json.clarification?.required, true)

      const cast = await run([
        'bazi', 'cast',
        '--date', '1994-05-18',
        '--time', '09:30',
        '--city', '杭州',
        '--gender', '男',
        '--port', String(horosaPort),
      ], { label: 'bazi cast self', timeoutMs: 90_000 })
      assert.equal(cast.json.ok, true)
      assert.equal(cast.json.mode, 'deterministic')
      assert.equal(cast.json.responseStyle, 'four-part')
      assert.equal(cast.json.perspective.id, 'self')
      assert.equal(cast.json.perspective.autoReset, true)
      assert.equal(cast.json.data.created, true)
      assert.equal(cast.json.data.horosaUsed, true)
      const p = cast.json.data.snapshot.pillars
      assert.ok(isValidGanzhi(p.year) && isValidGanzhi(p.month) && isValidGanzhi(p.day) && isValidGanzhi(p.hour))

      const got = await run(['bazi', 'get'], { label: 'bazi get' })
      assert.equal(got.json.data.state, 'ready')
      assert.deepEqual(got.json.data.snapshot.pillars, p)
      selfBaseline = JSON.stringify(got.json.data.snapshot)
      return `self=${p.year}/${p.month}/${p.day}/${p.hour}`
    })

    // 3. suiji add (Tier 1 direct, zero horosa) + strict profile isolation
    const selfNoteText = '今天早起复盘了玄枢无头CLI进度'
    const friendNoteText = '张三私事绝对不能出现在本人随记'
    let selfNoteId = null
    await step('03-suiji-direct-and-isolation', async () => {
      // Dedicated no-horosa home check proving suiji add never spawns horosa or writes lease/token
      const isolatedAdd = await runCliSubprocess(
        ['--home', noHorosaHome, 'suiji', 'add', '--content', '无底座直写验证', '--date', today],
        { env: { HOROSA_RUNTIME_ROOT: join(scratchRoot, 'no-runtime'), [HOROSA_LAUNCHER_ENV]: undefined } },
      )
      report.invocations += 1
      assert.equal(isolatedAdd.exitCode, 0)
      assert.equal(existsSync(resolveHorosaLeasePath(noHorosaDataDir)), false, 'suiji add must not create horosa lease')
      assert.equal(existsSync(join(noHorosaDataDir, 'credentials', 'horosa-mcp.token')), false, 'suiji add must not create token')

      const addedSelf = await run([
        'suiji', 'add',
        '--content', selfNoteText,
        '--date', today,
        '--tags', '工作,复盘',
      ], { label: 'suiji add self' })
      assert.equal(addedSelf.json.ok, true)
      assert.equal(addedSelf.json.responseStyle, 'receipt')
      assert.equal(addedSelf.json.data.entry.profileId, 'self')
      selfNoteId = addedSelf.json.data.entry.id

      const addedFriend = await run([
        'suiji', 'add',
        '--profile', 'zhangsan',
        '--content', friendNoteText,
        '--date', today,
        '--tags', '私事',
      ], { label: 'suiji add zhangsan' })
      assert.equal(addedFriend.json.data.entry.profileId, 'zhangsan')
      assert.equal(addedFriend.json.perspective.id, 'self')
      assert.equal(addedFriend.json.perspective.autoReset, true)

      const selfList = await run(['suiji', 'list'], { label: 'suiji list self' })
      assert.equal(selfList.json.data.items.length, 1)
      assert.equal(selfList.json.data.items[0].id, selfNoteId)
      assert.equal(selfList.json.data.items.some((e) => e.content.includes(friendNoteText)), false)

      const leakSearch = await run(['suiji', 'search', '--query', '张三私事'], { label: 'suiji search self isolation' })
      assert.equal(leakSearch.json.data.count, 0)

      const friendSearch = await run(['suiji', 'search', '--profile', 'zhangsan', '--query', '张三私事'], { label: 'suiji search zhangsan' })
      assert.equal(friendSearch.json.data.count, 1)
      return `selfCount=1, friendIsolated=true, zeroHorosaLease=true`
    })

    // 4. Add 2nd profile + stateless inspect + synastry compare -> self & activeId unchanged byte-for-byte
    await step('04-stateless-perspective-and-synastry', async () => {
      const profilesBefore = await run(['bazi', 'profiles'], { label: 'bazi profiles before' })
      const activeIdBefore = profilesBefore.json.data.activeId

      const castFriend = await run([
        'bazi', 'cast',
        '--profile', 'zhangsan',
        '--label', '张三',
        '--relation', '朋友',
        '--date', '1996-08-12',
        '--time', '14:20',
        '--city', '上海',
        '--gender', '女',
        '--port', String(horosaPort),
      ], { label: 'bazi cast zhangsan', timeoutMs: 90_000 })
      assert.equal(castFriend.json.data.created, true)
      assert.equal(castFriend.json.perspective.id, 'self')
      assert.equal(castFriend.json.perspective.autoReset, true)

      const inspect = await run(['bazi', 'inspect', '--profile', 'zhangsan'], { label: 'bazi inspect zhangsan' })
      assert.equal(inspect.json.data.snapshot.profile.id, 'zhangsan')
      assert.equal(inspect.json.perspective.id, 'self')
      assert.equal(inspect.json.perspective.autoReset, true)
      assert.equal(inspect.json.perspective.targetId, 'zhangsan')

      const compared = await run(['bazi', 'compare', '--with', 'zhangsan', '--port', String(horosaPort)], { label: 'bazi compare', timeoutMs: 90_000 })
      assert.equal(compared.json.ok, true)
      assert.equal(compared.json.responseStyle, 'four-part')
      assert.equal(compared.json.data.synastry.basis, 'horosa-relative')
      assert.ok(compared.json.evidence.some((e) => e.source === 'horosa_astro_relative'))

      const selfAfter = await run(['bazi', 'get'], { label: 'bazi get after' })
      assert.equal(JSON.stringify(selfAfter.json.data.snapshot), selfBaseline, 'self snapshot must remain byte-for-byte unchanged')
      const profilesAfter = await run(['bazi', 'profiles'], { label: 'bazi profiles after' })
      assert.equal(profilesAfter.json.data.activeId, activeIdBefore, 'activeId must remain unchanged')
      return `basis=${compared.json.data.synastry.basis}, activeId=${profilesAfter.json.data.activeId}`
    })

    // 5. horosa search & call (safe allowed, destructive blocked POLICY_BLOCKED)
    await step('05-horosa-search-and-call', async () => {
      const search = await run(['horosa', 'search', '--query', '黄历', '--port', String(horosaPort)], { label: 'horosa search' })
      assert.equal(search.json.ok, true)
      assert.ok(search.json.data.count >= 1)
      const { totalCount, blockedCount } = search.json.data
      if (withRealHorosa) {
        assert.equal(totalCount, 133, `expected real horosa totalCount=133, got ${totalCount}`)
        assert.equal(blockedCount, 9, `expected real horosa blockedCount=9, got ${blockedCount}`)
      }
      assert.equal(search.json.data.tools.some((t) => t.name === 'horosa_report_render'), false)
      assert.equal(search.json.data.tools.some((t) => t.name === 'horosa_memory_record_answer'), false)

      const safeCall = await run([
        'horosa', 'call',
        '--tool', 'horosa_cn_huangli',
        '--args', JSON.stringify({ date: '2026-12-26' }),
        '--port', String(horosaPort),
      ], { label: 'horosa call huangli' })
      assert.equal(safeCall.json.ok, true)
      assert.equal(safeCall.json.responseStyle, 'four-part')
      assert.ok(safeCall.json.data.evidenceCard)

      const blockedReport = await run([
        'horosa', 'call',
        '--tool', 'horosa_report_render',
        '--args', '{}',
        '--port', String(horosaPort),
      ], { expectedExit: 2, label: 'horosa call blocked report' })
      assert.equal(blockedReport.json.error.code, 'POLICY_BLOCKED')

      const blockedMem = await run([
        'horosa', 'call',
        '--tool', 'horosa_memory_record_answer',
        '--args', '{}',
        '--port', String(horosaPort),
      ], { expectedExit: 2, label: 'horosa call blocked memory' })
      assert.equal(blockedMem.json.error.code, 'POLICY_BLOCKED')

      return `total=${totalCount}, blocked=${blockedCount}, safeCall=ok`
    })

    // Seed workspace -> shiji + digao via real core helpers so consult.start & touch.wansheng exercise real data
    let seededShijiId = null
    {
      const handle = openXuanshuDb({ dbPath })
      try {
        addProject(handle.db, { name: 'alpha-agent-proj', path: projectAlphaDir, kind: 'workspace' })
        const scan = scanProjectsIntoShiji(handle.db)
        assert.ok(scan.scannedCount >= 1, 'expected scanProjectsIntoShiji to scan workspace')
        const row = handle.db.prepare('SELECT id FROM shiji_entries WHERE deleted_at IS NULL AND frozen_at IS NULL LIMIT 1').get()
        seededShijiId = row?.id ?? null
        assert.ok(seededShijiId, 'seeded active shiji id required')
        await refreshDigao({
          db: handle.db,
          dataDir,
          puStore: createPuStore(dataDir),
          recipeList: createRecipeStore(dataDir).list(),
          useAi: false,
        })
      } finally {
        handle.close()
      }
    }

    // 6. pu create (two-phase) + consult start (zero LLM, self+digao+pu+isolated suiji, rejects cang mount) + log + FTS5
    let puSlug = null
    let sessionId = null
    await step('06-consult-zero-llm-and-fts5', async () => {
      const puPreview = await run([
        'pu', 'create',
        '--name', '决策原则',
        '--tags', '决策,复盘',
        '--content', '# 决策原则\n\n事实优先，重大修改必须经人确认。',
      ], { label: 'pu create preview' })
      assert.equal(puPreview.json.data.applied, false)
      const createToken = puPreview.json.confirmation.token
      puSlug = puPreview.json.data.slug
      const puListBefore = await run(['pu', 'list'], { label: 'pu list before create' })
      assert.equal(puListBefore.json.data.items.some((i) => i.slug === puSlug), false)

      const puConfirm = await run([
        'pu', 'create',
        '--name', '决策原则',
        '--tags', '决策,复盘',
        '--content', '# 决策原则\n\n事实优先，重大修改必须经人确认。',
        '--confirm', createToken,
      ], { label: 'pu create confirm' })
      assert.equal(puConfirm.json.data.applied, true)
      assert.equal(puConfirm.json.data.pu.slug, puSlug)

      const cangMount = await run(['consult', 'start', '--mount', 'cang-123'], { expectedExit: 2, label: 'consult reject cang mount' })
      assert.equal(cangMount.json.error.code, 'POLICY_BLOCKED')

      const started = await run([
        'consult', 'start',
        '--pu', puSlug,
        '--include-suiji',
        '--query', '验证FTS检索关键词玄枢无头闭环',
      ], { label: 'consult start' })
      assert.equal(started.json.ok, true)
      assert.equal(started.json.mode, 'deterministic')
      assert.equal(started.json.responseStyle, 'four-part')
      sessionId = started.json.data.sessionId
      const snap = started.json.data.contextPackage.snapshot
      assert.equal(snap.baseplateIncluded, true)
      assert.equal(snap.digaoIncluded, true)
      assert.ok(snap.puTitles.includes('决策原则'))
      const sysPrompt = started.json.data.contextPackage.systemPrompt
      assert.equal(sysPrompt.includes(selfNoteText), true, 'consult context must include self suiji')
      assert.equal(sysPrompt.includes(friendNoteText), false, 'consult context must exclude friend suiji')

      const logged = await run([
        'consult', 'log',
        '--session', sessionId,
        '--user', '玄枢无头闭环检索探针问题',
        '--assistant', '这是由调用方 BOT 总结的四段式测试答复。',
        '--tool-calls', JSON.stringify([{ id: 'tc-1', name: 'horosa_cn_huangli', status: 'done', title: '玄学底座 · horosa_cn_huangli', resultSummary: '乙酉日宜祈福' }]),
        '--context-chars', '512',
      ], { label: 'consult log' })
      assert.equal(logged.json.ok, true)
      assert.equal(logged.json.data.toolCallCount, 1)

      const listed = await run(['consult', 'list', '--query', '玄枢无头闭环'], { label: 'consult list FTS5' })
      assert.ok(listed.json.data.items.some((s) => s.id === sessionId), 'FTS5 search must find logged session')

      const got = await run(['consult', 'get', '--session', sessionId], { label: 'consult get' })
      assert.equal(got.json.data.session.messages.length, 2)
      assert.equal(got.json.data.session.messages[1].toolCalls.length, 1)
      return `sessionId=${sessionId}, puSlug=${puSlug}, ftsMatched=true`
    })

    // 7. sediment-plan (zero LLM) -> missing/invalid token rejected -> valid commit once -> replay rejected
    await step('07-sediment-two-phase-and-replay-reject', async () => {
      const baseBlocked = await run([
        'consult', 'sediment-plan',
        '--session', sessionId,
        '--target', '_base',
        '--summary', '不应写入底座谱',
      ], { expectedExit: 2, label: 'sediment reject _base' })
      assert.equal(baseBlocked.json.error.code, 'POLICY_BLOCKED')

      const beforePu = (await run(['pu', 'get', '--slug', puSlug], { label: 'pu get before sediment' })).json.data.pu.body
      const sedimentText = '零内部 LLM 提炼：端到端验收已确认沉淀写入受一次性凭证保护。'
      const plan = await run([
        'consult', 'sediment-plan',
        '--session', sessionId,
        '--target', puSlug,
        '--summary', sedimentText,
      ], { label: 'sediment-plan' })
      assert.equal(plan.json.mode, 'deterministic')
      assert.equal(plan.json.data.aiUsed, false)
      assert.equal(plan.json.data.applied, false)
      const draftId = plan.json.data.draftId
      const sedToken = plan.json.confirmation.token

      const noTok = await run(['consult', 'sediment-commit', '--draft', draftId], { expectedExit: 2, label: 'sediment missing token' })
      assert.equal(noTok.json.error.code, 'CONFIRM_REQUIRED')
      const badTok = await run(['consult', 'sediment-commit', '--draft', draftId, '--confirm', 'tok_invalid_test'], { expectedExit: 2, label: 'sediment bad token' })
      assert.equal(badTok.json.error.code, 'CONFIRM_INVALID')
      assert.equal((await run(['pu', 'get', '--slug', puSlug])).json.data.pu.body, beforePu, 'rejected commits must leave pu untouched')

      const commit = await run(['consult', 'sediment-commit', '--draft', draftId, '--confirm', sedToken], { label: 'sediment-commit valid' })
      assert.equal(commit.json.data.applied, true)
      const afterPuObj = (await run(['pu', 'get', '--slug', puSlug], { label: 'pu get after sediment' })).json.data.pu
      assert.equal(afterPuObj.body.includes(sedimentText), true)
      assert.equal(afterPuObj.rawSource, 'sediment')

      const replay = await run(['consult', 'sediment-commit', '--draft', draftId, '--confirm', sedToken], { expectedExit: 2, label: 'sediment replay' })
      assert.equal(replay.json.error.code, 'CONFIRM_REPLAYED')
      assert.equal((await run(['pu', 'get', '--slug', puSlug])).json.data.pu.body, afterPuObj.body, 'replayed token must not duplicate write')
      return `draftId=${draftId}, replayRejected=CONFIRM_REPLAYED`
    })

    // 8. Tier 2 two-phase gates: pu update/delete, suiji delete, shiji delete+restore, bazi overwrite & delete
    await step('08-tier2-gates-pu-suiji-shiji-bazi', async () => {
      // pu update
      const puUpdPreview = await run([
        'pu', 'update',
        '--slug', puSlug,
        '--summary', '更新后的摘要文本',
      ], { label: 'pu update preview' })
      assert.equal(puUpdPreview.json.data.applied, false)
      const puUpdConfirm = await run([
        'pu', 'update',
        '--slug', puSlug,
        '--summary', '更新后的摘要文本',
        '--confirm', puUpdPreview.json.confirmation.token,
      ], { label: 'pu update confirm' })
      assert.equal(puUpdConfirm.json.data.applied, true)
      assert.equal(puUpdConfirm.json.data.pu.summary, '更新后的摘要文本')

      // pu delete
      const puDelPreview = await run(['pu', 'delete', '--slug', puSlug], { label: 'pu delete preview' })
      assert.equal(puDelPreview.json.data.applied, false)
      assert.equal((await run(['pu', 'list'])).json.data.items.some((i) => i.slug === puSlug), true)
      const puDelConfirm = await run(['pu', 'delete', '--slug', puSlug, '--confirm', puDelPreview.json.confirmation.token], { label: 'pu delete confirm' })
      assert.equal(puDelConfirm.json.data.applied, true)
      assert.equal((await run(['pu', 'list'])).json.data.items.some((i) => i.slug === puSlug), false)

      // suiji delete (create throwaway note so primary self note remains for wansheng)
      const tempNote = await run(['suiji', 'add', '--content', '待删临时随记', '--date', today], { label: 'suiji add throwaway' })
      const tempNoteId = tempNote.json.data.entry.id
      const sDelPreview = await run(['suiji', 'delete', '--id', tempNoteId], { label: 'suiji delete preview' })
      assert.equal(sDelPreview.json.data.applied, false)
      assert.equal((await run(['suiji', 'list'])).json.data.items.some((e) => e.id === tempNoteId), true)
      const sDelConfirm = await run(['suiji', 'delete', '--id', tempNoteId, '--confirm', sDelPreview.json.confirmation.token], { label: 'suiji delete confirm' })
      assert.equal(sDelConfirm.json.data.applied, true)
      assert.equal((await run(['suiji', 'list'])).json.data.items.some((e) => e.id === tempNoteId), false)

      // shiji delete (two-phase) -> verify hidden -> restore so wansheng counts active shiji
      const shDelPreview = await run(['shiji', 'delete', '--id', seededShijiId], { label: 'shiji delete preview' })
      assert.equal(shDelPreview.json.data.applied, false)
      const shDelConfirm = await run(['shiji', 'delete', '--id', seededShijiId, '--confirm', shDelPreview.json.confirmation.token], { label: 'shiji delete confirm' })
      assert.equal(shDelConfirm.json.data.applied, true)
      assert.equal((await run(['shiji', 'list'])).json.data.items.some((s) => s.id === seededShijiId), false)
      assert.equal((await run(['shiji', 'list', '--include-deleted'])).json.data.items.some((s) => s.id === seededShijiId), true)
      const shRestored = await run(['shiji', 'restore', '--id', seededShijiId], { label: 'shiji restore' })
      assert.equal(shRestored.json.ok, true)

      // bazi cast overwrite existing zhangsan
      const baziOvPreview = await run([
        'bazi', 'cast',
        '--profile', 'zhangsan',
        '--label', '张三',
        '--relation', '朋友',
        '--date', '1996-08-12',
        '--time', '15:00',
        '--city', '上海',
        '--gender', '女',
        '--port', String(horosaPort),
      ], { label: 'bazi overwrite preview' })
      assert.equal(baziOvPreview.json.data.applied, false)
      const beforeOv = await run(['bazi', 'inspect', '--profile', 'zhangsan'], { label: 'bazi inspect before overwrite' })
      assert.equal(beforeOv.json.data.snapshot.birth.time, '14:20')
      const baziOvConfirm = await run([
        'bazi', 'cast',
        '--profile', 'zhangsan',
        '--label', '张三',
        '--relation', '朋友',
        '--date', '1996-08-12',
        '--time', '15:00',
        '--city', '上海',
        '--gender', '女',
        '--port', String(horosaPort),
        '--confirm', baziOvPreview.json.confirmation.token,
      ], { label: 'bazi overwrite confirm', timeoutMs: 90_000 })
      assert.equal(baziOvConfirm.json.data.applied, true)
      assert.equal(baziOvConfirm.json.data.snapshot.birth.time, '15:00')

      // bazi delete zhangsan
      const baziDelPreview = await run(['bazi', 'delete', '--profile', 'zhangsan'], { label: 'bazi delete preview' })
      assert.equal(baziDelPreview.json.data.applied, false)
      assert.equal((await run(['bazi', 'profiles'])).json.data.profiles.some((p) => p.id === 'zhangsan'), true)
      const baziDelConfirm = await run(['bazi', 'delete', '--profile', 'zhangsan', '--confirm', baziDelPreview.json.confirmation.token], { label: 'bazi delete confirm' })
      assert.equal(baziDelConfirm.json.data.applied, true)
      assert.equal((await run(['bazi', 'profiles'])).json.data.profiles.some((p) => p.id === 'zhangsan'), false)
      assert.equal(JSON.stringify((await run(['bazi', 'get'])).json.data.snapshot), selfBaseline)
      return 'pu+suiji+shiji+bazi two-phase gates verified'
    })

    // 9. touch rikke (zero LLM, idempotent) + wansheng (pure facts, self suiji only) + touch list/read + schedule
    let rikkeId = null
    await step('09-touch-rikke-wansheng-and-schedule', async () => {
      const rikke1 = await run(['touch', 'rikke', '--date', today, '--port', String(horosaPort)], { label: 'touch rikke 1', timeoutMs: 90_000 })
      assert.equal(rikke1.json.mode, 'deterministic')
      assert.equal(rikke1.json.data.aiStatus, 'off')
      assert.equal(rikke1.json.data.horosaUsed, true)
      assert.equal(rikke1.json.data.reused, false)
      rikkeId = rikke1.json.data.entry.id

      const rikke2 = await run(['touch', 'rikke', '--date', today, '--port', String(horosaPort)], { label: 'touch rikke 2 idempotent' })
      assert.equal(rikke2.json.data.reused, true)
      assert.equal(rikke2.json.data.entry.id, rikkeId)

      const wansheng = await run(['touch', 'wansheng', '--date', today], { label: 'touch wansheng' })
      assert.equal(wansheng.json.mode, 'deterministic')
      const facts = wansheng.json.data.entry.skeleton.facts
      const factMap = new Map(facts.map((f) => [f.label, f]))
      assert.equal(factMap.get('当日问事')?.value, '1 场')
      assert.equal(factMap.get('当日随记')?.value, '1 条')
      assert.ok(factMap.get('当日随记')?.hint?.includes(selfNoteText.slice(0, 12)))
      assert.equal(factMap.get('当日随记')?.hint?.includes('张三'), false)
      assert.equal(factMap.get('活跃项目')?.value, '1 个')
      assert.ok(wansheng.json.data.entry.skeleton.reminder.includes('不下结论'))

      const listed = await run(['touch', 'list'], { label: 'touch list' })
      assert.equal(listed.json.data.count, 2)

      const readRes = await run(['touch', 'read', '--id', rikkeId], { label: 'touch read' })
      assert.equal(readRes.json.data.entry.unread, false)

      const schList = await run(['schedule', 'list'], { label: 'schedule list' })
      assert.ok(schList.json.data.count >= 3)

      const schUpd = await run([
        'schedule', 'update',
        '--id', 'sch-rikke',
        '--time', '08:15',
        '--ai-enabled', 'false',
      ], { label: 'schedule update' })
      assert.equal(schUpd.json.data.schedule.time, '08:15')
      assert.equal(schUpd.json.data.schedule.aiEnabled, false)
      return `rikkeReused=true, wanshengFacts=1 consult / 1 self suiji / 1 shiji, schRikke=08:15`
    })

    // 10. horosa stop & TCP port released
    await step('10-horosa-stop-and-cleanup', async () => {
      const before = await run(['horosa', 'status', '--port', String(horosaPort)], { label: 'horosa status before stop' })
      const stopped = await run(['horosa', 'stop', '--port', String(horosaPort)], { label: 'horosa stop' })
      assert.equal(stopped.json.ok, true)
      const after = await run(['horosa', 'status', '--port', String(horosaPort)], { label: 'horosa status after stop' })
      assert.equal(after.json.data.managed, false)
      assert.equal(after.json.data.alive, false)
      assert.equal(after.json.data.endpoint.verdict, 'free')
      const portFree = await checkPortFree(horosaPort)
      assert.equal(portFree, true, `horosa port ${horosaPort} must be released after stop`)
      return `wasManaged=${before.json.data.managed}, stopped=${stopped.json.data.stopped}, portFree=true`
    })

    // 11. Real createXuanshuServer read-back parity check against same tempHome
    await step('11-server-parity-readback', async () => {
      const cliSuijiSelf = (await run(['suiji', 'list'], { label: 'cli suiji self' })).json.data.items
      const cliSuijiFriend = (await run(['suiji', 'list', '--profile', 'zhangsan'], { label: 'cli suiji zhangsan' })).json.data.items
      const cliSessions = (await run(['consult', 'list'], { label: 'cli consult list' })).json.data.items
      const cliTouch = (await run(['touch', 'list'], { label: 'cli touch list' })).json.data.items
      const cliSchedules = (await run(['schedule', 'list'], { label: 'cli schedule list' })).json.data.schedules

      serverHandle = await createXuanshuServer({
        home: tempHome,
        port: 0,
        horosaPort,
        enableScheduler: false,
        autoStartHorosa: false,
      })

      const health = await fetchJson(`${serverHandle.url}/api/health`)
      assert.equal(health.status, 200)
      assert.equal(health.body.ok, true)
      assert.equal(health.body.schemaVersion, 5)
      assert.equal(health.body.ftsEnabled, true)
      assert.equal(health.body.isolatedFromDsh, true)

      const srvSuijiSelf = await fetchJson(`${serverHandle.url}/api/suiji?profileId=self`)
      assert.equal(srvSuijiSelf.status, 200)
      assert.deepEqual(srvSuijiSelf.body.entries, cliSuijiSelf)

      const srvSuijiFriend = await fetchJson(`${serverHandle.url}/api/suiji?profileId=zhangsan`)
      assert.equal(srvSuijiFriend.status, 200)
      assert.deepEqual(srvSuijiFriend.body.entries, cliSuijiFriend)

      const srvSessions = await fetchJson(`${serverHandle.url}/api/consult/sessions`)
      assert.equal(srvSessions.status, 200)
      assert.deepEqual(srvSessions.body.sessions, cliSessions)

      const srvTouch = await fetchJson(`${serverHandle.url}/api/touch`)
      assert.equal(srvTouch.status, 200)
      assert.deepEqual(srvTouch.body.entries, cliTouch)

      const srvSchedules = await fetchJson(`${serverHandle.url}/api/schedules`)
      assert.equal(srvSchedules.status, 200)
      assert.deepEqual(srvSchedules.body.schedules, cliSchedules)

      const srvPort = serverHandle.port
      await serverHandle.close()
      serverHandle = null
      const srvPortFree = await checkPortFree(srvPort)
      assert.equal(srvPortFree, true, `server port ${srvPort} must be released after close`)
      return `schemaVersion=5, suiji/consult/touch/schedules 100% parity, srvPortFree=true`
    })

    report.ok = true
  } finally {
    captureSecrets()
    try {
      if (serverHandle) {
        await serverHandle.close()
        serverHandle = null
      }
    } catch { /* ignore */ }
    try {
      await runCliSubprocess(['--home', tempHome, 'horosa', 'stop', '--port', String(horosaPort)], { env: cliEnvBase })
    } catch { /* ignore */ }
    const portReleased = await checkPortFree(horosaPort)
    try {
      rmSync(scratchRoot, { recursive: true, force: true })
    } catch { /* ignore */ }
    const tempHomeRemoved = !existsSync(scratchRoot)
    report.cleanup = { horosaPort, portReleased, tempHomeRemoved }
    report.finishedAt = new Date().toISOString()

    const reportPath = join(outDir, 'report.json')
    const serialized = JSON.stringify(report, null, 2)
    for (const secret of secrets) {
      if (secret && serialized.includes(secret)) {
        throw new Error('Secret leakage detected in verify-agent-cli report.json!')
      }
    }
    writeFileSync(reportPath, serialized, 'utf8')
    console.log(`[REPORT] ${reportPath}`)
    console.log(`[CLEANUP] portReleased=${portReleased}, tempHomeRemoved=${tempHomeRemoved}, invocations=${report.invocations}`)

    if (!portReleased || !tempHomeRemoved) {
      report.ok = false
    }
  }

  if (!report.ok) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(`[FAIL] verify-agent-cli — ${err instanceof Error ? err.message : String(err)}`)
  process.exitCode = 1
})
