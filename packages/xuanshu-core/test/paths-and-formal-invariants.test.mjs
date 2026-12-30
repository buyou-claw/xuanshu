import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HOROSA_LEASE_OWNER,
  HOROSA_LEASE_SCHEMA,
  backupDataDir,
  checkSensitiveToolArgs,
  createCangStore,
  ensureManagedHorosa,
  getSafeFreePort,
  isVerifiedHorosaChildCmdline,
  isVerifiedKeeperCmdline,
  resolveHorosaLeasePath,
  stopManagedHorosa,
  writeFileAtomic,
} from '../src/index.mjs'
import {
  canonicalizePathWithAncestor,
  containsPath,
  foldPath,
  normalizeCandidatePath,
  overlapsEitherWay,
  pathSegmentMatches,
} from '../src/paths.mjs'
import { runCliInProcess } from '../../xuanshu-cli/test/helpers/run-cli.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const STUB_SERVER = join(HERE, 'fixtures', 'stub-horosa-mcp.mjs')
const STUB_LAUNCHER = [process.execPath, STUB_SERVER]

const temps = []
const managedDirs = []

function makeTempDir(prefix = 'xs-iter3-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

async function getFreePort() {
  return getSafeFreePort('127.0.0.1')
}

afterEach(async () => {
  while (managedDirs.length) {
    await stopManagedHorosa({ dataDir: managedDirs.pop() }).catch(() => {})
  }
  while (temps.length) {
    rmSync(temps.pop(), { recursive: true, force: true })
  }
})

describe('Iter 3 · Horosa Lease Stale-Recovery & Atomic Write Invariants', () => {
  it('stale dead horosa-lease.json never bricks subsequent ensureManagedHorosa startup', async () => {
    const root = makeTempDir('xs-stale-brick-')
    const dataDir = join(root, 'xuanshu')
    managedDirs.push(dataDir)
    const port = await getFreePort()
    const leasePath = resolveHorosaLeasePath(dataDir)

    mkdirSync(dirname(leasePath), { recursive: true })
    writeFileSync(leasePath, JSON.stringify({
      schema: HOROSA_LEASE_SCHEMA,
      owner: HOROSA_LEASE_OWNER,
      leaseId: 'crashed-dead-lease-001',
      pid: 9999999,
      horosaPid: 9999998,
      port,
      status: 'ready',
      managedByKeeper: true,
      startedAt: '2026-01-01T00:00:00.000Z',
      lastUsedAt: '2026-01-01T00:00:00.000Z',
      idleTtlMs: 600_000,
    }))

    const started = await ensureManagedHorosa({
      dataDir,
      port,
      idleTtlMs: 60_000,
      ephemeral: true,
      launcher: STUB_LAUNCHER,
      startupTimeoutMs: 10_000,
    })

    expect(started.ok).toBe(true)
    expect(started.started).toBe(true)
    expect(started.leaseId).not.toBe('crashed-dead-lease-001')
    expect(started.verdict).toBe('horosa-ready')

    const rel = await started.release()
    expect(rel.stopped).toBe(true)
    expect(existsSync(leasePath)).toBe(false)
  })

  it('writeFileAtomic tolerates 20 same-millisecond concurrent writes without EEXIST collision', async () => {
    const root = makeTempDir('xs-atomic-')
    const target = join(root, 'state.json')
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        Promise.resolve().then(() => writeFileAtomic(target, JSON.stringify({ seq: i }))),
      ),
    )
    expect(results).toHaveLength(20)
    const parsed = JSON.parse(readFileSync(target, 'utf8'))
    expect(typeof parsed.seq).toBe('number')
  })

  it('PID reuse guard fails closed when process cmdline cannot be verified (null/empty/unrelated)', () => {
    expect(isVerifiedKeeperCmdline(null, 'lease-1')).toBe(false)
    expect(isVerifiedKeeperCmdline('', 'lease-1')).toBe(false)
    expect(isVerifiedKeeperCmdline('node unrelated.js', 'lease-1')).toBe(false)
    expect(isVerifiedKeeperCmdline('node horosa-keeper.mjs --lease-id other', 'lease-1')).toBe(false)
    expect(isVerifiedKeeperCmdline('node horosa-keeper.mjs --lease-id lease-1', 'lease-1')).toBe(true)

    expect(isVerifiedHorosaChildCmdline(null, 8765)).toBe(false)
    expect(isVerifiedHorosaChildCmdline('python unrelated.py', 8765)).toBe(false)
    expect(isVerifiedHorosaChildCmdline('uvx horosa-skill serve --port 8765', 8765)).toBe(true)
  })
})

