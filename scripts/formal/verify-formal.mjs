#!/usr/bin/env node
/**
 * 玄枢 v2 形式化状态机穷举检验器（BFS 穷举 + 6 项注错自证 + 可选 TLC 联动）。
 *
 * 模型 1：HorosaLeaseAndLock（packages/xuanshu-core/src/horosa-lease.mjs + horosa-keeper.mjs）
 * 模型 2：ConfirmTokenAndMutation（packages/xuanshu-core/src/confirm-tokens.mjs + packages/xuanshu-cli/src/commands/{pu,bazi,suiji}.mjs）
 *
 * 用法：node scripts/formal/verify-formal.mjs [--out <path>]
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')

function runBfs({ name, initialStates, stepFn, invariants, maxStates = 50_000 }) {
  const visited = new Set()
  const queue = []
  let transitions = 0

  for (const s of initialStates) {
    const k = JSON.stringify(s)
    if (!visited.has(k)) {
      visited.add(k)
      queue.push({ state: s, trace: [{ action: 'Init', state: s }] })
    }
  }

  let head = 0
  while (head < queue.length) {
    const { state, trace } = queue[head++]
    for (const inv of invariants) {
      if (!inv.check(state)) {
        return {
          name,
          ok: false,
          statesExplored: visited.size,
          transitions,
          violated: inv.name,
          counterexample: trace.map((t) => t.action),
          finalState: state,
        }
      }
    }
    const nexts = stepFn(state)
    for (const { action, next } of nexts) {
      transitions += 1
      const k = JSON.stringify(next)
      if (!visited.has(k)) {
        visited.add(k)
        if (visited.size > maxStates) {
          throw new Error(`${name} exceeded state bound ${maxStates}`)
        }
        queue.push({ state: next, trace: [...trace, { action, state: next }] })
      }
    }
  }

  return {
    name,
    ok: true,
    statesExplored: visited.size,
    transitions,
    violated: null,
    counterexample: null,
  }
}

/* ─────────────────────────── Model 1: HorosaLeaseAndLock ─────────────────────────── */

