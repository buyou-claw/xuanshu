import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  HOROSA_LAUNCHER_ENV,
  createCangStore,
  stopManagedHorosa,
} from '@xuanshu/core'
import { WORKTREE_ROOT, runCli, runCliInProcess } from './helpers/run-cli.mjs'

const STUB_SERVER = join(WORKTREE_ROOT, 'packages', 'xuanshu-cli', 'test', 'fixtures', 'stub-tools-horosa-mcp.mjs')
const STUB_LAUNCHER_JSON = JSON.stringify([process.execPath, STUB_SERVER])

const tempDirs = []
const managedDataDirs = []

function makeTempDir(prefix = 'xs-cli-htools-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function trackDataDir(home) {
  const dataDir = join(home, 'xuanshu')
  managedDataDirs.push(dataDir)
  return dataDir
}

async function getFreePort() {
  const srv = createServer()
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const { port } = srv.address()
  await new Promise((resolve) => srv.close(resolve))
  return port
}

function stubEnv() {
  return { [HOROSA_LAUNCHER_ENV]: STUB_LAUNCHER_JSON }
}

function offlineEnv(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-cache'),
    [HOROSA_LAUNCHER_ENV]: undefined,
  }
}

function expectSingleEnvelope(res) {
  expect(res.parseError).toBeNull()
  expect(res.lines.length).toBe(1)
  expect(res.json).toBeTypeOf('object')
  expect(res.json.schema).toBe('xuanshu/cli-result@1')
}

