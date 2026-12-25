import { mkdirSync, mkdtempSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  resolveAutoStartArgs,
  resolveBundledNodeBin,
  resolveDesktopNodeLaunch,
  shouldAutoRunElectronEntry,
} from '../src/electron-entry.mjs'
import { assertNoReparsePoints, scanPackageArtifacts } from '../../../scripts/package-win.mjs'

const tempDirs = []
const tempLinks = []
afterEach(() => {
  while (tempLinks.length > 0) {
    const linkPath = tempLinks.pop()
    try { unlinkSync(linkPath) } catch {
      try { rmdirSync(linkPath) } catch { /* already gone */ }
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

function makeTempDir(prefix = 'xuanshu-pkg-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('electron-entry bundled Node 24 resolution (#110)', () => {
  it('优先探测随包 runtime/node/node.exe，再回退 XUANSHU_NODE_BIN 与 process.execPath', () => {
    const resourcesPath = 'C:\\XuanShu\\resources'
    const bundledWin = join(resourcesPath, 'runtime', 'node', 'node.exe')
    const execPath = 'C:\\XuanShu\\XuanShu.exe'

    expect(
      resolveBundledNodeBin({
        resourcesPath,
        execPath,
        platform: 'win32',
        env: { XUANSHU_NODE_BIN: 'E:\\nodejs\\node.exe' },
        exists: (p) => p === bundledWin,
      }),
    ).toBe(bundledWin)

    expect(
      resolveBundledNodeBin({
        resourcesPath,
        execPath,
        platform: 'win32',
        hereDir: 'C:\\repo\\packages\\xuanshu-desktop\\src',
        env: { XUANSHU_NODE_BIN: '  E:\\nodejs\\node.exe  ' },
        exists: () => false,
      }),
    ).toBe('E:\\nodejs\\node.exe')

    expect(
      resolveBundledNodeBin({
        resourcesPath,
        execPath,
        platform: 'win32',
        hereDir: 'C:\\repo\\packages\\xuanshu-desktop\\src',
        env: { XUANSHU_NODE_BIN: '   ' },
        exists: () => false,
      }),
    ).toBe(execPath)
  })

  it('随包/外部 Node 24 启动时剥离 ELECTRON_RUN_AS_NODE，回退 execPath 时才注入 ELECTRON_RUN_AS_NODE=1', () => {
    const resourcesPath = 'C:\\XuanShu\\resources'
    const bundledWin = join(resourcesPath, 'runtime', 'node', 'node.exe')
    const execPath = 'C:\\XuanShu\\XuanShu.exe'

    const bundledLaunch = resolveDesktopNodeLaunch({
      resourcesPath,
      execPath,
      platform: 'win32',
      env: { ELECTRON_RUN_AS_NODE: '1', FOO: 'bar' },
      exists: (p) => p === bundledWin,
    })
    expect(bundledLaunch.nodeBin).toBe(bundledWin)
    expect(bundledLaunch.baseEnv.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bundledLaunch.baseEnv.FOO).toBe('bar')

    const fallbackLaunch = resolveDesktopNodeLaunch({
      resourcesPath,
      execPath,
      platform: 'win32',
      hereDir: 'C:\\repo\\packages\\xuanshu-desktop\\src',
      env: { FOO: 'baz' },
      exists: () => false,
    })
    expect(fallbackLaunch.nodeBin).toBe(execPath)
    expect(fallbackLaunch.baseEnv.ELECTRON_RUN_AS_NODE).toBe('1')
    expect(fallbackLaunch.baseEnv.FOO).toBe('baz')
  })

  it('被测试导入时不自动拉起 main()，仅在直接执行入口或打包 Electron 主进程时自动启动', () => {
    const entryPath = join('C:\\XuanShu', 'resources', 'app', 'packages', 'xuanshu-desktop', 'src', 'electron-entry.mjs')
    const entryUrl = 'file:///C:/XuanShu/resources/app/packages/xuanshu-desktop/src/electron-entry.mjs'

    expect(shouldAutoRunElectronEntry({
      argv: ['node', 'C:\\repo\\node_modules\\vitest\\vitest.mjs'],
      versions: { node: '24.19.0' },
      entryUrl,
    })).toBe(false)

    expect(shouldAutoRunElectronEntry({
      argv: ['electron.exe', entryPath],
      versions: { node: '22.0.0', electron: '38.2.2' },
      defaultApp: true,
      type: 'browser',
      entryUrl,
    })).toBe(true)

    expect(shouldAutoRunElectronEntry({
      argv: ['XuanShu.exe'],
      versions: { node: '22.0.0', electron: '38.2.2' },
      defaultApp: false,
      type: 'browser',
      entryUrl,
    })).toBe(true)
  })

  it('未打包源码直跑 electron 时传入入口脚本作为 autoStartArgs，打包后 XuanShu.exe 不传额外参数', () => {
    const entryUrl = 'file:///C:/repo/packages/xuanshu-desktop/src/electron-entry.mjs'
    const entryPath = join('C:\\repo', 'packages', 'xuanshu-desktop', 'src', 'electron-entry.mjs')

    expect(resolveAutoStartArgs({ defaultApp: true, execPath: 'C:\\custom\\host.exe', entryUrl })).toEqual([entryPath])
    expect(resolveAutoStartArgs({ defaultApp: false, execPath: 'C:\\tools\\electron.exe', entryUrl })).toEqual([entryPath])
    expect(resolveAutoStartArgs({ defaultApp: false, execPath: '/usr/bin/electron', entryUrl })).toEqual([entryPath])
    expect(resolveAutoStartArgs({ defaultApp: false, execPath: 'C:\\XuanShu\\XuanShu.exe', entryUrl })).toBeUndefined()
  })
})

describe('package-win security & integrity scanner (#110)', () => {
  it('干净目录通过扫描且合法策略字面量不误报', () => {
    const root = makeTempDir()
    mkdirSync(join(root, 'resources', 'app', 'packages', 'xuanshu-core', 'src'), { recursive: true })
    mkdirSync(join(root, 'resources', 'app', 'node_modules', '@xuanshu', 'core'), { recursive: true })
    writeFileSync(
      join(root, 'resources', 'app', 'packages', 'xuanshu-core', 'src', 'policy.mjs'),
      "export const BLOCKED = ['horosa-mcp.token', 'providers.json', '.dsh']\n",
      'utf8',
    )
    writeFileSync(join(root, 'resources', 'app', 'node_modules', '@xuanshu', 'core', 'package.json'), '{"name":"@xuanshu/core"}\n')

    expect(assertNoReparsePoints(root)).toEqual({ ok: true, count: 0, links: [] })
    const scan = scanPackageArtifacts(root)
    expect(scan.ok).toBe(true)
    expect(scan.findings).toEqual([])
    expect(scan.reparsePoints).toBe(0)
  })

  it('拦截泄漏凭据文件、.env、.dsh 目录、开发临时目录与测试目录', () => {
    const root = makeTempDir()
    const badFiles = [
      'horosa-mcp.token',
      'providers.json',
      join('credentials', 'api.json'),
      '.env',
      '.env.local',
      join('.dsh', 'config.json'),
      join('.xuanshu-dev', 'xuanshu.db'),
      join('ux-reports', 'r1', 'report.json'),
      join('.scratch', 'note.txt'),
      join('resources', 'app', 'packages', 'xuanshu-core', 'test', 'leak.test.mjs'),
    ]
    for (const rel of badFiles) {
      const full = join(root, rel)
      mkdirSync(join(full, '..'), { recursive: true })
      writeFileSync(full, 'x\n', 'utf8')
    }

    const scan = scanPackageArtifacts(root)
    expect(scan.ok).toBe(false)
    for (const rel of badFiles) {
      const normalized = rel.replaceAll('\\', '/')
      expect(scan.findings.some((f) => f.path.includes(normalized) || normalized.startsWith(f.path))).toBe(true)
    }
  })

  it('拦截文本中疑似泄漏的 sk- 密钥、Bearer 令牌、私钥块与真实 .dsh 用户路径', () => {
    const root = makeTempDir()
    const fakeSk = ['sk', 'proj', 'ABCDEF0123456789abcdef0123'].join('-')
    const fakeBearer = ['Bearer', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'].join(' ')
    const fakeKey = ['-----BEGIN', 'RSA PRIVATE KEY-----'].join(' ')
    const fakeDshPath = ['C:\\Users\\alice', '.dsh', 'settings.json'].join('\\')

    writeFileSync(join(root, 'a.js'), `const k = "${fakeSk}"\n`, 'utf8')
    writeFileSync(join(root, 'b.json'), JSON.stringify({ auth: fakeBearer }), 'utf8')
    writeFileSync(join(root, 'c.txt'), `${fakeKey}\n`, 'utf8')
    writeFileSync(join(root, 'd.mjs'), `const p = ${JSON.stringify(fakeDshPath)}\n`, 'utf8')

    const scan = scanPackageArtifacts(root)
    expect(scan.ok).toBe(false)
    expect(scan.findings.some((f) => f.path === 'a.js' && f.kind === 'secret-content')).toBe(true)
    expect(scan.findings.some((f) => f.path === 'b.json' && f.kind === 'secret-content')).toBe(true)
    expect(scan.findings.some((f) => f.path === 'c.txt' && f.kind === 'secret-content')).toBe(true)
    expect(scan.findings.some((f) => f.path === 'd.mjs' && f.kind === 'secret-content')).toBe(true)
  })

  it('拒绝任何 symlink 或 junction，确保产物目录为真实拷贝', () => {
    const target = makeTempDir('xuanshu-pkg-target-')
    writeFileSync(join(target, 'index.mjs'), 'export const ok = true\n', 'utf8')

    const root = makeTempDir('xuanshu-pkg-linkroot-')
    const coreDir = join(root, 'resources', 'app', 'node_modules', '@xuanshu')
    mkdirSync(coreDir, { recursive: true })
    const linkPath = join(coreDir, 'core')
    symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
    tempLinks.push(linkPath)

    const reparse = assertNoReparsePoints(root)
    expect(reparse.ok).toBe(false)
    expect(reparse.count).toBeGreaterThanOrEqual(1)
    expect(reparse.links[0]).toContain('core')

    const scan = scanPackageArtifacts(root)
    expect(scan.ok).toBe(false)
    expect(scan.reparsePoints).toBeGreaterThanOrEqual(1)
    expect(scan.findings.some((f) => f.kind === 'reparse-point')).toBe(true)
  })
})
