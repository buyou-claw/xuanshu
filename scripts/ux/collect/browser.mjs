#!/usr/bin/env node
/**
 * `scripts/ux/collect/browser.mjs` —— **浏览器半边**的证据采集器（spec 003 · 模块 3b）。
 *
 * 它只做三件事，一件都不多做：
 *   1. 起一个**隔离实例**（独立 home + 独立端口），拿到带 cookie 的页面地址；
 *   2. 让 AI 以「第一次用的人」的身份跑**任务剧本**（不是逐屏截图），把点击 / 焦点 / 尺寸 / 滚动
 *      这些只有真浏览器才给得出的事实记下来；
 *   3. 把事实交成与静态半边**同一种形状**的证据，判定仍只发生在 `scripts/ux/judge.mjs`。
 *
 * 三条硬规矩（spec 003 §12–§15）：
 *   - **产物必须新于源码**：客户端产物不重建，实例里跑的就是旧 UI —— 落后就拒绝采集，不静默出数；
 *   - **只连隔离实例**：真实 home 一律只读（这里用的是临时目录 + link 模式 profile）；
 *   - **采不到就说采不到**：起不来 / 没有浏览器 / 剧本没跑完，都是带原因的 `collection-failed`，
 *     绝不当成「通过」。
 *
 * 依赖：系统 Edge（`channel: 'msedge'`）+ 全局 `playwright`。缺席时本模块返回不可用原因，
 * 由调用方写进报告 —— 不假装采集过（本机实测：`npm root -g` 在 Windows 上不可靠，故按目录探）。
 *
 * 仅使用 Node 内置模块（playwright 由宿主环境提供）。ESM。
 */
import { spawn, spawnSync } from 'node:child_process'
import { createServer, request } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { NAV_CRITERIA } from '../nav-vocabulary.mjs'
import { createNav, createNavStore, navFactsFor } from './browser-nav.mjs'
import { SCRIPTS, resolveScripts } from './browser-scripts.mjs'

export const BROWSER_COLLECTOR = 'browser'

/** 浏览器半边的可读失败（调用方按「没跑成」处理，退出码 2）。 */
export class BrowserCollectorError extends Error {
  constructor(message) {
    super(message)
    this.name = 'BrowserCollectorError'
  }
}

const CLIENT_ARTIFACT = 'packages/xuanshu-client/lib/client.js'
const CLIENT_SRC_DIR = 'packages/xuanshu-client/src/client'

/** 目录下最新的 mtime（跳过 node_modules / .tmp）。 */
function newestMtime(directory) {
  let newest = 0
  const stack = [directory]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.tmp') continue
      const absolute = join(current, entry.name)
      if (entry.isDirectory()) stack.push(absolute)
      else if (entry.isFile()) newest = Math.max(newest, statSync(absolute).mtimeMs)
    }
  }
  return newest
}

/**
 * 客户端产物是否落后于源码。落后就不许采集（spec 003 §13）。
 *
 * **为什么留 1 秒容差**：全新检出（CI / 新 clone / `git worktree add`）里 git 在几毫秒内写完
 * 全部文件，`src/**` 里某个文件的 mtime 天然可能比 `lib/client.js` 晚 1–3 毫秒 —— 于是巡检
 * 在**完全干净**的工作区上拒绝采集。CI 实测：`npm ci` 后立刻跑，两条浏览器用例红。
 * 真实场景里「改了 src 忘了重建」至少是秒级差异，1 秒吃得下抖动、吃不掉真落后。
 * 它只是快速前置：权威判据是 `pnpm verify:all` 里的 `build-client --check`（逐字节比较），
 * 那条一个字节不对就红，容差影响不到它。
 */
const MTIME_TOLERANCE_MS = 1_000

/**
 * @param {{repoRoot: string}} input
 * @returns {{fresh: boolean, artifactAt: number, sourceAt: number, reason?: string}}
 */
export function checkClientArtifact({ repoRoot }) {
  const artifact = join(repoRoot, CLIENT_ARTIFACT)
  if (!existsSync(artifact)) {
    return { fresh: false, artifactAt: 0, sourceAt: 0, reason: `${CLIENT_ARTIFACT} 不存在：先跑 node scripts/build-client.mjs` }
  }
  const artifactAt = statSync(artifact).mtimeMs
  const sourceAt = newestMtime(join(repoRoot, CLIENT_SRC_DIR))
  if (sourceAt > artifactAt + MTIME_TOLERANCE_MS) {
    return {
      fresh: false,
      artifactAt,
      sourceAt,
      reason: `客户端产物落后于源码（src 最新 ${new Date(sourceAt).toISOString()} > 产物 ${new Date(artifactAt).toISOString()}）：` +
        '实例里跑的是旧 UI，先跑 node scripts/build-client.mjs 再巡检',
    }
  }
  return { fresh: true, artifactAt, sourceAt }
}

