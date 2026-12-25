#!/usr/bin/env node
/**
 * 玄枢 v2.1 Windows 零联网可复现打包脚本（#110）。
 *
 * 方案：
 *   - 复用本机预缓存 Electron 38 zip（自动跳过损坏缓存条目）
 *   - 随包附带本机 Node 24 二进制至 resources/runtime/node/node.exe（解决 Electron 38 内置 Node 22 缺少 node:sqlite 问题）
 *   - 因随包 node.exe 子进程启动 cli.mjs 无法直接读取 .asar 内部文件，采用干净的 resources/app/ 目录结构
 *   - @xuanshu/core 以真实目录拷贝放入 resources/app/node_modules/@xuanshu/core（零 symlink / junction）
 *   - 打包前强制执行无重解析点检查 + 秘密/凭据/.env/.dsh/开发临时目录安全扫描
 *   - 当前产物未做 Windows 代码签名，安装/卸载脚本与 manifest 均如实标注 SmartScreen 提示
 *
 * 用法：
 *   node scripts/package-win.mjs [--electron-zip <zip>] [--node-bin <node.exe>] [--out-dir <dir>] [--version 2.1.0] [--skip-web-build]
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, parse, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertIsolatedHome } from '../packages/xuanshu-core/src/home.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const DEFAULT_OUT_DIR = join(REPO_ROOT, 'release')
const DEFAULT_RELEASE_VERSION = '2.1.0'
const DEFAULT_ELECTRON_TARGET = 'electron-v38.2.2-win32-x64.zip'
const DEFAULT_NODE_CANDIDATE = 'E:\\nodejs\\node.exe'
const SIGNING_NOTICE =
  '当前安装包未做 Windows 代码签名；首次运行可能触发 SmartScreen「未知发布者」提示或安全软件误报。请核对 SHA256SUMS.txt 后再决定继续运行。'

const FORBIDDEN_NAMES = new Set([
  '.xuanshu-dev',
  'ux-reports',
  '.scratch',
  '.dsh',
  '.dsh-home',
  '.experience-home',
  '.upstream',
  '.audit',
  '.git',
  'credentials',
  'horosa-mcp.token',
  'providers.json',
  '.env',
  'test',
])

const FORBIDDEN_FILE_PATTERNS = [
  /^\.env\..+/i,
  /\.test\.[mc]?[jt]sx?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.pfx$/i,
  /\.p12$/i,
  /\.db$/i,
  /\.sqlite3?$/i,
  /\.db-(?:wal|shm)$/i,
]

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.txt',
  '.md',
  '.ps1',
  '.cmd',
  '.svg',
  '.map',
  '.xml',
  '.yml',
  '.yaml',
])

const MAX_SCAN_TEXT_BYTES = 5 * 1024 * 1024

const SECRET_CONTENT_PATTERNS = [
  { label: 'api-key-sk', regex: /(?<![A-Za-z0-9_-])sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}/ },
  { label: 'bearer-token', regex: /\bBearer\s+[A-Za-z0-9._\-]{16,}/i },
  { label: 'private-key-block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { label: 'win-user-dsh-path', regex: /[A-Za-z]:(?:\\{1,2}|\/)+Users(?:\\{1,2}|\/)+[^\\/\s"'`]+(?:\\{1,2}|\/)+\.dsh\b/i },
  { label: 'unix-user-dsh-path', regex: /\/(?:home|Users)\/[^/\s"'`]+\/\.dsh\b/i },
]

function normalizeRel(rootDir, fullPath) {
  return relative(rootDir, fullPath).replaceAll('\\', '/')
}

export function sha256File(filePath) {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

export function assertNoReparsePoints(rootDir) {
  const links = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const fullPath = join(dir, name)
      const st = lstatSync(fullPath)
      if (st.isSymbolicLink()) {
        links.push(normalizeRel(rootDir, fullPath))
        continue
      }
      if (st.isDirectory()) {
        walk(fullPath)
      }
    }
  }
  if (existsSync(rootDir)) {
    const rootStat = lstatSync(rootDir)
    if (rootStat.isSymbolicLink()) {
      links.push('.')
    } else if (rootStat.isDirectory()) {
      walk(rootDir)
    }
  }
  return { ok: links.length === 0, count: links.length, links }
}

export function scanPackageArtifacts(rootDir) {
  const findings = []
  let filesScanned = 0
  let textFilesScanned = 0
  let reparsePoints = 0

  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const fullPath = join(dir, name)
      const rel = normalizeRel(rootDir, fullPath)
      const lowerName = name.toLowerCase()
      const st = lstatSync(fullPath)

      if (st.isSymbolicLink()) {
        reparsePoints += 1
        findings.push({ kind: 'reparse-point', path: rel, detail: '检测到符号链接或 junction，禁止混入产物' })
        continue
      }

      if (FORBIDDEN_NAMES.has(lowerName)) {
        findings.push({ kind: 'forbidden-path', path: rel, detail: `禁止包含目录/文件：${name}` })
      } else if (st.isFile() && FORBIDDEN_FILE_PATTERNS.some((re) => re.test(name))) {
        findings.push({ kind: 'forbidden-path', path: rel, detail: `禁止包含敏感/测试/数据库文件：${name}` })
      }

      if (st.isDirectory()) {
        walk(fullPath)
        continue
      }

      if (!st.isFile()) continue
      filesScanned += 1

      const ext = extname(name).toLowerCase()
      if (!TEXT_EXTENSIONS.has(ext) || st.size > MAX_SCAN_TEXT_BYTES) continue
      textFilesScanned += 1

      let text
      try {
        text = readFileSync(fullPath, 'utf8')
      } catch {
        continue
      }
      for (const rule of SECRET_CONTENT_PATTERNS) {
        const match = rule.regex.exec(text)
        if (match) {
          findings.push({
            kind: 'secret-content',
            path: rel,
            rule: rule.label,
            detail: `命中敏感模式 ${rule.label}（已脱敏，不回显原文）`,
          })
        }
      }
    }
  }

  if (!existsSync(rootDir)) {
    throw new Error(`产物扫描目录不存在：${rootDir}`)
  }
  walk(rootDir)

  return {
    ok: findings.length === 0,
    filesScanned,
    textFilesScanned,
    reparsePoints,
    findings,
  }
}

function runPwsh(command, envPatch = {}) {
  const res = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
    encoding: 'utf8',
    env: { ...process.env, ...envPatch },
    windowsHide: true,
  })
  return res
}

function inspectElectronZip(zipPath) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$z = [System.IO.Compression.ZipFile]::OpenRead($env:XS_ZIP_PATH)',
    'try {',
    '  $hasExe = $false',
    '  foreach ($e in $z.Entries) {',
    '    if ($e.FullName -eq "electron.exe") { $hasExe = $true; break }',
    '  }',
    '  Write-Output ("{0}|{1}" -f $z.Entries.Count, $hasExe)',
    '} finally { $z.Dispose() }',
  ].join('; ')
  const res = runPwsh(script, { XS_ZIP_PATH: zipPath })
  if (res.status !== 0) {
    return { ok: false, reason: (res.stderr || res.stdout || '无法读取压缩包').trim() }
  }
  const line = res.stdout.trim().split(/\r?\n/).at(-1) || ''
  const [countRaw, hasExeRaw] = line.split('|')
  const entryCount = Number(countRaw)
  const hasExe = String(hasExeRaw).toLowerCase() === 'true'
  if (!Number.isInteger(entryCount) || entryCount <= 0 || !hasExe) {
    return { ok: false, reason: `压缩包条目异常（entries=${countRaw}, hasElectronExe=${hasExeRaw}）` }
  }
  return { ok: true, entryCount }
}

function extractZip(zipPath, destDir) {
  mkdirSync(destDir, { recursive: true })
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:XS_ZIP_PATH, $env:XS_DEST_DIR)',
  ].join('; ')
  const res = runPwsh(script, { XS_ZIP_PATH: zipPath, XS_DEST_DIR: destDir })
  if (res.status !== 0) {
    throw new Error(`解压 Electron 缓存失败：${(res.stderr || res.stdout || '').trim()}`)
  }
}

export function createZipFromDirectory(srcDir, zipPath) {
  if (existsSync(zipPath)) rmSync(zipPath, { force: true })
  mkdirSync(dirname(zipPath), { recursive: true })
  const script = [
    '$ErrorActionPreference = "Stop"',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:XS_SRC_DIR, $env:XS_ZIP_PATH, [System.IO.Compression.CompressionLevel]::Optimal, $false)',
  ].join('; ')
  const res = runPwsh(script, { XS_SRC_DIR: srcDir, XS_ZIP_PATH: zipPath })
  if (res.status !== 0) {
    throw new Error(`生成分发压缩包失败：${(res.stderr || res.stdout || '').trim()}`)
  }
}

function listCachedElectronZips(cacheRoot) {
  const results = []
  if (!cacheRoot || !existsSync(cacheRoot)) return results
  const stack = [cacheRoot]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile() && /^electron-v\d+\.\d+\.\d+-win32-x64\.zip$/i.test(entry.name)) {
        results.push(full)
      }
    }
  }
  return results.sort((a, b) => {
    const aExact = a.toLowerCase().endsWith(DEFAULT_ELECTRON_TARGET.toLowerCase()) ? 0 : 1
    const bExact = b.toLowerCase().endsWith(DEFAULT_ELECTRON_TARGET.toLowerCase()) ? 0 : 1
    if (aExact !== bExact) return aExact - bExact
    const aV38 = /electron-v38\./i.test(a) ? 0 : 1
    const bV38 = /electron-v38\./i.test(b) ? 0 : 1
    if (aV38 !== bV38) return aV38 - bV38
    return a.localeCompare(b)
  })
}

export function resolveElectronZip({ explicitZip, env = process.env, localAppData = process.env.LOCALAPPDATA } = {}) {
  const skipped = []
  const explicit = explicitZip || env?.XUANSHU_ELECTRON_ZIP
  if (explicit) {
    const abs = resolve(explicit)
    if (!existsSync(abs)) throw new Error(`指定的 Electron 缓存压缩包不存在：${abs}`)
    const probe = inspectElectronZip(abs)
    if (!probe.ok) throw new Error(`指定的 Electron 缓存压缩包无效（${abs}）：${probe.reason}`)
    return { zipPath: abs, skipped }
  }
  const cacheRoot = localAppData
    ? join(localAppData, 'electron', 'Cache')
    : join(homedir(), 'AppData', 'Local', 'electron', 'Cache')
  const candidates = listCachedElectronZips(cacheRoot)
  for (const candidate of candidates) {
    const probe = inspectElectronZip(candidate)
    if (probe.ok) return { zipPath: candidate, skipped }
    skipped.push({ path: candidate, reason: probe.reason })
  }
  throw new Error(
    `未在 ${cacheRoot} 找到可用的 win32-x64 Electron 压缩包（已跳过损坏条目：${skipped.length}）。请通过 --electron-zip 或 XUANSHU_ELECTRON_ZIP 指定有效压缩包。`,
  )
}

function probeNodeVersion(nodeBin) {
  const res = spawnSync(nodeBin, ['--version'], { encoding: 'utf8', windowsHide: true })
  if (res.status !== 0) return null
  const version = res.stdout.trim()
  const match = /^v(\d+)\./.exec(version)
  if (!match) return null
  return { version, major: Number(match[1]) }
}

export function resolveNode24Bin({ explicitNodeBin, env = process.env } = {}) {
  const candidates = [
    explicitNodeBin,
    env?.XUANSHU_NODE_BIN,
    DEFAULT_NODE_CANDIDATE,
    process.execPath,
  ].filter((c) => typeof c === 'string' && c.trim().length > 0)

  const seen = new Set()
  for (const raw of candidates) {
    const candidate = resolve(raw.trim())
    const key = process.platform === 'win32' ? candidate.toLowerCase() : candidate
    if (seen.has(key)) continue
    seen.add(key)
    if (!existsSync(candidate)) continue
    const info = probeNodeVersion(candidate)
    if (info && info.major >= 24) {
      return { nodeBin: candidate, version: info.version }
    }
  }
  throw new Error('未找到可用的 Node >= 24 可执行文件；请通过 --node-bin 或 XUANSHU_NODE_BIN 指定 Node 24 node.exe。')
}

function toWindowsPs1(text) {
  const crlf = text.replace(/\r?\n/g, '\r\n')
  return `\uFEFF${crlf}`
}

function toWindowsCmd(text) {
  return text.replace(/\r?\n/g, '\r\n')
}

function buildInstallPs1(releaseVersion) {
  return toWindowsPs1(`param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\\XuanShu'),
  [switch]$NoShortcuts,
  [switch]$SkipShortcuts,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$SourceDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetRoot = [System.IO.Path]::GetFullPath($InstallDir)
$RealDsh = [System.IO.Path]::GetFullPath((Join-Path $env:USERPROFILE '.dsh'))
$DriveRoot = [System.IO.Path]::GetPathRoot($TargetRoot)

if ($TargetRoot.TrimEnd('\\').ToLowerInvariant() -eq $DriveRoot.TrimEnd('\\').ToLowerInvariant()) {
  throw "拒绝安装到磁盘根目录：$TargetRoot"
}
if ($TargetRoot.TrimEnd('\\').ToLowerInvariant() -eq $RealDsh.TrimEnd('\\').ToLowerInvariant() -or $TargetRoot.ToLowerInvariant().StartsWith($RealDsh.TrimEnd('\\').ToLowerInvariant() + '\\')) {
  throw "安全硬门：拒绝将玄枢安装到 DSH 目录（$RealDsh）。"
}

if (-not $Quiet) {
  Write-Host "=== 安装玄枢 v${releaseVersion} ===" -ForegroundColor Cyan
  Write-Host "[提示] ${SIGNING_NOTICE}" -ForegroundColor Yellow
  Write-Host "安装目标：$TargetRoot"
  Write-Host "用户数据（默认 ~/.xuanshu）与 ~/.dsh 均不会被修改。"
}

$Running = Get-Process -Name 'XuanShu' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.Path -and [System.IO.Path]::GetFullPath($_.Path).ToLowerInvariant().StartsWith($TargetRoot.TrimEnd('\\').ToLowerInvariant() + '\\') } catch { $false }
}
if ($Running) {
  throw "检测到目标目录下的 XuanShu.exe 正在运行，请先退出后再安装。"
}

$SourceNorm = $SourceDir.TrimEnd('\\').ToLowerInvariant()
$TargetNorm = $TargetRoot.TrimEnd('\\').ToLowerInvariant()
if ($SourceNorm -ne $TargetNorm) {
  New-Item -ItemType Directory -Force -Path $TargetRoot | Out-Null
  Get-ChildItem -LiteralPath $SourceDir -Force | ForEach-Object {
    $Dest = Join-Path $TargetRoot $_.Name
    if (Test-Path -LiteralPath $Dest) {
      Remove-Item -LiteralPath $Dest -Recurse -Force
    }
    Copy-Item -LiteralPath $_.FullName -Destination $Dest -Recurse -Force
  }
}

$ExePath = Join-Path $TargetRoot 'XuanShu.exe'
if (-not (Test-Path -LiteralPath $ExePath)) {
  throw "安装校验失败：未找到 $ExePath"
}

if (-not $NoShortcuts -and -not $SkipShortcuts) {
  $Wsh = New-Object -ComObject WScript.Shell
  $StartMenuDir = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'
  $DesktopDir = [Environment]::GetFolderPath('Desktop')
  foreach ($Dir in @($StartMenuDir, $DesktopDir)) {
    if ($Dir -and (Test-Path -LiteralPath $Dir)) {
      $Shortcut = $Wsh.CreateShortcut((Join-Path $Dir '玄枢.lnk'))
      $Shortcut.TargetPath = $ExePath
      $Shortcut.WorkingDirectory = $TargetRoot
      $Shortcut.Description = '玄枢 — 独立本地优先的个人 AI 中枢'
      $Shortcut.Save()
    }
  }
}

if (-not $Quiet) {
  Write-Host "安装完成：$ExePath" -ForegroundColor Green
  Write-Host "如需卸载，请运行：$TargetRoot\\Uninstall-XuanShu.cmd"
}
`)
}

function buildUninstallPs1(releaseVersion) {
  return toWindowsPs1(`param(
  [string]$InstallDir = (Join-Path $env:LOCALAPPDATA 'Programs\\XuanShu'),
  [string]$DataHome = $(if ($env:XUANSHU_HOME) { $env:XUANSHU_HOME } else { Join-Path $env:USERPROFILE '.xuanshu' }),
  [switch]$RemoveData,
  [switch]$SkipShortcuts,
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
$TargetRoot = [System.IO.Path]::GetFullPath($InstallDir)
$RealDsh = [System.IO.Path]::GetFullPath((Join-Path $env:USERPROFILE '.dsh'))
$UserProfileRoot = [System.IO.Path]::GetFullPath($env:USERPROFILE)
$TargetDriveRoot = [System.IO.Path]::GetPathRoot($TargetRoot)

function Assert-SafeDeletePath([string]$PathValue, [string]$Label) {
  $Norm = [System.IO.Path]::GetFullPath($PathValue).TrimEnd('\\').ToLowerInvariant()
  $DshNorm = $RealDsh.TrimEnd('\\').ToLowerInvariant()
  $ProfileNorm = $UserProfileRoot.TrimEnd('\\').ToLowerInvariant()
  $RootNorm = [System.IO.Path]::GetPathRoot($PathValue).TrimEnd('\\').ToLowerInvariant()
  if ($Norm -eq $RootNorm -or $Norm -eq $ProfileNorm) {
    throw "安全硬门：拒绝删除受保护目录（$Label=$PathValue）。"
  }
  if ($Norm -eq $DshNorm -or $Norm.StartsWith($DshNorm + '\\')) {
    throw "安全硬门：拒绝触碰 DSH 目录（$Label=$PathValue）。"
  }
}

Assert-SafeDeletePath $TargetRoot 'InstallDir'
if ($RemoveData) {
  Assert-SafeDeletePath $DataHome 'DataHome'
}

if (-not $Quiet) {
  Write-Host "=== 卸载玄枢 v${releaseVersion} ===" -ForegroundColor Cyan
  Write-Host "[提示] ${SIGNING_NOTICE}" -ForegroundColor Yellow
  Write-Host "程序目录：$TargetRoot"
  if ($RemoveData) {
    Write-Host "将同时删除用户数据目录：$DataHome" -ForegroundColor Yellow
  } else {
    Write-Host "默认保留用户数据目录：$DataHome（如需一并删除请传 -RemoveData）"
  }
}

$Running = Get-Process -Name 'XuanShu' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.Path -and [System.IO.Path]::GetFullPath($_.Path).ToLowerInvariant().StartsWith($TargetRoot.TrimEnd('\\').ToLowerInvariant() + '\\') } catch { $false }
}
if ($Running) {
  throw "检测到目标目录下的 XuanShu.exe 正在运行，请先退出后再卸载。"
}

if (-not $SkipShortcuts) {
  $ExeNorm = [System.IO.Path]::GetFullPath((Join-Path $TargetRoot 'XuanShu.exe')).ToLowerInvariant()
  $StartMenuLnk = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\玄枢.lnk'
  $DesktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) '玄枢.lnk'
  $Wsh = New-Object -ComObject WScript.Shell
  foreach ($Lnk in @($StartMenuLnk, $DesktopLnk)) {
    if (Test-Path -LiteralPath $Lnk) {
      try {
        $Target = $Wsh.CreateShortcut($Lnk).TargetPath
        if ($Target -and [System.IO.Path]::GetFullPath($Target).ToLowerInvariant() -eq $ExeNorm) {
          Remove-Item -LiteralPath $Lnk -Force
        }
      } catch { }
    }
  }
}

if (Test-Path -LiteralPath $TargetRoot) {
  Remove-Item -LiteralPath $TargetRoot -Recurse -Force
}

if ($RemoveData -and (Test-Path -LiteralPath $DataHome)) {
  Remove-Item -LiteralPath $DataHome -Recurse -Force
}

if (-not $Quiet) {
  Write-Host "卸载完成。" -ForegroundColor Green
}
`)
}

function buildWrapperCmd(ps1Name) {
  return toWindowsCmd(`@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0${ps1Name}" %*
exit /b %ERRORLEVEL%
`)
}

function copyDirClean(src, dest) {
  mkdirSync(dest, { recursive: true })
  cpSync(src, dest, { recursive: true, dereference: false })
}

function ensureSafeCleanDir(targetDir, repoRoot) {
  const abs = resolve(targetDir)
  assertIsolatedHome(abs)
  const driveRoot = parse(abs).root
  if (abs.toLowerCase() === driveRoot.toLowerCase() || abs.toLowerCase() === resolve(repoRoot).toLowerCase()) {
    throw new Error(`拒绝清理受保护目录：${abs}`)
  }
  if (!existsSync(abs)) return
  const linkCheck = assertNoReparsePoints(abs)
  if (!linkCheck.ok) {
    throw new Error(`拒绝递归清理含符号链接/junction 的目录：${abs}（发现 ${linkCheck.links[0]}）`)
  }
  rmSync(abs, { recursive: true, force: true })
}

function readFlag(args, name) {
  const idx = args.indexOf(name)
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) return args[idx + 1]
  return undefined
}

function readAppVersionFromConstants(repoRoot) {
  const raw = readFileSync(join(repoRoot, 'packages', 'xuanshu-core', 'src', 'constants.mjs'), 'utf8')
  const match = /export const APP_VERSION = ['"]([^'"]+)['"]/.exec(raw)
  return match ? match[1] : null
}

function parseElectronVersionFromZip(zipPath) {
  const match = /electron-v(\d+\.\d+\.\d+)-win32-x64\.zip/i.exec(zipPath)
  return match ? match[1] : 'unknown'
}

export function packageWin({
  repoRoot = REPO_ROOT,
  outDir = DEFAULT_OUT_DIR,
  releaseVersion = DEFAULT_RELEASE_VERSION,
  electronZip,
  nodeBin: explicitNodeBin,
  skipWebBuild = false,
} = {}) {
  const resolvedOut = resolve(outDir)
  assertIsolatedHome(resolvedOut)

  const serverPkg = JSON.parse(readFileSync(join(repoRoot, 'packages', 'xuanshu-server', 'package.json'), 'utf8'))
  const serverDeps = Object.keys(serverPkg.dependencies || {})
  const unexpectedDeps = serverDeps.filter((dep) => dep !== '@xuanshu/core')
  if (unexpectedDeps.length > 0) {
    throw new Error(`xuanshu-server 出现未处理的运行期依赖：${unexpectedDeps.join(', ')}，请更新 package-win.mjs。`)
  }

  const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const appVersion = readAppVersionFromConstants(repoRoot)

  const webDir = join(repoRoot, 'packages', 'xuanshu-web')
  const webDistDir = join(webDir, 'dist')
  if (!skipWebBuild) {
    const viteBin = join(repoRoot, 'node_modules', 'vite', 'bin', 'vite.js')
    if (!existsSync(viteBin)) throw new Error(`未找到 Vite CLI：${viteBin}`)
    const buildRes = spawnSync(process.execPath, [viteBin, 'build'], {
      cwd: webDir,
      stdio: 'inherit',
      windowsHide: true,
    })
    if (buildRes.status !== 0) throw new Error('构建 @xuanshu/web 失败')
  }
  if (!existsSync(join(webDistDir, 'index.html'))) {
    throw new Error(`缺少前端构建产物：${join(webDistDir, 'index.html')}`)
  }

  const { zipPath: electronZipPath, skipped: skippedElectronZips } = resolveElectronZip({ explicitZip: electronZip })
  const electronZipSha256 = sha256File(electronZipPath)
  const electronZipSize = statSync(electronZipPath).size
  const electronVersion = parseElectronVersionFromZip(electronZipPath)

  const { nodeBin, version: nodeVersion } = resolveNode24Bin({ explicitNodeBin })
  const nodeSha256 = sha256File(nodeBin)
  const nodeSize = statSync(nodeBin).size

  const unpackedDir = join(resolvedOut, 'win-unpacked')
  const zipName = `XuanShu-v${releaseVersion}-win32-x64.zip`
  const distZipPath = join(resolvedOut, zipName)

  mkdirSync(resolvedOut, { recursive: true })
  ensureSafeCleanDir(unpackedDir, repoRoot)

  // 1. 解压 Electron 运行时并重命名可执行文件
  extractZip(electronZipPath, unpackedDir)
  const rawElectronExe = join(unpackedDir, 'electron.exe')
  const appExe = join(unpackedDir, 'XuanShu.exe')
  if (!existsSync(rawElectronExe)) {
    throw new Error(`Electron 压缩包缺少 electron.exe：${electronZipPath}`)
  }
  renameSync(rawElectronExe, appExe)

  const defaultAppAsar = join(unpackedDir, 'resources', 'default_app.asar')
  if (existsSync(defaultAppAsar)) rmSync(defaultAppAsar, { force: true })

  // 2. 随包附带 Node 24（供 xuanshu-server 使用 node:sqlite）
  const bundledNodeDir = join(unpackedDir, 'resources', 'runtime', 'node')
  mkdirSync(bundledNodeDir, { recursive: true })
  const bundledNodeExe = join(bundledNodeDir, 'node.exe')
  copyFileSync(nodeBin, bundledNodeExe)

  // 3. 装配干净的 resources/app/（绝不含 test/、.env、.scratch、.xuanshu-dev、node_modules 软链）
  const appDir = join(unpackedDir, 'resources', 'app')
  mkdirSync(appDir, { recursive: true })
  writeFileSync(
    join(appDir, 'package.json'),
    `${JSON.stringify({
      name: 'xuanshu',
      productName: '玄枢',
      version: releaseVersion,
      workspacePackageVersion: rootPkg.version,
      private: true,
      type: 'module',
      license: rootPkg.license || 'AGPL-3.0-only',
      main: 'packages/xuanshu-desktop/src/electron-entry.mjs',
      engines: { node: '>=24.0.0' },
    }, null, 2)}\n`,
    'utf8',
  )

  for (const pkgName of ['xuanshu-core', 'xuanshu-server', 'xuanshu-desktop']) {
    const srcPkgDir = join(repoRoot, 'packages', pkgName)
    const destPkgDir = join(appDir, 'packages', pkgName)
    mkdirSync(destPkgDir, { recursive: true })
    copyFileSync(join(srcPkgDir, 'package.json'), join(destPkgDir, 'package.json'))
    copyDirClean(join(srcPkgDir, 'src'), join(destPkgDir, 'src'))
  }

  // @xuanshu/web 仅携带编译产物 dist/
  copyDirClean(webDistDir, join(appDir, 'packages', 'xuanshu-web', 'dist'))

  // @xuanshu/core 以真实目录拷贝放入 resources/app/node_modules/@xuanshu/core
  const realCoreCopyDir = join(appDir, 'node_modules', '@xuanshu', 'core')
  mkdirSync(realCoreCopyDir, { recursive: true })
  copyFileSync(join(repoRoot, 'packages', 'xuanshu-core', 'package.json'), join(realCoreCopyDir, 'package.json'))
  copyDirClean(join(repoRoot, 'packages', 'xuanshu-core', 'src'), join(realCoreCopyDir, 'src'))

  // 4. 写入安装/卸载脚本（含未签名 SmartScreen 提示）
  const scriptNames = ['Install-XuanShu.cmd', 'install.ps1', 'Uninstall-XuanShu.cmd', 'uninstall.ps1']
  writeFileSync(join(unpackedDir, 'install.ps1'), buildInstallPs1(releaseVersion), 'utf8')
  writeFileSync(join(unpackedDir, 'uninstall.ps1'), buildUninstallPs1(releaseVersion), 'utf8')
  writeFileSync(join(unpackedDir, 'Install-XuanShu.cmd'), buildWrapperCmd('install.ps1'), 'ascii')
  writeFileSync(join(unpackedDir, 'Uninstall-XuanShu.cmd'), buildWrapperCmd('uninstall.ps1'), 'ascii')

  // 5. 打包前强制安全扫描与无重解析点核验
  const scan = scanPackageArtifacts(unpackedDir)
  if (!scan.ok) {
    throw new Error(`产物安全扫描失败（${scan.findings.length} 项）：\n${scan.findings.map((f) => `- [${f.kind}] ${f.path}: ${f.detail}`).join('\n')}`)
  }

  // 6. 写入 PACKAGE-MANIFEST.json（unpacked 与 release 根目录各一份）
  const manifest = {
    schema: 'xuanshu/package-win@1',
    productName: '玄枢',
    releaseVersion,
    workspacePackageVersion: rootPkg.version,
    appVersion,
    platform: 'win32-x64',
    builtAt: new Date().toISOString(),
    unsigned: true,
    signingNotice: SIGNING_NOTICE,
    packagingLayout: 'resources/app (unpacked)',
    asar: false,
    asarNote: '随包 runtime/node/node.exe 子进程启动 cli.mjs 无法直接读取 .asar 内部文件，故采用干净的 resources/app/ 目录结构。',
    electron: {
      version: electronVersion,
      zipName: electronZipPath.split(/[\\/]/).at(-1),
      zipSha256: electronZipSha256,
      zipSize: electronZipSize,
      skippedCorruptCacheEntries: skippedElectronZips.length,
    },
    bundledNode: {
      path: 'resources/runtime/node/node.exe',
      version: nodeVersion,
      sha256: nodeSha256,
      size: nodeSize,
    },
    dependencies: {
      serverRuntimeDeps: serverDeps,
      coreCopyMode: 'real-directory-no-symlink',
    },
    securityScan: scan,
    scripts: scriptNames,
  }
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
  writeFileSync(join(unpackedDir, 'PACKAGE-MANIFEST.json'), manifestText, 'utf8')
  writeFileSync(join(resolvedOut, 'PACKAGE-MANIFEST.json'), manifestText, 'utf8')

  // 7. 生成分发压缩包与 SHA256SUMS.txt
  createZipFromDirectory(unpackedDir, distZipPath)
  const zipSha256 = sha256File(distZipPath)
  const zipSize = statSync(distZipPath).size
  const manifestSha256 = sha256File(join(resolvedOut, 'PACKAGE-MANIFEST.json'))
  const exeSha256 = sha256File(appExe)

  const checksumLines = [
    `${zipSha256}  ${zipName}`,
    `${manifestSha256}  PACKAGE-MANIFEST.json`,
    `${exeSha256}  win-unpacked/XuanShu.exe`,
    `${nodeSha256}  win-unpacked/resources/runtime/node/node.exe`,
  ]
  writeFileSync(join(resolvedOut, 'SHA256SUMS.txt'), `${checksumLines.join('\n')}\n`, 'utf8')

  return {
    ok: true,
    outDir: resolvedOut,
    unpackedDir,
    zipPath: distZipPath,
    zipName,
    zipSize,
    zipSha256,
    manifestPath: join(resolvedOut, 'PACKAGE-MANIFEST.json'),
    checksumsPath: join(resolvedOut, 'SHA256SUMS.txt'),
    manifest,
  }
}

const isDirectRun = Boolean(process.argv[1]) && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()
if (isDirectRun) {
  try {
    const args = process.argv.slice(2)
    const result = packageWin({
      electronZip: readFlag(args, '--electron-zip'),
      nodeBin: readFlag(args, '--node-bin'),
      outDir: readFlag(args, '--out-dir') || DEFAULT_OUT_DIR,
      releaseVersion: readFlag(args, '--version') || DEFAULT_RELEASE_VERSION,
      skipWebBuild: args.includes('--skip-web-build'),
    })
    console.log(JSON.stringify({
      ok: result.ok,
      outDir: result.outDir,
      unpackedDir: result.unpackedDir,
      zipPath: result.zipPath,
      zipSize: result.zipSize,
      zipSha256: result.zipSha256,
      electronVersion: result.manifest.electron.version,
      skippedCorruptCacheEntries: result.manifest.electron.skippedCorruptCacheEntries,
      bundledNodeVersion: result.manifest.bundledNode.version,
      filesScanned: result.manifest.securityScan.filesScanned,
      textFilesScanned: result.manifest.securityScan.textFilesScanned,
      reparsePoints: result.manifest.securityScan.reparsePoints,
      unsigned: result.manifest.unsigned,
      signingNotice: result.manifest.signingNotice,
    }, null, 2))
  } catch (err) {
    console.error(`[package-win] 失败：${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
