#!/usr/bin/env node
/**
 * 玄枢 v2 统一分层验收门禁（表驱动，零外部依赖，Node 24 ESM）。
 *
 * 用法：
 *   node scripts/gate.mjs --lane ci
 *   node scripts/gate.mjs --lane full [--with-real-horosa] [--report <path>]
 *   node scripts/gate.mjs --list
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')

const args = process.argv.slice(2)
function readFlag(name, fallback = '') {
  const idx = args.indexOf(name)
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback
}

const withRealHorosa = args.includes('--with-real-horosa')
const isWin = process.platform === 'win32'
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm'
const pnpmBaseArgs = ['--config.verify-deps-before-run=false']

const STEPS = {
  doctor: {
    label: 'runtime & build doctor',
    run: () => {
      const major = Number(process.versions.node.split('.')[0])
      if (major < 24) return { ok: false, detail: `Node >= 24 required (got ${process.versions.node})` }
      const pkg = join(REPO_ROOT, 'package.json')
      if (!existsSync(pkg)) return { ok: false, detail: 'package.json missing' }
      return { ok: true, detail: `node=${process.versions.node}, root=${REPO_ROOT}` }
    },
  },
  contracts: {
    label: 'check:contracts',
    cmd: process.execPath,
    args: ['scripts/check-contracts.mjs'],
  },
  typecheck: {
    label: 'typecheck:v2',
    cmd: pnpmCmd,
    args: [...pnpmBaseArgs, 'run', 'typecheck:v2'],
  },
  unit: {
    label: 'test:v2 (Vitest)',
    cmd: pnpmCmd,
    args: [...pnpmBaseArgs, 'run', 'test:v2'],
  },
  build: {
    label: 'build:v2 (Vite)',
    cmd: pnpmCmd,
    args: [...pnpmBaseArgs, 'run', 'build:v2'],
  },
  'agent-cli': {
    label: 'verify:agent-cli',
    cmd: process.execPath,
    args: ['scripts/verify-agent-cli.mjs', ...(withRealHorosa ? ['--with-real-horosa'] : [])],
  },
  formal: {
    label: 'verify:formal (BFS + fault injections)',
    cmd: process.execPath,
    args: ['scripts/formal/verify-formal.mjs'],
  },
  ux: {
    label: 'verify:ux (12 probes + 12 canaries + 2x2 matrix)',
    cmd: process.execPath,
    args: ['scripts/verify-ux.mjs'],
  },
  live: {
    label: 'verify:live-seam (zero-mock real Horosa + browser parity + fault hygiene)',
    cmd: process.execPath,
    args: ['scripts/verify-live-seam.mjs'],
  },
  journeys: {
    label: 'verify:journeys (17 Edge E2E journeys)',
    cmd: process.execPath,
    args: [
      '.agents/skills/verify-xuanshu-v2/scripts/run-v2-journeys.mjs',
      ...(withRealHorosa ? ['--with-real-horosa'] : []),
    ],
  },
}

const LANES = {
  doctor: ['doctor'],
  contracts: ['doctor', 'contracts'],
  typecheck: ['doctor', 'typecheck'],
  unit: ['doctor', 'unit'],
  build: ['doctor', 'build'],
  'agent-cli': ['doctor', 'agent-cli'],
  formal: ['doctor', 'formal'],
  ux: ['doctor', 'build', 'ux'],
  live: ['doctor', 'build', 'live'],
  journeys: ['doctor', 'build', 'journeys'],
  ci: ['doctor', 'contracts', 'typecheck', 'unit', 'build', 'agent-cli', 'formal'],
  full: ['doctor', 'contracts', 'typecheck', 'unit', 'build', 'agent-cli', 'formal', 'ux', 'journeys'],
}

if (args.includes('--list') || args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/gate.mjs --lane <lane> [--with-real-horosa] [--report <path>]')
  console.log('Lanes:')
  for (const [name, list] of Object.entries(LANES)) {
    console.log(`  ${name.padEnd(10)} -> ${list.join(' -> ')}`)
  }
  process.exit(0)
}

const lane = readFlag('--lane', 'ci')
if (!Object.hasOwn(LANES, lane)) {
  console.error(`[FAIL] unknown lane "${lane}". Available: ${Object.keys(LANES).join(', ')}`)
  process.exit(1)
}

const reportPath = resolve(readFlag('--report', join(REPO_ROOT, '.scratch', 'gate-report.json')))
const startedAt = new Date().toISOString()
const results = []
let failed = false

for (const stepKey of LANES[lane]) {
  const step = STEPS[stepKey]
  const t0 = Date.now()
  console.log(`\n=== [gate:${lane}] ${stepKey} (${step.label}) ===`)
  if (typeof step.run === 'function') {
    const res = step.run()
    const durationMs = Date.now() - t0
    results.push({ step: stepKey, label: step.label, ok: res.ok, exitCode: res.ok ? 0 : 1, durationMs, detail: res.detail })
    console.log(`[${res.ok ? 'PASS' : 'FAIL'}] ${stepKey} (${durationMs}ms) — ${res.detail}`)
    if (!res.ok) {
      failed = true
      break
    }
    continue
  }
  const proc = spawnSync(step.cmd, step.args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    shell: isWin && step.cmd.endsWith('.cmd'),
  })
  const durationMs = Date.now() - t0
  const exitCode = proc.status ?? 1
  const ok = exitCode === 0 && !proc.error
  const detail = proc.error ? proc.error.message : `exit=${exitCode}`
  results.push({ step: stepKey, label: step.label, ok, exitCode, durationMs, detail })
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${stepKey} (${durationMs}ms) — ${detail}`)
  if (!ok) {
    failed = true
    break
  }
}

const report = {
  lane,
  withRealHorosa,
  startedAt,
  finishedAt: new Date().toISOString(),
  ok: !failed,
  steps: results,
}
mkdirSync(dirname(reportPath), { recursive: true })
writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
console.log(`\n[gate:${lane}] ${failed ? 'FAIL' : 'PASS'} — report: ${reportPath}`)
process.exit(failed ? 1 : 0)