/** 找全局 playwright：本仓没装（也不想给巡检增依赖），所以按已知全局目录探。 */
export function resolvePlaywright() {
  const require = createRequire(import.meta.url)
  const candidates = [
    'playwright',
    join(process.env.APPDATA ?? '', 'npm', 'node_modules', 'playwright'),
    join(process.env.LOCALAPPDATA ?? '', 'pnpm', 'global', '5', 'node_modules', 'playwright'),
  ]
  for (const candidate of candidates) {
    try {
      return require(candidate)
    } catch {
      /* 下一个候选 */
    }
  }
  return null
}

/**
 * Chromium 会拒绝访问的一批端口（`net::ERR_UNSAFE_PORT`）。
 *
 * 为什么需要它：端口是 OS 挑的，而 4045 / 2049 / 6000 / 6665-6669 / 10080 这些「知名服务端口」
 * 被 Chromium 硬编码封禁。实测撞过一次 4045：实例起得来、`page.goto` 直接被浏览器拒掉，
 * 于是整轮采集退化成 176 条 `collection-failed` —— 看起来像巡检坏了，其实是端口运气不好。
 */
const BLOCKED_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601,
  636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6697, 10080,
])

/** OS 挑一个空闲端口（避开 Chromium 的封禁端口；不占 19387 / 19388 这两个既定位）。 */
async function reserveFreePort() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const port = await new Promise((resolvePort, reject) => {
      const server = createServer((_req, res) => res.end(''))
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const { port: picked } = server.address()
        server.close(() => resolvePort(picked))
      })
    })
    if (!BLOCKED_PORTS.has(port)) return port
  }
  throw new BrowserCollectorError('连续 8 次都挑到 Chromium 封禁端口（ERR_UNSAFE_PORT），换个环境重试')
}

function httpGet(target, cookie) {
  return new Promise((resolveGet) => {
    const req = request(target, { headers: cookie === undefined ? {} : { cookie } }, (res) => {
      let body = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { body += chunk })
      res.on('end', () => resolveGet({ status: res.statusCode, headers: res.headers, body }))
    })
    req.setTimeout(5000, () => req.destroy(new Error('timeout')))
    req.on('error', (error) => resolveGet({ error: error?.message ?? String(error) }))
    req.end()
  })
}

/**
 * 隔离实例停止时的**清理决策**（票 #76 / ADR-0017 第 4 条）。
 *
 * 把它做成纯函数是为了「能被判结构语义」：`tests/ux/isolated-instance-keephome.test.mjs` 与
 * `runInstanceTeardown` 走的是同一份决策，不必为了验证「删不删」而真起一个 DSH 实例。
 *
 * 四种动作、两位开关，其中只有 `removeHome` 受 `keepHome` 影响：
 *   - `restoreProfile`（恒 true）：还原被首跑改写的**仓库共享** profile（`cordis.yml` / 入库件
 *     `cordis.patch.yml`）。保留 home 是给「下一轮复用」的，不是给「留脏仓库」的 —— 这项防护两种模式都不许丢。
 *   - `unlinkProfileJunctions`（恒 true）：先摘掉 `<home>/profiles/<name>` 这些指向仓库 `profile/`
 *     的 junction。**保留 home 时同样必须摘**：不摘的坏处有两层——① home 里的 `profiles/xuanshu`
 *     是个跨进程悬空链接，下一轮复用时 `install-profile` 的 `prepareTarget` 会先拆它再重建（能走，
 *     但多一次无谓的拆/建）；② 任何后来清理这个 home 的人（手工、或 `keepHome:false` 的那一轮）
 *     做递归删除时，链接还在就等于把跟穿风险留给对方。摘链接**只删链接本身、绝不进目标**，
 *     与本仓护栏 `scripts/lib/cleanup-junctions.mjs` 同语义。
 *   - `removeHome`（= `!keepHome`）：**唯一**被本选项改变的删除动作。`false` 时递归删 home（今天的行为）；
 *     `true` 时一次递归删除都不发，home 与其中 sessions / storages 全留着，清理交人显式发起。
 *
 * @param {{keepHome?: boolean}} [options] `keepHome` 默认 `false`（= 既有巡检行为）
 * @returns {{keepHome: boolean, restoreProfile: boolean, unlinkProfileJunctions: boolean, removeHome: boolean}}
 */
export function planInstanceTeardown({ keepHome = false } = {}) {
  // 真值判定用 `Boolean` 而不是 `=== true`：唯一「可能伤人」的方向是递归删除，
  // 传了个非 `true` 的假值意图（如字符串）时宁可保留 home，也不要删掉别人的数据。
  const keep = Boolean(keepHome)
  return {
    keepHome: keep,
    restoreProfile: true,
    unlinkProfileJunctions: true,
    removeHome: !keep,
  }
}

