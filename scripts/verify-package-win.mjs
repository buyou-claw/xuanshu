#!/usr/bin/env node
/**
 * 玄枢 v2.1 Windows 打包产物干净隔离环境自检脚本（#110）。
 *
 * 验证内容：
 *   1. SHA256SUMS.txt 真实校验
 *   2. 将分发压缩包解压到全新临时目录，复核无符号链接/junction、零密钥/凭据/.env/.dsh/开发临时文件
 *   3. 实跑 install.ps1（-SkipShortcuts -Quiet）安装到全新临时目录，核验未签名提示文案存在
 *   4. 使用全新 XUANSHU_HOME 与空 HOROSA_RUNTIME_ROOT，由随包 resources/runtime/node/node.exe 启动 server
 *   5. 核验 /api/health（schemaVersion=3, ftsEnabled=true, isolatedFromDsh=true）、/ 与全部 JS/CSS 拆包资源 200、零 DSH 痕迹
 *   6. 核验无底座时 GET /api/horosa/status 与 GET /api/horosa/tools 优雅返回未就绪引导不崩溃
 *   7. 终止服务进程后核验主 PID 与子进程无残留
 *   8. 实跑 uninstall.ps1：硬拒 ~/.dsh、默认保留用户数据、传 -RemoveData 时干净清理
 *
 * 用法：
 *   node scripts/verify-package-win.mjs [--release-dir release]
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import net from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertNoReparsePoints, scanPackageArtifacts, sha256File } from './package-win.mjs'

const HERE = resolve(fileURLToPath(import.meta.url), '..')
const REPO_ROOT = resolve(HERE, '..')

function readFlag(args, name) {
  const idx = args.indexOf(name)
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1]
  return undefined
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = net.createServer()
    srv.once('error', rejectPort)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolvePort(port))
    })
  })
}

function extractZip(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true })
  const res = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      '$ErrorActionPreference = "Stop"; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:XS_ZIP, $env:XS_DEST)',
    ],
    {
      encoding: 'utf8',
      env: { ...process.env, XS_ZIP: zipPath, XS_DEST: destDir },
      windowsHide: true,
    },
  )
  assert(res.status === 0, `解压分发压缩包失败：${(res.stderr || res.stdout || '').trim()}`)
}

function runPs1(scriptPath, args) {
  return spawnSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args],
    { encoding: 'utf8', windowsHide: true },
  )
}

function verifyChecksums(releaseDir) {
  const sumsPath = join(releaseDir, 'SHA256SUMS.txt')
  assert(existsSync(sumsPath), `缺少校验文件：${sumsPath}`)
  const lines = readFileSync(sumsPath, 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  assert(lines.length > 0, 'SHA256SUMS.txt 为空')
  const verified = []
  for (const line of lines) {
    const match = /^([0-9a-f]{64})\s{2}(.+)$/i.exec(line)
    assert(Boolean(match), `SHA256SUMS.txt 格式异常：${line}`)
    const [, expected, relPath] = match
    const target = join(releaseDir, relPath)
    assert(existsSync(target), `校验目标不存在：${relPath}`)
    const actual = sha256File(target)
    assert(actual.toLowerCase() === expected.toLowerCase(), `SHA256 不匹配：${relPath}（实际 ${actual}，期望 ${expected}）`)
    verified.push({ path: relPath, sha256: actual })
  }
  return verified
}

function listChildPids(parentPid) {
  if (process.platform !== 'win32') return []
  const res = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `@(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${Number(parentPid)}" | Select-Object -ExpandProperty ProcessId) -join ','`,
    ],
    { encoding: 'utf8', windowsHide: true },
  )
  if (res.status !== 0) return []
  return res.stdout
    .trim()
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
}

function isPidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err?.code === 'EPERM'
  }
}

async function waitForServerReady(child, timeoutMs = 15_000) {
  return new Promise((resolveReady, rejectReady) => {
    let stdoutBuf = ''
    let stderrBuf = ''
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      rejectReady(new Error(`等待随包服务就绪超时（${timeoutMs}ms）。stdout=${stdoutBuf} stderr=${stderrBuf}`))
    }, timeoutMs)

    const onData = (chunk) => {
      stdoutBuf += String(chunk)
      const match = /\[xuanshu-server\] 已就绪：(http:\/\/127\.0\.0\.1:\d+)/.exec(stdoutBuf)
      if (match && !settled) {
        settled = true
        clearTimeout(timer)
        resolveReady({ url: match[1], stdout: stdoutBuf })
      }
    }
    const onErr = (chunk) => {
      stderrBuf += String(chunk)
    }
    const onExit = (code, signal) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      rejectReady(new Error(`随包服务提前退出（code=${String(code)}, signal=${String(signal)}）。stderr=${stderrBuf}`))
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onErr)
    child.once('exit', onExit)
  })
}

async function stopChildCleanly(child) {
  const pid = child.pid
  if (!pid) return { aliveAfter: false, remainingChildren: [] }
  const exitedPromise = new Promise((r) => {
    if (child.exitCode !== null) return r()
    child.once('exit', () => r())
  })
  try {
    child.kill('SIGTERM')
  } catch { /* ignore */ }
  const grace = await Promise.race([
    exitedPromise.then(() => true),
    new Promise((r) => setTimeout(() => r(false), 3000)),
  ])
  if (!grace && process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true })
    await Promise.race([exitedPromise, new Promise((r) => setTimeout(r, 2000))])
  }
  await new Promise((r) => setTimeout(r, 300))
  return {
    pid,
    aliveAfter: isPidAlive(pid),
    remainingChildren: listChildPids(pid),
  }
}