function checkHorosaModel(fault = null) {
  const initialStates = []
  for (const lockOwner of ['none', 'stale_dead']) {
    for (const leaseState of ['none', 'stale_dead']) {
      initialStates.push({
        lockOwner,
        lockNonce: lockOwner === 'stale_dead' ? 'dead0' : null,
        reclaimOwner: 'none',
        c1State: 'idle', // idle | saw_stale | holding | done
        c2State: 'idle',
        leaseState, // none | stale_dead | starting | ready | bricked
        childState: 'none', // none | alive | exited
        foreignKilled: false,
      })
    }
  }

  const stepFn = (s) => {
    const out = []
    const push = (action, patch) => out.push({ action, next: { ...s, ...patch } })

    for (const c of ['c1', 'c2']) {
      const stKey = c === 'c1' ? 'c1State' : 'c2State'
      const curSt = s[stKey]

      // Direct acquire when lock is free
      if (s.lockOwner === 'none' && curSt === 'idle') {
        push(`AcquireDirect(${c})`, { lockOwner: c, lockNonce: `${c}-live`, [stKey]: 'holding' })
      }

      if (fault === 'fault_lock_toctou_unlink') {
        // Broken variant: witness stale lock without reclaim mutex, then later unlink live lock!
        if (s.lockOwner === 'stale_dead' && curSt === 'idle') {
          push(`ObserveStaleLock(${c})`, { [stKey]: 'saw_stale' })
        }
        if (curSt === 'saw_stale') {
          // Blindly unlinks lockOwner even if another caller already replaced it with a live lock!
          push(`UnprotectedUnlinkAndAcquire(${c})`, { lockOwner: c, lockNonce: `${c}-live`, [stKey]: 'holding' })
        }
      } else {
        // Fixed variant: OS-atomic reclaim mutex serializes stale lock inspection + unlink
        if (s.lockOwner === 'stale_dead' && s.reclaimOwner === 'none' && curSt === 'idle') {
          push(`AcquireReclaimMutex(${c})`, { reclaimOwner: c })
        }
        if (s.reclaimOwner === c) {
          const nextOwner = s.lockOwner === 'stale_dead' ? 'none' : s.lockOwner
          const nextNonce = s.lockOwner === 'stale_dead' ? null : s.lockNonce
          push(`FinishReclaimMutex(${c})`, { reclaimOwner: 'none', lockOwner: nextOwner, lockNonce: nextNonce })
        }
      }

      // Holding lock: spawn keeper
      if (s.lockOwner === c && curSt === 'holding') {
        if (s.leaseState === 'stale_dead') {
          if (fault === 'fault_stale_lease_uncleaned') {
            // Broken variant: keeper spawns while stale lease sits on disk -> writeLeaseIfMine fails -> bricked!
            push(`SpawnWithoutCleaningStaleLease(${c})`, { leaseState: 'bricked', childState: 'exited' })
          } else {
            // Fixed variant: clear stale dead lease under lock, then spawn
            push(`ClearStaleLeaseAndSpawn(${c})`, { leaseState: 'starting', childState: 'alive' })
          }
        } else if (s.leaseState === 'none') {
          push(`SpawnFreshKeeper(${c})`, { leaseState: 'starting', childState: 'alive' })
        }
        if (s.leaseState === 'ready' || s.leaseState === 'none') {
          push(`ReleaseLock(${c})`, { lockOwner: 'none', lockNonce: null, [stKey]: 'done' })
        }
      }
    }

    // Keeper startup & child crash interleaving
    if (s.leaseState === 'starting' && s.childState === 'alive') {
      push('ChildCrashDuringHandshake', { childState: 'exited' })
      push('KeeperCompleteHandshake', { leaseState: 'ready' })
    }
    if (s.leaseState === 'starting' && s.childState === 'exited') {
      if (fault === 'fault_keeper_ignores_child_exit') {
        push('KeeperMarksReadyIgnoringDeadChild', { leaseState: 'ready' })
      } else {
        push('KeeperAbortsOnDeadChild', { leaseState: 'none', childState: 'none' })
      }
    }

    // Stop against stale lease whose PID was reused with unreadable cmdline
    if (s.leaseState === 'stale_dead') {
      if (fault === 'fault_failopen_pid_reuse') {
        push('StopFailOpenKillsReusedPid', { leaseState: 'none', foreignKilled: true })
      } else {
        push('StopFailClosedClearsLeaseOnly', { leaseState: 'none', foreignKilled: false })
      }
    }

    return out
  }

  const invariants = [
    {
      name: 'MutualExclusionOnStart',
      check: (s) => !(s.c1State === 'holding' && s.c2State === 'holding'),
    },
    {
      name: 'StaleLeaseNeverBricksStart',
      check: (s) => s.leaseState !== 'bricked',
    },
    {
      name: 'NeverKillForeignPid',
      check: (s) => !s.foreignKilled,
    },
    {
      name: 'KeeperNeverReadyWithDeadChild',
      check: (s) => !(s.leaseState === 'ready' && s.childState === 'exited'),
    },
  ]

  return runBfs({
    name: fault ? `HorosaLeaseAndLock[${fault}]` : 'HorosaLeaseAndLock',
    initialStates,
    stepFn,
    invariants,
  })
}

/* ─────────────────────────── Model 2: ConfirmTokenAndMutation ─────────────────────────── */