/**
 * 执行清理决策（票 #76）。顺序**沿用改动前那一条**：还原共享 profile → 摘 junction → 递归删 home。
 *
 * `ops` 是**测试注入点**（seam），不是给业务调用方用的旋钮：票面标准 4 要求「打开 keepHome 时
 * 那条 `rmSync(home, {recursive:true})` 一次都没被调用」，而这条断言在真目录上写不出来
 * （删了就是删了，只能断言「不存在」，反证不了「没走递归删除这条路径」）。所以每个外部动作
 * 各给一个可替换的槽位，默认实现就是今天的那三行。生产路径传不传 `ops` 结果完全一样。
 *
 * @param {{
 *   home: string,
 *   keepHome?: boolean,
 *   restoreProfile?: () => void,
 *   ops?: {
 *     removeHome?: (home: string) => void,
 *     unlinkJunction?: (link: string) => void,
 *   },
 * }} input
 * @returns {{keepHome: boolean, restoreProfile: boolean, unlinkProfileJunctions: boolean, removeHome: boolean, unlinked: string[]}}
 */
export function runInstanceTeardown({ home, keepHome = false, restoreProfile = () => {}, ops = {} }) {
  const plan = planInstanceTeardown({ keepHome })
  const unlinkJunction = ops.unlinkJunction ?? ((link) => {
    try {
      if (process.platform === 'win32') spawnSync('cmd', ['/c', 'rmdir', link], { encoding: 'utf8' })
      else rmdirSync(link)
    } catch { /* 不是 junction 就算 */ }
  })
  const removeHome = ops.removeHome ?? ((target) => {
    try { rmSync(target, { recursive: true, force: true }) } catch { /* 临时目录留着不致命 */ }
  })

  if (plan.restoreProfile) restoreProfile()
  const unlinked = []
  if (plan.unlinkProfileJunctions) {
    const profilesDir = join(home, 'profiles')
    if (existsSync(profilesDir)) {
      for (const name of readdirSync(profilesDir)) {
        const link = join(profilesDir, name)
        unlinked.push(link)
        unlinkJunction(link)
      }
    }
  }
  // `keepHome: true` 时**一次递归删除都不发**：home 与其中的 sessions / storages 留给下一轮，
  // 任何清理由人显式发起（票面标准 3/4）。上面摘掉的只是链接本身，不跟着走链接里的内容。
  if (plan.removeHome) removeHome(home)
  return { ...plan, unlinked }
}

/**
 * 共享 profile 里会被**首跑改写**的两个文件（`01-recon.md` §2 坑 2）：
 * `cordis.yml`（DSH 每次启动重写的运行期产物，gitignore）与 `cordis.patch.yml`（**入库件**）。
 * 实测：关掉首跑的欢迎说明会让 DSH 往 patch 里追加 `welcomeNoticeVersion` —— 于是「只读巡检」
 * 会留下一个脏工作区。
 */
const SHARED_PROFILE_FILES = ['cordis.patch.yml', 'cordis.yml']

/**
 * 启动前给共享 profile 拍快照，拿回一个「原样写回」的动作（票 #76 把它从 `startIsolatedInstance`
 * 的闭包里提出来，是为了让「保留 home 也仍然执行这项防护」能被单独判到）。
 *
 * 只认 `SHARED_PROFILE_FILES` 那一小组：快照时不存在的，还原时删掉（它是我们起的这一轮生成的）；
 * 快照时存在的，逐字节写回。仓库里别的东西一个字节都不碰。
 *
 * @param {{repoRoot: string, files?: string[]}} input
 * @returns {{paths: string[], restore: () => void}} `restore` 失败不抛（还原失败不该覆盖主结论）
 */
export function captureSharedProfile({ repoRoot, files = SHARED_PROFILE_FILES }) {
  const snapshots = files.map((name) => {
    const path = join(repoRoot, 'profile', name)
    return { path, before: existsSync(path) ? readFileSync(path) : null }
  })
  const restore = () => {
    try {
      for (const { path, before } of snapshots) {
        if (before === null) rmSync(path, { force: true })
        else writeFileSync(path, before)
      }
    } catch { /* 还原失败不该覆盖主结论，但会在报告 notes 里被看到（调用方对比 git status） */ }
  }
  return { paths: snapshots.map((snapshot) => snapshot.path), restore }
}