afterEach(async () => {
  while (managedDataDirs.length) {
    await stopManagedHorosa({ dataDir: managedDataDirs.pop() }).catch(() => {})
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('xuanshu-cli · horosa search / call（白名单、澄清闸、路径拦截与零 token 泄漏）', () => {
  it('help 注册 horosa.search 与 horosa.call，search 返回过滤后的只读技法且不泄漏破坏性工具与 token', async () => {
    const help = await runCliInProcess(['help'])
    expect(help.exitCode).toBe(0)
    const names = help.json.data.commands.map((c) => c.name)
    expect(names).toContain('horosa.search')
    expect(names).toContain('horosa.call')

    const home = makeTempDir('xs-htools-search-')
    const dataDir = trackDataDir(home)
    const port = await getFreePort()

    const res = await runCli(
      ['horosa', 'search', '--query', '黄历', '--category', 'cn', '--limit', '5', '--home', home, '--port', String(port)],
      { env: stubEnv() },
    )
    expect(res.exitCode).toBe(0)
    expectSingleEnvelope(res)
    expect(res.json.ok).toBe(true)
    expect(res.json.command).toBe('horosa.search')
    expect(res.json.responseStyle).toBe('receipt')
    expect(res.json.data.tools.map((t) => t.name)).toContain('horosa_cn_huangli')
    expect(res.json.data.totalCount).toBe(6)
    expect(res.json.data.readOnlyCount).toBe(4)
    expect(res.json.data.blockedCount).toBe(2)

    // 空 query 按全部只读返回，绝不含破坏性/记忆写入工具
    const allRes = await runCliInProcess(
      ['horosa', 'search', '--limit', '10', '--home', home, '--port', String(port)],
      { env: stubEnv() },
    )
    expect(allRes.exitCode).toBe(0)
    const foundNames = allRes.json.data.tools.map((t) => t.name)
    expect(foundNames).not.toContain('horosa_report_render')
    expect(foundNames).not.toContain('horosa_memory_record_answer')

    const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
    expect(existsSync(tokenPath)).toBe(true)
    const token = readFileSync(tokenPath, 'utf8').trim()
    expect(res.stdout).not.toContain(token)
    expect(allRes.stdout).not.toContain(token)

    await stopManagedHorosa({ dataDir, port })
  }, 20_000)

  it('horosa call 放行安全工具并脱敏 token，拦截破坏性门面与敏感路径/--args-file，透出澄清闸与超时 recoveryHint', async () => {
    const root = makeTempDir('xs-htools-call-')
    const home = join(root, 'xs-home')
    const dataDir = trackDataDir(home)
    const cangDir = join(root, 'secret-cang')
    const cangFile = join(cangDir, 'args.json')
    const safeArgsFile = join(root, 'huangli-args.json')
    mkdirSync(cangDir, { recursive: true })
    writeFileSync(cangFile, JSON.stringify({ date: '2026-12-26' }), 'utf8')
    writeFileSync(safeArgsFile, JSON.stringify({ date: '2026-12-26', zone: 'Asia/Shanghai' }), 'utf8')
    createCangStore(dataDir).register({ path: cangFile, name: '私密参数', tags: ['私'] })

    const port = await getFreePort()

    // 1. 破坏性/写工具在唤醒底座前即硬拒（POLICY_BLOCKED, exit 2）
    for (const blockedTool of ['horosa_report_render', 'horosa_memory_record_answer']) {
      const blocked = await runCliInProcess(
        ['horosa', 'call', '--tool', blockedTool, '--args', '{}', '--home', home, '--port', String(port)],
        { env: offlineEnv(home) },
      )
      expect(blocked.exitCode).toBe(2)
      expectSingleEnvelope(blocked)
      expect(blocked.json.error.code).toBe('POLICY_BLOCKED')
    }

    // 2. --args-file 命中藏库 / ~/.dsh 硬拒（POLICY_BLOCKED, exit 2）
    for (const badPath of [cangFile, join(homedir(), '.dsh', 'config.json')]) {
      const blocked = await runCliInProcess(
        ['horosa', 'call', '--tool', 'horosa_cn_huangli', '--args-file', badPath, '--home', home, '--port', String(port)],
        { env: offlineEnv(home) },
      )
      expect(blocked.exitCode).toBe(2)
      expect(blocked.json.error.code).toBe('POLICY_BLOCKED')
    }

    // 3. 参数正文引用藏库路径硬拒（POLICY_BLOCKED, exit 2）
    const argBlocked = await runCliInProcess(
      ['horosa', 'call', '--tool', 'horosa_cn_huangli', '--args', JSON.stringify({ date: cangFile }), '--home', home, '--port', String(port)],
      { env: offlineEnv(home) },
    )
    expect(argBlocked.exitCode).toBe(2)
    expect(argBlocked.json.error.code).toBe('POLICY_BLOCKED')

    // 4. 安全工具通过 --args-file 调用成功，返回 four-part + 依据卡，且绝不回显 token
    const okRes = await runCli(
      ['horosa', 'call', '--tool', 'horosa_cn_huangli', '--args-file', safeArgsFile, '--home', home, '--port', String(port)],
      { env: stubEnv() },
    )
    expect(okRes.exitCode).toBe(0)
    expectSingleEnvelope(okRes)
    expect(okRes.json.command).toBe('horosa.call')
    expect(okRes.json.responseStyle).toBe('four-part')
    expect(okRes.json.data.tool).toBe('horosa_cn_huangli')
    expect(okRes.json.data.result.data.ganzhi).toBe('丙午年 庚子月 甲子日')
    expect(okRes.json.evidence.length).toBe(1)
    expect(okRes.json.evidence[0].status).toBe('done')

    const token = readFileSync(join(dataDir, 'credentials', 'horosa-mcp.token'), 'utf8').trim()
    expect(okRes.stdout).not.toContain(token)

    // 5. 澄清闸门原样透出（HOROSA_CLARIFICATION_REQUIRED, exit 2）
    const gated = await runCliInProcess(
      ['horosa', 'call', '--tool', 'horosa_cn_huangli', '--args', JSON.stringify({ date: 'TRIGGER_GATE' }), '--home', home, '--port', String(port)],
      { env: stubEnv() },
    )
    expect(gated.exitCode).toBe(2)
    expectSingleEnvelope(gated)
    expect(gated.json.error.code).toBe('HOROSA_CLARIFICATION_REQUIRED')
    expect(gated.json.clarification?.required).toBe(true)
    expect(gated.json.clarification?.message).toContain('时区口径')

    // 6. 超时返回结构化错误 + recoveryHint（exit 1）
    const timedOut = await runCliInProcess(
      [
        'horosa', 'call',
        '--tool', 'horosa_cn_huangli',
        '--args', JSON.stringify({ date: 'TRIGGER_TIMEOUT' }),
        '--timeout-ms', '500',
        '--home', home,
        '--port', String(port),
      ],
      { env: stubEnv() },
    )
    expect(timedOut.exitCode).toBe(1)
    expectSingleEnvelope(timedOut)
    expect(timedOut.json.error.code).toBe('TOOL_TIMEOUT')
    expect(timedOut.json.error.recoveryHint).toBeTruthy()

    await stopManagedHorosa({ dataDir, port })
  }, 25_000)
})
