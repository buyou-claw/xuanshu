import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { openXuanshuDb, SCHEMA_VERSION } from '@xuanshu/core/db'
import { createCommandRegistry, parseArgs } from '../src/index.mjs'
import { runCli, runCliInProcess } from './helpers/run-cli.mjs'

const tempDirs = []
function makeTempDir(prefix = 'xuanshu-cli-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const ENVELOPE_KEYS = [
  'schema',
  'ok',
  'command',
  'mode',
  'perspective',
  'responseStyle',
  'data',
  'facts',
  'evidence',
  'clarification',
  'renderHint',
  'nextActions',
  'confirmation',
  'error',
]

function expectValidSingleJsonEnvelope(res) {
  expect(res.parseError).toBeNull()
  expect(res.lines.length).toBe(1)
  expect(res.json).toBeTypeOf('object')
  expect(res.json).not.toBeNull()
  for (const key of ENVELOPE_KEYS) {
    expect(Object.hasOwn(res.json, key)).toBe(true)
  }
  expect(res.json.schema).toBe('xuanshu/cli-result@1')
  expect(res.json.perspective).toEqual({
    id: 'self',
    autoReset: true,
    targetId: 'self',
  })
}

describe('xuanshu-cli · 子进程入口契约', () => {
  it('help 返回退出码 0、完整 JSON 信封且零藏库命令', async () => {
    const res = await runCli(['help'])
    expect(res.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(res)
    expect(res.json.ok).toBe(true)
    expect(res.json.command).toBe('help')
    expect(res.json.error).toBeNull()

    const commands = res.json.data.commands
    expect(Array.isArray(commands)).toBe(true)
    const names = commands.map((c) => c.name)
    expect(names).toContain('doctor')
    expect(names).toContain('help')

    for (const name of names) {
      expect(name.toLowerCase()).not.toMatch(/cang|藏/)
    }
    expect(res.stdout.toLowerCase()).not.toMatch(/"name":"[^"]*(?:cang|藏)/)
  })

  it('doctor 在空隔离 home 上只读检查：退出码 0、不创建文件、返回 horosa 只读状态', async () => {
    const tempHome = makeTempDir('xuanshu-cli-doctor-empty-')
    const res = await runCliInProcess(['doctor', '--home', tempHome], {
      env: {
        HOROSA_RUNTIME_ROOT: join(tempHome, 'no-horosa-runtime'),
        XUANSHU_CACHE_DIR: join(tempHome, 'no-horosa-cache'),
      },
    })

    expect(res.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(res)
    expect(res.json.ok).toBe(true)
    expect(res.json.command).toBe('doctor')
    expect(res.json.data.home.realDsh).toBe(false)
    expect(res.json.data.home.source).toBe('explicit')
    expect(res.json.data.db.exists).toBe(false)
    expect(res.json.data.db.initialized).toBe(false)
    expect(res.json.data.db.expectedSchemaVersion).toBe(SCHEMA_VERSION)
    expect(res.json.data.horosa.installed.installed).toBe(false)
    expect(['free', 'horosa-ready', 'occupied-foreign', 'probe-failed']).toContain(
      res.json.data.horosa.endpoint.verdict,
    )
    expect(readdirSync(tempHome)).toEqual([])
  })

  it('doctor 在已初始化隔离 home 上只读读取 SQLite schemaVersion、FTS5 与 busy_timeout', async () => {
    const tempHome = makeTempDir('xuanshu-cli-doctor-init-')
    const dbPath = join(tempHome, 'xuanshu', 'xuanshu.db')
    const handle = openXuanshuDb({ dbPath })
    handle.close()

    const res = await runCliInProcess(['doctor', '--home', tempHome], {
      env: {
        HOROSA_RUNTIME_ROOT: join(tempHome, 'no-horosa-runtime'),
        XUANSHU_CACHE_DIR: join(tempHome, 'no-horosa-cache'),
      },
    })

    expect(res.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(res)
    expect(res.json.ok).toBe(true)
    expect(res.json.command).toBe('doctor')
    expect(res.json.data.db.exists).toBe(true)
    expect(res.json.data.db.initialized).toBe(true)
    expect(res.json.data.db.schemaVersion).toBe(SCHEMA_VERSION)
    expect(res.json.data.db.expectedSchemaVersion).toBe(SCHEMA_VERSION)
    expect(res.json.data.db.ftsEnabled).toBe(true)
    expect(res.json.data.db.busyTimeoutMs).toBe(5000)
  })

  it('硬拒指向真实 ~/.dsh 及其子目录的 --home 与 XUANSHU_HOME（退出码 2、零落盘）', async () => {
    const realDsh = join(homedir(), '.dsh')
    const nestedProbe = join(realDsh, `xuanshu-v11-t01-must-not-exist-${Date.now()}`)

    const cases = [
      { args: ['doctor', '--home', realDsh], env: { XUANSHU_HOME: undefined } },
      { args: ['doctor', '--home', nestedProbe], env: { XUANSHU_HOME: undefined } },
      { args: ['doctor'], env: { XUANSHU_HOME: nestedProbe } },
      { args: ['help', '--home', realDsh], env: { XUANSHU_HOME: undefined } },
    ]

    for (const testCase of cases) {
      const res = await runCliInProcess(testCase.args, { env: testCase.env })
      expect(res.exitCode).toBe(2)
      expectValidSingleJsonEnvelope(res)
      expect(res.json.ok).toBe(false)
      expect(res.json.error.code).toBe('HOME_POINTS_TO_REAL_DSH')
    }

    expect(existsSync(nestedProbe)).toBe(false)
  })

  it('调用任何藏库命令均以退出码 2 / POLICY_BLOCKED 拦截，且注册表拒绝注册 cang 命令', async () => {
    for (const argv of [['cang'], ['cang', 'list'], ['cang.read'], ['藏'], ['cang', '--help']]) {
      const res = await runCliInProcess(argv)
      expect(res.exitCode).toBe(2)
      expectValidSingleJsonEnvelope(res)
      expect(res.json.ok).toBe(false)
      expect(res.json.error.code).toBe('POLICY_BLOCKED')
    }

    const registry = createCommandRegistry()
    expect(() =>
      registry.register({ name: 'cang.list', summary: 'forbidden', run: () => ({}) }),
    ).toThrow(/ADR-0003|cang/i)
    expect(() =>
      registry.register({ name: '藏.list', summary: 'forbidden', run: () => ({}) }),
    ).toThrow(/ADR-0003|cang|藏/i)
  })

  it('未知命令与非法参数均返回退出码 2 与可读错误码，且兼容 --json / --ephemeral 全局参数', async () => {
    const unknown = await runCliInProcess(['no-such-cmd', 'extra'])
    expect(unknown.exitCode).toBe(2)
    expectValidSingleJsonEnvelope(unknown)
    expect(unknown.json.ok).toBe(false)
    expect(unknown.json.error.code).toBe('UNKNOWN_COMMAND')

    const missingHome = await runCliInProcess(['doctor', '--home'])
    expect(missingHome.exitCode).toBe(2)
    expectValidSingleJsonEnvelope(missingHome)
    expect(missingHome.json.error.code).toBe('INVALID_ARGS')

    const emptyHome = await runCliInProcess(['doctor', '--home='])
    expect(emptyHome.exitCode).toBe(2)
    expectValidSingleJsonEnvelope(emptyHome)
    expect(emptyHome.json.error.code).toBe('INVALID_ARGS')

    const tempHome = makeTempDir('xuanshu-cli-flags-')
    const flagged = await runCliInProcess(['doctor', '--home', tempHome, '--json', '--ephemeral'], {
      env: {
        HOROSA_RUNTIME_ROOT: join(tempHome, 'no-horosa-runtime'),
        XUANSHU_CACHE_DIR: join(tempHome, 'no-horosa-cache'),
      },
    })
    expect(flagged.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(flagged)
    expect(flagged.json.ok).toBe(true)
    expect(readdirSync(tempHome)).toEqual([])
  })

  it('无参数回退至 help 并仅输出单个合法 JSON 对象（含单行纯净校验）', async () => {
    const noArgs = await runCliInProcess([])
    expect(noArgs.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(noArgs)
    expect(noArgs.json.command).toBe('help')
  })

  it('子命令异步期间发生 console.log 噪音时，会被导向 stderr，stdout 仍仅输出单个合法 JSON 对象', async () => {
    const tempHome = makeTempDir('xuanshu-cli-purity-')
    const { spawn } = await import('node:child_process')
    const { pathToFileURL } = await import('node:url')
    const { CLI_ENTRY, WORKTREE_ROOT } = await import('./helpers/run-cli.mjs')
    const coreSrc = join(WORKTREE_ROOT, 'packages', 'xuanshu-core', 'src')
    const specifierMap = {
      '@xuanshu/core': pathToFileURL(join(coreSrc, 'index.mjs')).href,
      '@xuanshu/core/home': pathToFileURL(join(coreSrc, 'home.mjs')).href,
      '@xuanshu/core/db': pathToFileURL(join(coreSrc, 'db.mjs')).href,
      '@xuanshu/core/constants': pathToFileURL(join(coreSrc, 'constants.mjs')).href,
    }
    const preload = [
      "import { registerHooks } from 'node:module'",
      `const SPECIFIER_MAP = ${JSON.stringify(specifierMap)}`,
      'registerHooks({ resolve(specifier, context, nextResolve) {',
      '  if (Object.hasOwn(SPECIFIER_MAP, specifier)) return { url: SPECIFIER_MAP[specifier], shortCircuit: true }',
      '  return nextResolve(specifier, context)',
      '} })',
      "setImmediate(() => console.log('NOISE_ON_LOG'))",
    ].join('\n')
    const preloadUrl = `data:text/javascript;base64,${Buffer.from(preload, 'utf8').toString('base64')}`

    const res = await new Promise((resolvePromise, reject) => {
      const child = spawn(
        process.execPath,
        ['--import', preloadUrl, CLI_ENTRY, 'doctor', '--home', tempHome],
        {
          cwd: WORKTREE_ROOT,
          env: {
            ...process.env,
            HOROSA_RUNTIME_ROOT: join(tempHome, 'no-horosa-runtime'),
            XUANSHU_CACHE_DIR: join(tempHome, 'no-horosa-cache'),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      let stdout = ''
      let stderr = ''
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk) => { stdout += chunk })
      child.stderr.on('data', (chunk) => { stderr += chunk })
      child.once('error', reject)
      child.once('exit', (exitCode) => {
        const trimmed = stdout.trim()
        const lines = trimmed ? trimmed.split(/\r?\n/) : []
        let json = null
        let parseError = null
        try { json = JSON.parse(trimmed) } catch (err) { parseError = String(err) }
        resolvePromise({ exitCode, stdout, stderr, lines, json, parseError })
      })
    })

    expect(res.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(res)
    expect(res.stdout).not.toContain('NOISE_ON_LOG')
    expect(res.stderr).toContain('NOISE_ON_LOG')
  })

  it('parseArgs 支持负数参数值且布尔标志不吞位置参数，严格模式拒绝未知标志', async () => {
    const negParsed = parseArgs(['bazi', 'cast', '--lat', '-33.86', '--lon', '-118.24'], {
      valueFlags: ['lat', 'lon'],
      booleanFlags: [],
      strict: true,
    })
    expect(negParsed.positionals).toEqual(['bazi', 'cast'])
    expect(negParsed.flags.lat).toBe('-33.86')
    expect(negParsed.flags.lon).toBe('-118.24')

    const negLoose = parseArgs(['--lat', '-33.86', '--lon', '-118.24'])
    expect(negLoose.positionals).toEqual([])
    expect(negLoose.flags.lat).toBe('-33.86')
    expect(negLoose.flags.lon).toBe('-118.24')

    const boolParsed = parseArgs(['--force', 'target-pos'], {
      booleanFlags: ['force'],
      valueFlags: [],
      strict: true,
    })
    expect(boolParsed.flags.force).toBe(true)
    expect(boolParsed.positionals).toEqual(['target-pos'])

    const tempHome = makeTempDir('xuanshu-cli-unknown-flag-')
    const badFlag = await runCliInProcess(['doctor', '--profle', 'self', '--home', tempHome])
    expect(badFlag.exitCode).toBe(2)
    expectValidSingleJsonEnvelope(badFlag)
    expect(badFlag.json.ok).toBe(false)
    expect(badFlag.json.error.code).toBe('INVALID_ARGS')

    const safeNonMount = await runCliInProcess(['doctor', '--mount', 'mnt-proj-safe', '--home', tempHome])
    expect(safeNonMount.exitCode).toBe(2)
    expect(safeNonMount.json.error.code).toBe('INVALID_ARGS')

    const cangMount = await runCliInProcess(['doctor', '--mount', 'cang-123', '--home', tempHome])
    expect(cangMount.exitCode).toBe(2)
    expect(cangMount.json.error.code).toBe('POLICY_BLOCKED')
  })

  it('help 支持单命令聚焦输出与 --help 跳转，未知命令返回退出码 2 UNKNOWN_COMMAND', async () => {
    const focused = await runCliInProcess(['help', 'bazi', 'cast'])
    expect(focused.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(focused)
    expect(focused.json.data.commands).toBeUndefined()
    expect(focused.json.data.command).toMatchObject({
      name: 'bazi.cast',
      tier: 1,
      requiresHorosa: true,
    })
    expect(Array.isArray(focused.json.data.command.flags)).toBe(true)
    expect(focused.json.data.command.flags.some((f) => f.name === 'lat')).toBe(true)

    const dashHelp = await runCliInProcess(['bazi', 'cast', '--help'])
    expect(dashHelp.exitCode).toBe(0)
    expectValidSingleJsonEnvelope(dashHelp)
    expect(dashHelp.json.data.command?.name).toBe('bazi.cast')

    const unknownHelp = await runCliInProcess(['help', 'no-such-cmd'])
    expect(unknownHelp.exitCode).toBe(2)
    expectValidSingleJsonEnvelope(unknownHelp)
    expect(unknownHelp.json.ok).toBe(false)
    expect(unknownHelp.json.error.code).toBe('UNKNOWN_COMMAND')
  })

  it('doctor 将 --port 透传给 checkHorosaEndpoint 并在 facts/evidence 中报告真实端口', async () => {
    const { createServer } = await import('node:http')
    const stub = createServer((req, res) => {
      if (req.method === 'GET') {
        res.writeHead(405, { allow: 'POST' })
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'doc-sess' })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { serverInfo: { version: '0.57.0' } } }))
    })
    await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve))
    const { port } = stub.address()
    try {
      const tempHome = makeTempDir('xuanshu-cli-doctor-port-')
      const res = await runCliInProcess(['doctor', '--home', tempHome, '--port', String(port)], {
        env: {
          HOROSA_RUNTIME_ROOT: join(tempHome, 'no-horosa-runtime'),
          XUANSHU_CACHE_DIR: join(tempHome, 'no-horosa-cache'),
        },
      })
      expect(res.exitCode).toBe(0)
      expectValidSingleJsonEnvelope(res)
      expect(res.json.data.horosa.endpoint.port).toBe(port)
      expect(res.json.data.horosa.endpoint.verdict).toBe('horosa-ready')
      expect(res.json.facts.join('\n')).toContain(String(port))
      expect(res.json.evidence.find((e) => e.source === 'horosa-probe')?.value.port).toBe(port)
    } finally {
      await new Promise((resolve) => stub.close(resolve))
    }
  })
})