/**
 * 起一个隔离实例。
 *
 * 为什么用「临时 home + link 模式 profile」：DSH 只从 `$DSH_HOME/profiles/<name>` 启动，而
 * link 模式让这个位置是一个指向仓库 `profile/` 的 junction —— 于是 node_modules 不必重装，
 * 但 sessions / storages / 凭据全在临时 home 里（真实数据一个字节都不碰）。
 *
 * `keepHome`（票 #76，默认 `false`）只改一件事：**停止进程之后删不删 home**。
 *   - `false`（既有巡检 / `collectBrowser`）：删掉临时 home，与改动前完全一致。
 *   - `true`（实操评估要跨轮验「离开 → 再回来 → 从历史找回」，ADR-0017 第 4 条）：进程停止，
 *     home 连同 `sessions/` `storages/` `xuanshu/` 全部留着。**任何清理由人显式发起**，这里一次
 *     递归删除都不发。
 * 两种模式**都**照旧执行「还原共享 profile 的临时改写」与「先摘 junction」，顺序也不变。
 *
 * `home`（同票新增，可选）是跨轮复用的入口：不给就 `mkdtempSync` 新建一个（今天的行为）；
 * 给上一轮 `keepHome: true` 留下的那个目录 = 在同一个现场上再起一次（也可以给一个固定的评估
 * home，如 `.experience-home/`，目录不存在时这里建出来）。装配仍然走 `install-profile --skip-install`，
 * 它对「已存在且指向仓库 profile/ 的链接」是幂等的（先拆链接再重建）。
 *
 * @param {{repoRoot: string, log?: (text: string) => void, keepHome?: boolean, home?: string}} [input]
 * @returns {Promise<{url: string, port: number, home: string, keepHome: boolean, stop: () => Promise<object>}>}
 */