function checkConfirmTokenModel(fault = null) {
  const initialStates = [
    {
      resourceVer: 1,
      tokenState: 'none', // none | issued | consumed
      tokenBoundVer: 0,
      a1State: 'idle', // idle | peeked_ok | applied | rejected
      a2State: 'idle',
      applyCount: 0,
      staleOverwrite: false,
    },
  ]

  const stepFn = (s) => {
    const out = []
    const push = (action, patch) => out.push({ action, next: { ...s, ...patch } })

    if (s.tokenState === 'none') {
      push('IssueToken', { tokenState: 'issued', tokenBoundVer: s.resourceVer })
    }

    if (s.resourceVer === 1) {
      push('WebConcurrentEdit', { resourceVer: 2 })
    }

    for (const actor of ['a1', 'a2']) {
      const k = actor === 'a1' ? 'a1State' : 'a2State'
      const cur = s[k]

      if (fault === 'fault_non_atomic_token_consume') {
        // Broken variant: non-atomic check then consume allows both actors to observe issued before update
        if (cur === 'idle' && s.tokenState === 'issued' && s.tokenBoundVer === s.resourceVer) {
          push(`NonAtomicCheck(${actor})`, { [k]: 'peeked_ok' })
        }
        if (cur === 'peeked_ok') {
          push(`NonAtomicConsumeAndApply(${actor})`, {
            tokenState: 'consumed',
            resourceVer: s.resourceVer + 1,
            applyCount: s.applyCount + 1,
            [k]: 'applied',
          })
        }
      } else if (cur === 'idle' && (s.tokenState === 'issued' || s.tokenState === 'consumed')) {
        if (fault === 'fault_missing_prior_version_binding') {
          // Broken variant: skips resourceVer == tokenBoundVer check, overwriting Web UI concurrent edit!
          if (s.tokenState === 'issued') {
            push(`ApplyWithoutVersionBinding(${actor})`, {
              tokenState: 'consumed',
              resourceVer: s.resourceVer + 1,
              applyCount: s.applyCount + 1,
              staleOverwrite: s.staleOverwrite || s.resourceVer > s.tokenBoundVer,
              [k]: 'applied',
            })
          } else {
            push(`RejectReplay(${actor})`, { [k]: 'rejected' })
          }
        } else {
          // Fixed variant: atomic BEGIN IMMEDIATE conditional UPDATE + prior-state version hash binding
          if (s.tokenState === 'issued' && s.tokenBoundVer === s.resourceVer) {
            push(`AtomicConsumeAndApply(${actor})`, {
              tokenState: 'consumed',
              resourceVer: s.resourceVer + 1,
              applyCount: s.applyCount + 1,
              [k]: 'applied',
            })
          } else {
            push(`RejectStaleOrReplay(${actor})`, { [k]: 'rejected' })
          }
        }
      }
    }

    return out
  }

  const invariants = [
    { name: 'SingleUseConsumption', check: (s) => s.applyCount <= 1 },
    { name: 'NoStaleOverwrite', check: (s) => !s.staleOverwrite },
    { name: 'ReplayAlwaysRejected', check: (s) => !(s.a1State === 'applied' && s.a2State === 'applied') },
  ]

  return runBfs({
    name: fault ? `ConfirmTokenAndMutation[${fault}]` : 'ConfirmTokenAndMutation',
    initialStates,
    stepFn,
    invariants,
  })
}

function tryRunTlc(specName) {
  const jarCandidates = [
    process.env.TLA2TOOLS_JAR,
    join(REPO_ROOT, '.tools', 'tla2tools.jar'),
    'C:\\tools\\tla2tools.jar',
  ].filter(Boolean)
  const jar = jarCandidates.find((p) => existsSync(p))
  if (!jar) return { ran: false, reason: 'tla2tools.jar not installed locally (using built-in exhaustive BFS checker)' }
  const res = spawnSync(
    'java',
    ['-XX:+UseParallelGC', '-cp', jar, 'tlc2.TLC', '-deadlock', '-config', join(HERE, `${specName}.cfg`), join(HERE, `${specName}.tla`)],
    { cwd: HERE, encoding: 'utf8', timeout: 60_000 },
  )
  return { ran: true, ok: res.status === 0, exitCode: res.status ?? 1, stdout: (res.stdout || '').slice(-600) }
}