describe('Iter 3 · Unified Single-Source Path Canonicalization & Security Boundaries', () => {
  it('blocks symlink/junction ancestor with non-existent leaf in cangStore.isBlockedForAi and checkSensitiveToolArgs', () => {
    const root = makeTempDir('xs-path-sym-')
    const dataDir = join(root, 'xuanshu')
    const cangTarget = join(root, 'private-vault')
    const linkToVault = join(root, 'alias-vault')
    mkdirSync(dataDir, { recursive: true })
    mkdirSync(cangTarget, { recursive: true })
    symlinkSync(cangTarget, linkToVault, process.platform === 'win32' ? 'junction' : 'dir')

    const cangStore = createCangStore(dataDir)
    cangStore.register({ path: cangTarget, name: '私密目录' })

    const nonExistentLeafViaLink = join(linkToVault, 'future-folder', 'secret.txt')
    expect(cangStore.isBlockedForAi(nonExistentLeafViaLink)).toBe(true)
    const toolCheck = checkSensitiveToolArgs({ file: nonExistentLeafViaLink }, { cangStore, dataDir })
    expect(toolCheck).toBeTruthy()
  })

  it('prevents embedded path prefix collision (D:\\data must not false-positive on D:\\database)', () => {
    expect(pathSegmentMatches('read D:\\database\\public.md', 'D:\\data')).toBe(false)
    expect(pathSegmentMatches('read D:\\data\\secret.md', 'D:\\data')).toBe(true)
    expect(pathSegmentMatches('read D:\\data', 'D:\\data')).toBe(true)
  })

  it('blocks symlinked backup target pointing inside dataDir', () => {
    const root = makeTempDir('xs-backup-sym-')
    const dataDir = join(root, 'xuanshu')
    const insideDir = join(dataDir, 'sub')
    const linkOutside = join(root, 'out-link')
    mkdirSync(insideDir, { recursive: true })
    symlinkSync(insideDir, linkOutside, process.platform === 'win32' ? 'junction' : 'dir')

    expect(() => backupDataDir({ dataDir, targetDir: join(linkOutside, 'nested-new') })).toThrow(/数据目录内部/)
  })

  it('normalizes canonical paths, case folding, and containment consistently', () => {
    const root = makeTempDir('xs-path-norm-')
    const sub = join(root, 'nested', 'missing.txt')
    expect(canonicalizePathWithAncestor(sub)).toContain('missing.txt')
    expect(containsPath(root, sub)).toBe(true)
    expect(overlapsEitherWay(sub, root)).toBe(true)
    expect(normalizeCandidatePath('~/test-sub', root)).toBe(join(root, 'test-sub'))
    if (process.platform === 'win32') {
      expect(foldPath('C:\\Users\\Demo')).toBe('c:\\users\\demo')
    }
  })
})

describe('Iter 3 · Confirm-Token Prior-State Binding (No Stale Overwrite)', () => {
  it('pu.update rejects stale confirm token with CONFIRM_MISMATCH when Pu changed between preview and confirm', async () => {
    const home = makeTempDir('xs-pu-stale-')
    const env = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-rt'),
      XUANSHU_CACHE_DIR: join(home, 'no-cache'),
    }

    // Create Pu (2-phase)
    const c1 = await runCliInProcess(['pu', 'create', '--name', '测试谱', '--content', 'v1 内容', '--home', home], { env })
    expect(c1.exitCode).toBe(0)
    const c2 = await runCliInProcess(['pu', 'create', '--name', '测试谱', '--content', 'v1 内容', '--confirm', c1.json.confirmation.token, '--home', home], { env })
    expect(c2.exitCode).toBe(0)
    const slug = c2.json.data.pu.slug

    // Actor 1 previews update to v2-A
    const u1Preview = await runCliInProcess(['pu', 'update', '--slug', slug, '--content', 'v2-A 内容', '--home', home], { env })
    expect(u1Preview.exitCode).toBe(0)
    const staleToken = u1Preview.json.confirmation.token

    // Intervening concurrent edit (Actor 2 / Web UI) commits v2-B first
    await new Promise((r) => setTimeout(r, 25))
    const u2Preview = await runCliInProcess(['pu', 'update', '--slug', slug, '--content', 'v2-B 并发更新', '--home', home], { env })
    const u2Commit = await runCliInProcess(['pu', 'update', '--slug', slug, '--content', 'v2-B 并发更新', '--confirm', u2Preview.json.confirmation.token, '--home', home], { env })
    expect(u2Commit.exitCode).toBe(0)

    // Actor 1 tries to commit stale token -> must be rejected with CONFIRM_MISMATCH (no silent clobber!)
    const staleCommit = await runCliInProcess(['pu', 'update', '--slug', slug, '--content', 'v2-A 内容', '--confirm', staleToken, '--home', home], { env })
    expect(staleCommit.exitCode).toBe(2)
    expect(staleCommit.json.error.code).toBe('CONFIRM_MISMATCH')
  })
})