export async function startIsolatedInstance({ repoRoot, log = () => {}, keepHome = false, home: homeInput }) {
  const home = homeInput ?? mkdtempSync(join(tmpdir(), 'xuanshu-ux-'))
  // 传进来的 home 可能还不存在（固定评估目录）；已存在时 recursive mkdir 是无操作，默认路径不受影响。
  mkdirSync(home, { recursive: true })
  const teardownPlan = planInstanceTeardown({ keepHome })
  // link 模式让临时 home 的 profile 指向仓库 `profile/`（不重装依赖），代价是 DSH 启动/首跑会**改写**
  // 那个目录里的两个文件（见 captureSharedProfile 的注释）：启动前快照、stop() 时原样写回 ——
  // 巡检一个字都不许留在仓库里。**保留 home 时这项防护同样执行**（票 #76 标准 3）。
  const { restore: restoreProfile } = captureSharedProfile({ repoRoot })

  const install = spawnSync(process.execPath, [join(repoRoot, 'scripts', 'install-profile.mjs'), '--home', home, '--skip-install'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  if (install.status !== 0) {
    restoreProfile()
    throw new BrowserCollectorError(`隔离 home 装配失败（install-profile exit ${install.status}）：${(install.stderr || install.stdout || '').trim().slice(-400)}`)
  }
  const binJs = join(home, 'profiles', 'xuanshu', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')
  if (!existsSync(binJs)) throw new BrowserCollectorError(`隔离 home 里没有 DSH CLI：${binJs}`)

  const port = await reserveFreePort()
  log(`起隔离实例：home=${home} port=${port}`)
  const child = spawn(process.execPath, [binJs, '--profile', 'xuanshu', '--port', String(port), '--no-open'], {
    cwd: repoRoot,
    env: { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', NO_COLOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => { stdout += chunk })
  child.stderr.on('data', (chunk) => { stderr += chunk })

  const deadline = Date.now() + 90_000
  let url
  while (Date.now() < deadline) {
    await sleep(400)
    url = new RegExp(`http://127\\.0\\.0\\.1:${port}/\\?token=[A-Za-z0-9_-]+`).exec(stdout)?.[0]
    if (url !== undefined || child.exitCode !== null) break
  }
  if (url === undefined) {
    const tail = `${stdout}\n${stderr}`.trim().slice(-600)
    child.kill()
    throw new BrowserCollectorError(`实例没在 90s 内打出 token URL（exit=${child.exitCode}）：${tail}`)
  }

  // 信任握手：`GET /?token=…` 回 303 + set-cookie；少了 cookie 只会停在 401/303。
  const token = /token=([A-Za-z0-9_-]+)/.exec(url)[1]
  const handshake = await httpGet(`http://127.0.0.1:${port}/?token=${token}`)
  const jar = (handshake.headers?.['set-cookie'] ?? []).map((cookie) => cookie.split(';')[0]).join('; ')
  if (jar === '') {
    child.kill()
    throw new BrowserCollectorError(`token 握手没有发出会话 cookie（status ${handshake.status}）：拿不到页面`)
  }

  const stop = async () => {
    try { child.kill() } catch { /* 已经退出 */ }
    await sleep(300)
    return runInstanceTeardown({ home, keepHome: teardownPlan.keepHome, restoreProfile })
  }

  return { url, port, home, keepHome: teardownPlan.keepHome, stop }
}

/** 让页面等一会儿：DSH 的客户端插件是异步装的，等 DOM 稳定比等某个具体选择器稳。 */
const settle = (page, ms = 1200) => page.waitForTimeout(ms)

/** 空的事实包（一个面被量过但某个方向一个元素都没有时用它，形状仍然完整）。 */
function emptySample() {
  return { targets: [], primaryActions: [], bodyTexts: [] }
}

/**
 * 把一次测量并进某个面的事实包。
 *
 * 三种事实的合并口径刻意不同，理由都在「同一屏的不同状态」上：
 *   - `targets`（D-001）取**并集**：这个面出现过的可点目标都要够大，先出现后消失的那个也算数；
 *   - `primaryActions`（D-002）按**快照**追加、不并集：判据问的是「任一时刻」≤1，
 *     同一屏先「创建新谱」后「开始转换」是两次快照、各 1 个，不是并列 2 个；
 *   - `bodyTexts`（C 族）按 `selector + 文本` **去重**：同一句在两帧里重复出现不该让「最小字号」漂。
 *
 * @param {Map<string, object>} samples
 * @param {string} faceId
 * @param {{targets?: object[], primaryActions?: object|object[], bodyTexts?: object[]}} sample
 */
export function mergeSample(samples, faceId, sample) {
  const current = samples.get(faceId) ?? emptySample()
  const merged = {
    targets: [...current.targets, ...(Array.isArray(sample?.targets) ? sample.targets : [])],
    primaryActions: [
      ...current.primaryActions,
      ...(Array.isArray(sample?.primaryActions)
        ? sample.primaryActions
        : sample?.primaryActions === undefined || sample?.primaryActions === null ? [] : [sample.primaryActions]),
    ],
    bodyTexts: [...current.bodyTexts],
  }
  const seen = new Set(merged.bodyTexts.map((text) => `${text.selector}\u0000${text.text}`))
  for (const text of Array.isArray(sample?.bodyTexts) ? sample.bodyTexts : []) {
    const key = `${text.selector}\u0000${text.text}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.bodyTexts.push(text)
  }
  samples.set(faceId, merged)
  return merged
}

/**
 * 跑一条剧本，收集证据。
 *
 * @param {object} input
 * @param {import('playwright').Page} input.page
 * @param {{id: string, faces: string[], criteria: string[], scenarios?: string[], run: Function}} input.script
 * @param {(faceId: string, sample: object) => void} input.record
 * @param {{home: string, port: number, url: string}} input.env 隔离实例的地址与临时 home（剧本 3 要在里面造真文件）
 * @param {ReturnType<typeof createNav>} input.nav 导航族（N）的采样器
 * @param {string} [input.scenario] 失败态变体（见每条剧本的 `scenarios`）
 * @param {object[]} [input.steps] 步骤账本（**由调用方持有**：剧本中途抛错时，已经跑过的步骤也要留得下来）
 * @returns {Promise<{steps: object[], outcome: string}>}
 */
export async function runScript({ page, script, record, env, nav, scenario, steps = [] }) {
  const step = (name, detail = {}) => {
    steps.push({ step: name, ...detail })
  }
  const result = await script.run({
    page,
    settle,
    step,
    record,
    nav,
    env,
    scenario,
    /**
     * 量当前屏**属于玄枢的**事实（D 族点击目标 / 主操作 + C 族字号 / 行高 / 颜色）。
     *
     * 只收**原始值**：矩形、计算样式里的 `fontSize` / `lineHeight` / `color` / `backgroundColor`。
     * 比值（行高比、对比度）与阈值比较**不在这里**——那在 `scripts/ux/assertions/{c,d}.mjs`。
     * 采集器一旦开始判对错，就等于多出第二个判定点（spec 003 §Testing Decisions 第 1 条）。
     *
     * 为什么必须划「属于玄枢」这条线：整页里还有 DSH 自己的侧栏行（36px）、新建会话按钮（38px）……
     * 那些不是玄枢的界面面（spec 003 §Out of Scope：不改 15 屏稿之外的界面）。判据量错对象，
     * 报告就会去建议改别人的界面 —— 那是最容易被无视的一种红。所以只收「最近的祖上有 xs- 类」的元素：
     * 玄枢的面板根是 `<main class="xs-…">`，寄生位（抽屉 / dock / 区块）也都带 `xs-` 前缀的类。
     */
    measure: async (faceId) => {
      const sample = await page.evaluate(() => {
        const visible = (element) => {
          const rect = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
        }
        const ownedByXuanshu = (element) => {
          let node = element
          while (node !== null && node !== document.body) {
            const className = typeof node.className === 'string' ? node.className : ''
            if (/(^|\s)xs-/.test(className)) return true
            node = node.parentElement
          }
          return false
        }
        const labelOf = (element, limit = 32) =>
          (element.getAttribute('aria-label') ?? element.textContent ?? element.getAttribute('placeholder') ?? '')
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, limit)
        const describe = (element) => {
          // 稳定又短的定位串：`tag.xs-类:nth-of-type(n)`，最多三层（够认出是哪一句，不刷屏）。
          const parts = []
          let node = element
          for (let depth = 0; depth < 3 && node !== null && node !== document.body; depth += 1) {
            const className = typeof node.className === 'string' ? node.className : ''
            const token = /(^|\s)(xs-[^\s]+)/.exec(className)?.[2] ?? ''
            const tag = node.tagName.toLowerCase()
            let index = ''
            if (node.parentElement !== null) {
              const sameTag = [...node.parentElement.children].filter((child) => child.tagName === node.tagName)
              if (sameTag.length > 1) index = `:nth-of-type(${sameTag.indexOf(node) + 1})`
            }
            parts.unshift(`${tag}${token === '' ? '' : `.${token}`}${index}`)
            node = node.parentElement
          }
          return parts.join(' > ')
        }

        // ① 可点目标（D-001，票 07 的口径，不改语义）
        const targets = [...document.querySelectorAll('button,[role="button"],a[href],input:not([type="hidden"]),select,textarea')]
          .filter((element) => visible(element) && !element.hasAttribute('disabled') && ownedByXuanshu(element))
          .map((element) => {
            const rect = element.getBoundingClientRect()
            return {
              tag: element.tagName.toLowerCase(),
              label: labelOf(element),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            }
          })

        // ② 主操作（D-002）：这一次测量 = 一帧快照，数量与文本一起记（判定按快照算，不按并集算）
        const primaryButtons = [...document.querySelectorAll('.xs-btn--primary')]
          .filter((element) => visible(element) && ownedByXuanshu(element))
          .map((element) => ({ tag: element.tagName.toLowerCase(), label: labelOf(element) }))
        const primaryActions = { count: primaryButtons.length, buttons: primaryButtons }

        // ③ 正文级文字（C-001..003）：直接持有文本节点的元素才算「一句文字」，避免祖先重复计入
        const parseColor = (css) => {
          const match = /^rgba?\(([^)]+)\)$/.exec((css ?? '').trim())
          if (match === null) return null
          const parts = match[1].split(',').map((part) => Number.parseFloat(part.trim()))
          if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null
          return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 }
        }
        /** 有效背景：从自身向上叠半透明层，直到遇到不透明层；一层都没有就按画布白底（HTML 默认）。 */
        const effectiveBackground = (element) => {
          const layers = []
          let node = element
          while (node !== null) {
            const parsed = parseColor(getComputedStyle(node).backgroundColor)
            if (parsed !== null && parsed.a > 0) {
              layers.push(parsed)
              if (parsed.a >= 0.999) break
            }
            node = node.parentElement
          }
          let base = { r: 255, g: 255, b: 255 }
          if (layers.length > 0 && layers[layers.length - 1].a >= 0.999) base = layers.pop()
          let merged = base
          for (let index = layers.length - 1; index >= 0; index -= 1) {
            const layer = layers[index]
            merged = {
              r: layer.r * layer.a + merged.r * (1 - layer.a),
              g: layer.g * layer.a + merged.g * (1 - layer.a),
              b: layer.b * layer.a + merged.b * (1 - layer.a),
            }
          }
          return `rgb(${Math.round(merged.r)}, ${Math.round(merged.g)}, ${Math.round(merged.b)})`
        }

        const CONTROL_SELECTOR = 'button,input,select,textarea,option,[role="button"],[role="tab"],[role="menuitem"]'
        // 「正文级」与「元信息」要分开：C-001 只该管正文（16px 下限），
        // 而 tag / badge / 状态行 / 路径 / 计数这些元信息天生该小（12–13px）。
        // 原来一律按正文判，等于要求整屏同号 —— 那会把层级压平，正好是 L-001 要防的事。
        // 识别口径：标签名叫得出来就按标签，否则看自己或最近三层祖先的类名（组件已语义化命名）。
        const META_TAGS = new Set(['small', 'code', 'kbd', 's', 'time'])
        const BODY_TAGS = new Set(['p', 'li', 'dd', 'dt', 'td', 'th', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
        const META_WORDS = /(?:__|-)(?:note|hint|tag|badge|meta|caption|status|path|shortid|raw|sub|step|lead|count|time|role|blockers|ghost|gate-reason|boundary|localnote)(?![a-z])/u
        const roleOf = (element, tag) => {
          if (META_TAGS.has(tag)) return 'meta'
          // 类名先于标签判：组件已经把语义写进类名（`__localnote` / `__summary` / `__path`…），
          // 而 `p` 既可能是正文也可能是元信息 —— 先按标签判会把元信息一律算成正文（踩过：
          // `p.xs-overview__localnote` 13px 被判「正文不够 16px」）。
          let node = element
          for (let depth = 0; node !== null && depth < 3; depth += 1, node = node.parentElement) {
            const cls = typeof node.className === 'string' ? node.className : ''
            if (cls !== '' && META_WORDS.test(cls)) return 'meta'
          }
          return BODY_TAGS.has(tag) ? 'body' : 'body'
        }

        const bodyTexts = []
        for (const element of document.querySelectorAll('body *')) {
          if (bodyTexts.length >= 400) break
          if (element.closest('[aria-hidden="true"]') !== null) continue // 跳过 aria-hidden（含祖先）
          if (element.closest(CONTROL_SELECTOR) !== null) continue // 控件标签不是「正文」
          if (element.closest('script,style,noscript,template,svg,canvas,img,video') !== null) continue
          const ownText = [...element.childNodes]
            .filter((node) => node.nodeType === 3)
            .map((node) => node.textContent ?? '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
          if (ownText === '') continue
          if (!/[A-Za-z0-9\u3400-\u9fff]/.test(ownText)) continue // 纯标点 / 分隔符不算一句正文
          if (!visible(element)) continue
          if (!ownedByXuanshu(element)) continue
          const style = getComputedStyle(element)
          const fontSize = Number.parseFloat(style.fontSize)
          if (!(fontSize > 0)) continue
          const lineHeight = style.lineHeight === 'normal' ? 'normal' : Number.parseFloat(style.lineHeight)
          bodyTexts.push({
            selector: describe(element),
            tag: element.tagName.toLowerCase(),
            role: roleOf(element, element.tagName.toLowerCase()),
            text: ownText.slice(0, 48),
            fontSize: Math.round(fontSize * 100) / 100,
            lineHeight: typeof lineHeight === 'number' ? Math.round(lineHeight * 100) / 100 : lineHeight,
            fontWeight: Number.parseInt(style.fontWeight, 10) || 400,
            color: style.color,
            backgroundColor: effectiveBackground(element),
          })
        }

        return { targets, primaryActions, bodyTexts }
      })

      if (Array.isArray(faceId)) for (const id of faceId) record(id, sample)
      else record(faceId, sample)
      return sample
    },
  })
  return { steps, outcome: result?.outcome ?? 'unknown' }
}

/**
 * 跑浏览器半边（可被测试直接调用：不读 argv）。
 *
 * `scriptIds` 里的每一项可以是 `'ask-consult'`，也可以是带失败态变体的 `'register-cang:missing-file'`
 * （见 `browser-scripts.mjs` 的 `scenarios`）—— 失败态要能**单独跑**，否则「三条失败态各真实触发过」
 * 就只能在一条长剧本里撞运气。
 *
 * @param {{repoRoot: string, criteria: object, faces: object[], scriptIds?: string[], log?: Function}} input
 * @returns {Promise<{evidence: object[], notes: string[], available: boolean, reason?: string, steps?: object[]}>}
 */
export async function collectBrowser({ repoRoot, criteria, faces, scriptIds, log = () => {} }) {
  const notes = []
  const fresh = checkClientArtifact({ repoRoot })
  if (!fresh.fresh) throw new BrowserCollectorError(fresh.reason)

  const playwright = resolvePlaywright()
  if (playwright === null) {
    return { evidence: [], notes: ['浏览器半边不可用：找不到全局 playwright（本仓不装它）——这一轮没有浏览器证据'], available: false, reason: 'no-playwright' }
  }

  const browserCriteria = criteria.criteria.filter((criterion) => criterion.tombstone !== true && criterion.check === BROWSER_COLLECTOR)
  if (browserCriteria.length === 0) {
    return { evidence: [], notes: ['判据集里没有 browser 判据：浏览器半边没有可采的事实'], available: true }
  }

  const ids = scriptIds ?? Object.keys(SCRIPTS)
  let chosen
  try {
    chosen = resolveScripts(ids)
  } catch (error) {
    throw new BrowserCollectorError(error?.message ?? String(error))
  }

  let browser
  let instance
  const samples = new Map() // faceId → {targets, primaryActions, bodyTexts}（`mergeSample()` 合并同一面的多次测量）
  const navStore = createNavStore()
  /** 跑到一半炸掉时，已经跑过的剧本步骤也要带出去（失败态的证据就在这里）。 */
  const partialSteps = []
  try {
    browser = await playwright.chromium.launch({ channel: 'msedge', headless: true })
    instance = await startIsolatedInstance({ repoRoot, log })
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await context.newPage()
    const consoleErrors = []
    page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200)) })
    page.on('pageerror', (error) => consoleErrors.push(`pageerror ${error.message.slice(0, 200)}`))
    await page.goto(instance.url, { waitUntil: 'domcontentloaded' })
    await settle(page, 3500)

    const nav = createNav({ page, store: navStore, settle })
    const env = { home: instance.home, port: instance.port, url: instance.url }
    const steps = partialSteps
    for (const { script, scenario } of chosen) {
      // 步骤账本先挂上去再跑：剧本抛错时，`catch` 里带出去的就是「断在哪一步」。
      const record = { script: script.id, scenario, outcome: 'running', steps: [] }
      steps.push(record)
      const run = await runScript({
        page,
        script,
        scenario,
        env,
        nav,
        steps: record.steps,
        record: (faceId, sample) => mergeSample(samples, faceId, sample),
      })
      record.outcome = run.outcome
      log(`剧本 ${script.id}${scenario === 'clean' || scenario === 'normal' ? '' : `（${scenario}）`}：${run.outcome}（${run.steps.length} 步）`)
    }
    if (consoleErrors.length > 0) notes.push(`页面控制台报错 ${consoleErrors.length} 条：${consoleErrors.slice(0, 3).join(' / ')}`)

    const evidence = []
    for (const criterion of browserCriteria) {
      for (const face of faces) {
        // N 族的事实只来自 `nav` 采样（入口表 / 关闭落点 / Tab 走查）；D 族来自 `measure()` 量的矩形。
        // 没有这一面的观察 = 不产证据 = 判定为「未采到」（空 facts 会被谓词判成没问题，那是最危险的假绿）。
        // N-001 的 facts 里还带一份 `snapshot`（判的是第几次采样、那一次有几扇门）：它是**快照**口径的
        // 证据，不是跨采样并集 —— evidence 原样带出去，报告与复现才能对上「同一时刻」这四个字。
        const facts = NAV_CRITERIA.includes(criterion.id)
          ? navFactsFor(criterion.id, face.id, navStore)
          : (samples.has(face.id) ? samples.get(face.id) : null)
        if (facts === null) continue
        evidence.push({
          criterionId: criterion.id,
          face: face.id,
          collector: BROWSER_COLLECTOR,
          status: 'observed',
          facts,
          evidence: [],
        })
      }
    }
    // 导航族采样的覆盖面写进 notes：命令原语今天渲染不出来，报告要能说「未观测」而不是装作看过。
    if (navStore.samples > 0) {
      notes.push(`导航族采样 ${navStore.samples} 次（走过的面板：${[...navStore.panels].sort().join(' / ')}）`)
    }
    // 「入口点得通但什么都没开」是**要人管**的接线问题，不能只躺在步骤记录里：
    // N 族在那一面因此是「未采到」（不是通过），报告要给出原因，否则读者只会看到一条空着的面。
    for (const entry of steps) {
      for (const row of entry.steps) {
        if (row.step === 'mounts-drawer' && row.opened === false && row.note === undefined) {
          notes.push(
            '挂载账本抽屉的入口点了没开（门厅的挂载区与 `shell.overlay` 的浮层各持一个 controller，'
              + '浮层不跟随门厅的状态）：N 族在 slot:shell.overlay#xuanshu-mounts-drawer 上记「未采到」，不是通过',
          )
        }
      }
    }
    return { evidence, notes, available: true, steps }
  } catch (error) {
    // 整轮采不到：如实说，不编空 facts（空 facts 会被判成「没问题」）。
    // **但已经跑过的步骤要带出去**：没有步骤的失败原因只剩一句 Playwright 调用栈，等于让人空手去看
    // 「哪一步断的」；而失败态本来就是这套剧本要覆盖的东西，步骤记录是它最有用的那部分证据。
    const reason = error instanceof BrowserCollectorError ? error.message : `浏览器半边失败：${error?.message ?? error}`
    const evidence = []
    for (const criterion of browserCriteria) {
      for (const face of faces) {
        evidence.push({ criterionId: criterion.id, face: face.id, collector: BROWSER_COLLECTOR, status: 'collection-failed', reason, facts: null, evidence: [] })
      }
    }
    return { evidence, notes: [...notes, reason], available: false, reason, steps: partialSteps }
  } finally {
    try { await browser?.close() } catch { /* 已经关了 */ }
    try { await instance?.stop() } catch { /* 清理失败不覆盖主结论 */ }
  }
}