function main() {
  const args = process.argv.slice(2)
  const outIdx = args.indexOf('--out')
  const reportPath = resolve(
    outIdx !== -1 && args[outIdx + 1]
      ? args[outIdx + 1]
      : join(REPO_ROOT, '.scratch', 'formal-report.json'),
  )

  const model1 = checkHorosaModel(null)
  const model2 = checkConfirmTokenModel(null)

  const faults = [
    { id: 'fault_lock_toctou_unlink', expectedInvariant: 'MutualExclusionOnStart', res: checkHorosaModel('fault_lock_toctou_unlink') },
    { id: 'fault_stale_lease_uncleaned', expectedInvariant: 'StaleLeaseNeverBricksStart', res: checkHorosaModel('fault_stale_lease_uncleaned') },
    { id: 'fault_failopen_pid_reuse', expectedInvariant: 'NeverKillForeignPid', res: checkHorosaModel('fault_failopen_pid_reuse') },
    { id: 'fault_keeper_ignores_child_exit', expectedInvariant: 'KeeperNeverReadyWithDeadChild', res: checkHorosaModel('fault_keeper_ignores_child_exit') },
    { id: 'fault_non_atomic_token_consume', expectedInvariant: 'SingleUseConsumption', res: checkConfirmTokenModel('fault_non_atomic_token_consume') },
    { id: 'fault_missing_prior_version_binding', expectedInvariant: 'NoStaleOverwrite', res: checkConfirmTokenModel('fault_missing_prior_version_binding') },
  ]

  const tlc = {
    HorosaLeaseAndLock: tryRunTlc('HorosaLeaseAndLock'),
    ConfirmTokenAndMutation: tryRunTlc('ConfirmTokenAndMutation'),
  }

  console.log(`[MODEL] HorosaLeaseAndLock — ok=${model1.ok}, states=${model1.statesExplored}, transitions=${model1.transitions}`)
  console.log(`[MODEL] ConfirmTokenAndMutation — ok=${model2.ok}, states=${model2.statesExplored}, transitions=${model2.transitions}`)

  let faultsCaught = 0
  for (const f of faults) {
    const caught = !f.res.ok && f.res.violated === f.expectedInvariant
    if (caught) faultsCaught += 1
    console.log(
      `[FAULT] ${f.id} -> ${caught ? 'CAUGHT' : 'MISSED'} (violated=${f.res.violated}, trace=${(f.res.counterexample || []).join(' -> ')})`,
    )
  }

  const allOk =
    model1.ok &&
    model2.ok &&
    faultsCaught === faults.length &&
    (!tlc.HorosaLeaseAndLock.ran || tlc.HorosaLeaseAndLock.ok) &&
    (!tlc.ConfirmTokenAndMutation.ran || tlc.ConfirmTokenAndMutation.ok)

  const report = {
    checkedAt: new Date().toISOString(),
    ok: allOk,
    models: {
      HorosaLeaseAndLock: model1,
      ConfirmTokenAndMutation: model2,
    },
    faultInjections: faults.map((f) => ({
      id: f.id,
      expectedInvariant: f.expectedInvariant,
      caught: !f.res.ok && f.res.violated === f.expectedInvariant,
      violated: f.res.violated,
      counterexample: f.res.counterexample,
    })),
    tlc,
  }

  mkdirSync(dirname(reportPath), { recursive: true })
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')

  assert.equal(model1.ok, true, `HorosaLeaseAndLock invariant failed: ${model1.violated}`)
  assert.equal(model2.ok, true, `ConfirmTokenAndMutation invariant failed: ${model2.violated}`)
  assert.equal(faultsCaught, faults.length, `expected ${faults.length}/${faults.length} fault injections caught (got ${faultsCaught})`)
  console.log(`[PASS] verify-formal: 2 models (${model1.statesExplored} + ${model2.statesExplored} states) + ${faultsCaught}/${faults.length} fault injections CAUGHT, tlcRan=${tlc.HorosaLeaseAndLock.ran}`)
}

main()
