#!/usr/bin/env node
/**
 * 玄枢 v2 一键安装与自检入口（零 DSH 依赖，锁定 horosa-skill v0.57.0）。
 *
 * 用法：
 *   node scripts/setup-v2.mjs --dry-run       # 只打印计划与校验参数，不改动磁盘
 *   node scripts/setup-v2.mjs --verify-only   # 校验已缓存制品 SHA256、本地 runtime 与隔离 ~/.xuanshu
 *   node scripts/setup-v2.mjs                 # 准备隔离 home、校验制品并执行底座自检
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveDataDir, resolveXuanshuHome } from '../packages/xuanshu-core/src/home.mjs'
import { checkHorosaEndpoint, discoverLocalHorosaInstall } from '../packages/xuanshu-core/src/horosa.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PIN_PATH = resolve(HERE, 'setup', 'horosa-v2-pin.json')
const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const verifyOnly = args.includes('--verify-only')
const homeIdx = args.indexOf('--home')
const explicitHome =
  homeIdx !== -1 && args[homeIdx + 1] && !args[homeIdx + 1].startsWith('--')
    ? args[homeIdx + 1]
    : undefined

function defaultCacheDir() {
  if (process.env.XUANSHU_CACHE_DIR?.trim()) return process.env.XUANSHU_CACHE_DIR.trim()
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'xuanshu', 'cache')
  }
  return join(homedir(), '.cache', 'xuanshu')
}

function sha256File(filePath) {
  return new Promise((resolveHash, rejectHash) => {
    const hash = createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolveHash(hash.digest('hex')))
    stream.on('error', rejectHash)
  })
}

async function verifyArtifact(filePath, expected) {
  if (!existsSync(filePath)) return { ok: false, reason: `缺少文件：${filePath}` }
  if (lstatSync(filePath).isSymbolicLink()) return { ok: false, reason: `拒绝符号链接制品：${filePath}` }
  const size = statSync(filePath).size
  if (size !== expected.size) return { ok: false, reason: `大小不匹配：实际 ${size}，期望 ${expected.size}` }
  const digest = await sha256File(filePath)
  if (digest !== expected.sha256) return { ok: false, reason: `SHA256 不匹配：实际 ${digest}，期望 ${expected.sha256}` }
  return { ok: true, size, sha256: digest }
}

const pin = JSON.parse(readFileSync(PIN_PATH, 'utf8'))
const platformKey = `${process.platform}-${process.arch}`
const runtimeSpec = pin.runtime?.platforms?.[platformKey] ?? null
const cacheDir = defaultCacheDir()
const { home } = resolveXuanshuHome({ explicitHome })
const dataDir = resolveDataDir({ home })

const report = {
  schema: 'xuanshu/setup-v2@1',
  mode: dryRun ? 'dry-run' : verifyOnly ? 'verify-only' : 'setup',
  pinVersion: pin.version,
  platform: platformKey,
  home,
  dataDir,
  cacheDir,
  checks: [],
}

if (dryRun) {
  report.plan = [
    `确认独立 home（拒绝 ~/.dsh）：${home}`,
    `校验 wheel 制品：${pin.wheel.name} (${pin.wheel.size} B, sha256=${pin.wheel.sha256})`,
    runtimeSpec
      ? `校验 runtime 制品：${runtimeSpec.name} (${runtimeSpec.size} B, sha256=${runtimeSpec.sha256})`
      : `当前平台 ${platformKey} 未包含预置 runtime 哈希`,
    '检测本机 C:\\horosa 同版运行时与 MCP 回环状态',
  ]
  console.log(JSON.stringify(report, null, 2))
  process.exit(0)
}

if (!verifyOnly) {
  mkdirSync(dataDir, { recursive: true })
}

const wheelPath = join(cacheDir, pin.wheel.name)
const wheelCheck = await verifyArtifact(wheelPath, pin.wheel)
report.checks.push({ name: 'wheel_sha256', ...wheelCheck })

if (runtimeSpec) {
  const rtPath = join(cacheDir, runtimeSpec.name)
  const rtCheck = await verifyArtifact(rtPath, runtimeSpec)
  report.checks.push({ name: 'runtime_sha256', ...rtCheck })
}

const local = discoverLocalHorosaInstall({ cacheDir })
report.checks.push({
  name: 'local_horosa_install',
  ok: local.ok && local.version === pin.version,
  version: local.version,
  runtimeRoot: local.runtimeRoot,
  detail: local.detail,
})

const endpoint = await checkHorosaEndpoint({ dataDir })
report.checks.push({
  name: 'horosa_endpoint',
  ok: endpoint.verdict === 'horosa-ready' || endpoint.verdict === 'free',
  verdict: endpoint.verdict,
  url: endpoint.url,
  detail: endpoint.detail,
})

report.ok = report.checks.every((c) => c.ok)
console.log(JSON.stringify(report, null, 2))
process.exit(report.ok ? 0 : 1)