async function runVerification({ releaseDir }) {
  const absRelease = resolve(releaseDir)
  const manifestPath = join(absRelease, 'PACKAGE-MANIFEST.json')
  assert(existsSync(manifestPath), `缺少 manifest：${manifestPath}`)
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const zipName = `XuanShu-v${manifest.releaseVersion}-win32-x64.zip`
  const zipPath = join(absRelease, zipName)
  assert(existsSync(zipPath), `缺少分发压缩包：${zipPath}`)

  const checksumResults = verifyChecksums(absRelease)
  assert(manifest.unsigned === true && /SmartScreen|未做 Windows 代码签名/.test(manifest.signingNotice || ''), 'manifest 未如实标注未签名 SmartScreen 提示')

  const tempRoot = mkdtempSync(join(tmpdir(), 'xuanshu-verify-pkg-'))
  let serverChild = null
  try {
    const extractedDir = join(tempRoot, 'extracted')
    const installedDir = join(tempRoot, 'installed')
    const isolatedHome = join(tempRoot, 'clean-home')
    const emptyHorosaRoot = join(tempRoot, 'empty-horosa')
    const emptyCacheDir = join(tempRoot, 'empty-cache')
    mkdirSync(isolatedHome, { recursive: true })
    mkdirSync(emptyHorosaRoot, { recursive: true })
    mkdirSync(emptyCacheDir, { recursive: true })

    // 1. 解压并复核产物安全 + 无 symlink/junction
    extractZip(zipPath, extractedDir)
    const linkCheck = assertNoReparsePoints(extractedDir)
    assert(linkCheck.ok, `解压产物存在 symlink/junction：${linkCheck.links.join(', ')}`)
    const scan = scanPackageArtifacts(extractedDir)
    assert(scan.ok, `解压产物安全扫描失败：${JSON.stringify(scan.findings)}`)

    const installPs1Text = readFileSync(join(extractedDir, 'install.ps1'), 'utf8')
    const uninstallPs1Text = readFileSync(join(extractedDir, 'uninstall.ps1'), 'utf8')
    assert(/SmartScreen/.test(installPs1Text) && /未做 Windows 代码签名/.test(installPs1Text), 'install.ps1 缺少未签名 SmartScreen 提示')
    assert(/SmartScreen/.test(uninstallPs1Text) && /默认保留用户数据/.test(uninstallPs1Text), 'uninstall.ps1 缺少未签名或数据保留提示')

    const coreCopyPath = join(extractedDir, 'resources', 'app', 'node_modules', '@xuanshu', 'core')
    assert(existsSync(join(coreCopyPath, 'package.json')), '缺少 @xuanshu/core 真实拷贝')
    assert(!lstatSync(coreCopyPath).isSymbolicLink(), '@xuanshu/core 不能是软链或 junction')

    // 2. 实跑 install.ps1 到全新临时目录
    const installRes = runPs1(join(extractedDir, 'install.ps1'), [
      '-InstallDir', installedDir,
      '-SkipShortcuts',
      '-Quiet',
    ])
    assert(installRes.status === 0, `install.ps1 执行失败：${(installRes.stderr || installRes.stdout || '').trim()}`)
    const bundledNodeExe = join(installedDir, 'resources', 'runtime', 'node', 'node.exe')
    const serverCli = join(installedDir, 'resources', 'app', 'packages', 'xuanshu-server', 'src', 'cli.mjs')
    assert(existsSync(join(installedDir, 'XuanShu.exe')), '安装后缺少 XuanShu.exe')
    assert(existsSync(bundledNodeExe), '安装后缺少随包 node.exe')
    assert(existsSync(serverCli), '安装后缺少 server cli.mjs')

    const nodeVerRes = spawnSync(bundledNodeExe, ['--version'], { encoding: 'utf8', windowsHide: true })
    assert(nodeVerRes.status === 0, '随包 node.exe 无法执行 --version')
    const bundledNodeVersion = nodeVerRes.stdout.trim()
    const major = Number(/^v(\d+)\./.exec(bundledNodeVersion)?.[1] || 0)
    assert(major >= 24, `随包 Node 主版本必须 >= 24，实际：${bundledNodeVersion}`)

    // 3. 干净隔离环境（无 horosa 运行时）启动随包 Node + server
    const port = await getFreePort()
    const cleanEnv = {
      ...process.env,
      XUANSHU_HOME: isolatedHome,
      HOROSA_RUNTIME_ROOT: emptyHorosaRoot,
      XUANSHU_CACHE_DIR: emptyCacheDir,
      XUANSHU_DISABLE_OS_NOTIFY: '1',
      NODE_PATH: '',
    }
    delete cleanEnv.ELECTRON_RUN_AS_NODE
    delete cleanEnv.XUANSHU_NOTIFY_URL
    delete cleanEnv.XUANSHU_NOTIFY_TOKEN

    serverChild = spawn(
      bundledNodeExe,
      [serverCli, '--home', isolatedHome, '--host', '127.0.0.1', '--port', String(port)],
      { cwd: isolatedHome, env: cleanEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    )
    const ready = await waitForServerReady(serverChild)
    const baseUrl = ready.url

    // 4. /api/health 检查
    const healthRes = await fetch(`${baseUrl}/api/health`)
    assert(healthRes.status === 200, `/api/health 状态异常：${healthRes.status}`)
    const health = await healthRes.json()
    assert(health.ok === true, '/api/health ok !== true')
    assert(health.schemaVersion === 3, `期望 schemaVersion=3，实际 ${health.schemaVersion}`)
    assert(health.ftsEnabled === true, '期望 ftsEnabled=true')
    assert(health.isolatedFromDsh === true, '期望 isolatedFromDsh=true')
    assert(resolve(health.dataDir).toLowerCase().startsWith(resolve(isolatedHome).toLowerCase()), 'dataDir 未落在隔离 XUANSHU_HOME 内')

    // 5. / 与全部拆包静态资源 200 + 零 DSH 痕迹
    const htmlRes = await fetch(`${baseUrl}/`)
    assert(htmlRes.status === 200, `/ 状态异常：${htmlRes.status}`)
    const html = await htmlRes.text()
    assert(html.includes('id="root"'), '首页缺少 #root 挂载点')
    for (const forbidden of ['DeepSeek Harness', '@dsh/', 'dsh-home']) {
      assert(!html.includes(forbidden), `首页发现 DSH 残留标记：${forbidden}`)
    }

    const assetsDir = join(installedDir, 'resources', 'app', 'packages', 'xuanshu-web', 'dist', 'assets')
    const diskAssets = readdirSync(assetsDir).filter((f) => f.endsWith('.js') || f.endsWith('.css')).sort()
    const jsAssets = diskAssets.filter((f) => f.endsWith('.js'))
    assert(jsAssets.length > 1, `期望路由级 JS 拆包数量 > 1，实际：${jsAssets.length}`)

    const refAssets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
    const assetPaths = [...new Set([...refAssets, ...diskAssets.map((f) => `/assets/${f}`)])]
    for (const assetPath of assetPaths) {
      const aRes = await fetch(`${baseUrl}${assetPath}`)
      assert(aRes.status === 200, `静态资源返回异常：${assetPath} -> ${aRes.status}`)
      const body = await aRes.text()
      assert(body.length > 0, `静态资源内容为空：${assetPath}`)
    }

    // 6. 无底座优雅降级
    const statusRes = await fetch(`${baseUrl}/api/horosa/status`)
    assert(statusRes.status === 200, `/api/horosa/status 状态异常：${statusRes.status}`)
    const horosaStatus = await statusRes.json()
    assert(horosaStatus.installed?.ready === false, `期望无底座时 installed.ready=false，实际：${JSON.stringify(horosaStatus.installed)}`)
    assert(typeof horosaStatus.detail === 'string' && horosaStatus.detail.length > 0, 'horosa/status 缺少可读 detail')

    const toolsRes = await fetch(`${baseUrl}/api/horosa/tools`)
    assert(toolsRes.status === 200, `/api/horosa/tools 状态异常：${toolsRes.status}`)
    const horosaTools = await toolsRes.json()
    assert(horosaTools.ok === true, '/api/horosa/tools ok !== true')
    assert(horosaTools.connected === false, '期望无底座时 tools.connected=false')
    assert(Array.isArray(horosaTools.tools) && horosaTools.tools.length === 0, '期望无底座时 tools 为空数组')
    assert(typeof horosaTools.detail === 'string' && horosaTools.detail.length > 0, 'horosa/tools 缺少可读引导 detail')

    // 7. 终止服务并检查无残留进程
    const stopReport = await stopChildCleanly(serverChild)
    serverChild = null
    assert(!stopReport.aliveAfter, `服务退出后主 PID ${stopReport.pid} 仍在运行`)
    assert(stopReport.remainingChildren.length === 0, `服务退出后仍有残留子进程：${stopReport.remainingChildren.join(', ')}`)

    // 8. 卸载脚本行为校验：硬拒 ~/.dsh、默认保留数据、-RemoveData 清理
    const dbPath = join(isolatedHome, 'xuanshu', 'xuanshu.db')
    assert(existsSync(dbPath), '干净启动后未生成预期 xuanshu.db')

    const dshRefuseRes = runPs1(join(installedDir, 'uninstall.ps1'), [
      '-InstallDir', installedDir,
      '-DataHome', join(homedir(), '.dsh'),
      '-RemoveData',
      '-SkipShortcuts',
      '-Quiet',
    ])
    assert(dshRefuseRes.status !== 0, 'uninstall.ps1 未拒绝触碰 ~/.dsh！')
    assert(existsSync(join(installedDir, 'XuanShu.exe')), '被拒卸载不应删除安装目录')

    const keepDataRes = runPs1(join(installedDir, 'uninstall.ps1'), [
      '-InstallDir', installedDir,
      '-DataHome', isolatedHome,
      '-SkipShortcuts',
      '-Quiet',
    ])
    assert(keepDataRes.status === 0, `默认卸载失败：${(keepDataRes.stderr || keepDataRes.stdout || '').trim()}`)
    assert(!existsSync(installedDir), '卸载后安装目录仍存在')
    assert(existsSync(dbPath), '默认卸载应保留用户数据 xuanshu.db')

    const removeDataRes = runPs1(join(extractedDir, 'uninstall.ps1'), [
      '-InstallDir', installedDir,
      '-DataHome', isolatedHome,
      '-RemoveData',
      '-SkipShortcuts',
      '-Quiet',
    ])
    assert(removeDataRes.status === 0, `-RemoveData 卸载失败：${(removeDataRes.stderr || removeDataRes.stdout || '').trim()}`)
    assert(!existsSync(isolatedHome), '传 -RemoveData 后数据目录未被清理')

    return {
      ok: true,
      releaseDir: absRelease,
      zipName,
      checksumsVerified: checksumResults.length,
      securityScan: scan,
      bundledNodeVersion,
      health: {
        schemaVersion: health.schemaVersion,
        ftsEnabled: health.ftsEnabled,
        isolatedFromDsh: health.isolatedFromDsh,
        version: health.version,
      },
      staticAssetsVerified: assetPaths.length,
      jsChunkCount: jsAssets.length,
      horosaMissingFallback: {
        statusVerdict: horosaStatus.verdict,
        installedReady: horosaStatus.installed?.ready,
        toolsConnected: horosaTools.connected,
        toolsCount: horosaTools.tools.length,
      },
      processCleanup: stopReport,
      uninstallChecks: {
        refusedRealDsh: true,
        preservedDataByDefault: true,
        removedDataWithFlag: true,
      },
    }
  } finally {
    if (serverChild) {
      await stopChildCleanly(serverChild).catch(() => {})
    }
    try {
      rmSync(tempRoot, { recursive: true, force: true })
    } catch { /* ignore */ }
  }
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isDirectRun) {
  runVerification({
    releaseDir: readFlag(process.argv.slice(2), '--release-dir') || join(REPO_ROOT, 'release'),
  })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2))
    })
    .catch((err) => {
      console.error(`[verify-package-win] 失败：${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    })
}
