/**
 * `xuanshu horosa status|start|stop` 命令与 `withHorosaLease` 公共租约包装。
 *
 * 纪律（ADR-0008 / ADR-0019）：
 *   - `horosa status` 纯只读，绝不创建文件或拉起底座；
 *   - `horosa start` 复用优先（绝不抢杀外部/桌面端实例），空闲超时自动退出；不支持 `--ephemeral`；
 *   - `horosa stop` 仅停由 CLI 托管的实例，绝不触碰外部或桌面端服务；
 *   - `withHorosaLease(ctx, fn)` 供 T04/T06/T07 等算力命令复用（支持 `--ephemeral` 用完即退）；
 *   - 绝不回显 `horosa-mcp.token`。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_HOROSA_IDLE_TTL_MS,
  DEFAULT_HOST,
  HOROSA_PORT,
  HOROSA_TOOL_CALL_TIMEOUT_MS,
  buildToolEvidenceCard,
  callHorosaMcpTool,
  checkHorosaToolPolicy,
  checkSensitiveToolArgs,
  createCangStore,
  ensureManagedHorosa,
  evaluateHorosaToolCall,
  extractHorosaClarificationGate,
  getHorosaLeaseStatus,
  listHorosaTools,
  resolveDataDir,
  resolveXuanshuHome,
  searchHorosaCatalog,
  stopManagedHorosa,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import { guardCommandMountFlag, guardSafePath } from './guards.mjs'

const MAX_IDLE_TTL_MS = 24 * 60 * 60 * 1000
const MIN_IDLE_TTL_MS = 50

export function parseHorosaPort(raw, { allowUndefined = false } = {}) {
  if (raw === undefined || raw === null) {
    return allowUndefined ? undefined : HOROSA_PORT
  }
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法端口号：${String(raw)}（应为 1～65535 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      recoveryHint: '请通过 --port 指定 1～65535 之间的回环端口。',
    })
  }
  const port = Number(s)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `端口号超出范围：${port}（应为 1～65535）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      recoveryHint: '请通过 --port 指定 1～65535 之间的回环端口。',
    })
  }
  return port
}

export function parseHorosaIdleTtlMs(raw) {
  if (raw === undefined || raw === null) return DEFAULT_HOROSA_IDLE_TTL_MS
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法空闲 TTL：${String(raw)}（应为 ${MIN_IDLE_TTL_MS}～${MAX_IDLE_TTL_MS} 毫秒整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      recoveryHint: `请通过 --idle-ttl-ms 指定 ${MIN_IDLE_TTL_MS}～${MAX_IDLE_TTL_MS} 之间的整数毫秒值。`,
    })
  }
  const ttl = Number(s)
  if (!Number.isInteger(ttl) || ttl < MIN_IDLE_TTL_MS || ttl > MAX_IDLE_TTL_MS) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `空闲 TTL 超出范围：${ttl}ms（应为 ${MIN_IDLE_TTL_MS}～${MAX_IDLE_TTL_MS}）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      recoveryHint: `请通过 --idle-ttl-ms 指定 ${MIN_IDLE_TTL_MS}～${MAX_IDLE_TTL_MS} 之间的整数毫秒值。`,
    })
  }
  return ttl
}

function resolveCtxDataDir(ctx) {
  const env = ctx.env ?? process.env
  const resolved = ctx.home ?? resolveXuanshuHome({
    explicitHome: ctx.globals?.home,
    env,
  })
  return resolveDataDir({ home: resolved.home, env })
}

/**
 * 为算力命令提供「复用优先、按需唤醒、空闲自动回收 / --ephemeral 用完即退」的底座租约包装。
 * @template T
 * @param {{
 *   home?: { home: string },
 *   globals?: { home?: string, ephemeral?: boolean, port?: string | number },
 *   flags?: Record<string, unknown>,
 *   env?: NodeJS.ProcessEnv,
 *   host?: string,
 *   port?: number,
 *   idleTtlMs?: number,
 *   ephemeral?: boolean,
 *   startupTimeoutMs?: number,
 *   launcher?: string[],
 * }} ctx
 * @param {(lease: Awaited<ReturnType<typeof ensureManagedHorosa>>) => Promise<T> | T} fn
 * @returns {Promise<T>}
 */
export async function withHorosaLease(ctx, fn) {
  const env = ctx.env ?? process.env
  const dataDir = resolveCtxDataDir(ctx)
  const port = ctx.port !== undefined
    ? parseHorosaPort(ctx.port)
    : parseHorosaPort(ctx.flags?.port ?? ctx.globals?.port)
  const idleTtlMs = ctx.idleTtlMs !== undefined
    ? parseHorosaIdleTtlMs(ctx.idleTtlMs)
    : parseHorosaIdleTtlMs(ctx.flags?.['idle-ttl-ms'])
  const ephemeral = ctx.ephemeral !== undefined ? Boolean(ctx.ephemeral) : Boolean(ctx.globals?.ephemeral)

  const lease = await ensureManagedHorosa({
    dataDir,
    host: ctx.host ?? DEFAULT_HOST,
    port,
    idleTtlMs,
    ephemeral,
    startupTimeoutMs: ctx.startupTimeoutMs,
    launcher: ctx.launcher,
    env,
  })
  if (!lease.ok) {
    throw new CliError({
      code: lease.errorCode,
      message: lease.detail,
      exitCode: lease.exitCode ?? EXIT_CODES.RUNTIME_ERROR,
      recoveryHint: lease.recoveryHint,
      details: {
        verdict: lease.verdict,
        url: lease.url,
        port: lease.port,
      },
    })
  }
  try {
    return await fn(lease)
  } finally {
    await lease.release()
  }
}

export function createHorosaStatusCommand() {
  return {
    name: 'horosa.status',
    path: ['horosa', 'status'],
    summary: '只读探测 horosa-skill 回环状态与 CLI 租约信息（绝不创建文件或拉起底座）。',
    tier: 1,
    requiresHorosa: false,
    flags: [
      { name: 'port', type: 'string', description: `回环端口（默认 ${HOROSA_PORT}）。` },
    ],
    async run(ctx) {
      const dataDir = resolveCtxDataDir(ctx)
      const port = parseHorosaPort(ctx.flags?.port ?? ctx.globals?.port)
      const status = await getHorosaLeaseStatus({ dataDir, host: DEFAULT_HOST, port })

      const facts = [
        `回环端点 ${status.url}：${status.endpoint.verdict}。`,
        status.managed
          ? `CLI 托管实例运行中（keeper=${status.lease?.pid}，horosa=${status.lease?.horosaPid ?? '?'}，剩余空闲约 ${status.idleRemainingMs ?? '?'}ms）。`
          : status.stale
            ? '检测到过期或损坏的 CLI 租约记录（状态查询保持只读未清理）。'
            : '无运行中的 CLI 托管实例。',
      ]

      return createOkEnvelope({
        command: 'horosa.status',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: status,
        facts,
        evidence: [
          { source: 'horosa-probe', value: { url: status.url, verdict: status.endpoint.verdict } },
          { source: 'horosa-lease', value: { managed: status.managed, alive: status.alive, stale: status.stale } },
        ],
      })
    },
  }
}

export function createHorosaStartCommand() {
  return {
    name: 'horosa.start',
    path: ['horosa', 'start'],
    summary: '复用既有 horosa-ready 实例或按需拉起 CLI 托管实例（默认空闲 10 分钟后自动退出）。',
    tier: 1,
    requiresHorosa: true,
    flags: [
      { name: 'port', type: 'string', description: `回环端口（默认 ${HOROSA_PORT}）。` },
      { name: 'idle-ttl-ms', type: 'string', description: `空闲自动退出阈值（毫秒，默认 ${DEFAULT_HOROSA_IDLE_TTL_MS}）。` },
    ],
    async run(ctx) {
      if (ctx.globals?.ephemeral) {
        throw new CliError({
          code: 'INVALID_ARGS',
          message: '`horosa start` 仅用于启动或复用常驻（带空闲 TTL）底座实例，不支持 `--ephemeral`。',
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          recoveryHint: '请去掉 --ephemeral 启动（可用 --idle-ttl-ms 控制回收时间），或在单次算力命令上使用 --ephemeral。',
        })
      }

      const dataDir = resolveCtxDataDir(ctx)
      const port = parseHorosaPort(ctx.flags?.port ?? ctx.globals?.port)
      const idleTtlMs = parseHorosaIdleTtlMs(ctx.flags?.['idle-ttl-ms'])

      const lease = await ensureManagedHorosa({
        dataDir,
        host: DEFAULT_HOST,
        port,
        idleTtlMs,
        ephemeral: false,
        env: ctx.env ?? process.env,
      })

      if (!lease.ok) {
        throw new CliError({
          code: lease.errorCode,
          message: lease.detail,
          exitCode: lease.exitCode ?? EXIT_CODES.RUNTIME_ERROR,
          recoveryHint: lease.recoveryHint,
          details: {
            verdict: lease.verdict,
            url: lease.url,
            port: lease.port,
          },
        })
      }

      const data = {
        url: lease.url,
        port: lease.port,
        verdict: lease.verdict,
        started: lease.started,
        reused: lease.reused,
        managed: lease.managed,
        pid: lease.pid,
        horosaPid: lease.horosaPid,
        version: lease.version,
        startedAt: lease.startedAt,
        lastUsedAt: lease.lastUsedAt,
        idleTtlMs: lease.idleTtlMs,
        logFile: lease.logFile,
        keeperLogFile: lease.keeperLogFile,
      }

      return createOkEnvelope({
        command: 'horosa.start',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data,
        facts: [lease.detail],
        evidence: [
          {
            source: 'horosa-lease',
            value: {
              url: lease.url,
              verdict: lease.verdict,
              started: lease.started,
              reused: lease.reused,
              managed: lease.managed,
            },
          },
        ],
      })
    },
  }
}

export function createHorosaStopCommand() {
  return {
    name: 'horosa.stop',
    path: ['horosa', 'stop'],
    summary: '仅停止由 CLI 托管的 horosa-skill 实例（绝不触碰外部或桌面端启动的服务）。',
    tier: 1,
    requiresHorosa: false,
    flags: [
      { name: 'port', type: 'string', description: '可选：仅当 CLI 租约端口匹配时才停止。' },
    ],
    async run(ctx) {
      const dataDir = resolveCtxDataDir(ctx)
      const port = parseHorosaPort(ctx.flags?.port ?? ctx.globals?.port, { allowUndefined: true })
      const res = await stopManagedHorosa({ dataDir, host: DEFAULT_HOST, port })

      return createOkEnvelope({
        command: 'horosa.stop',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: {
          stopped: res.stopped,
          reason: res.reason,
          port: res.port,
          ...(res.leasePort !== undefined ? { leasePort: res.leasePort } : {}),
          url: res.url,
          verdict: res.verdict,
          previousPid: res.previousPid,
          previousHorosaPid: res.previousHorosaPid,
          leaseCleared: res.leaseCleared,
        },
        facts: [res.detail],
        evidence: [
          { source: 'horosa-stop', value: { stopped: res.stopped, reason: res.reason, verdict: res.verdict } },
        ],
      })
    },
  }
}

export function readLoopbackTokenForScrub(dataDir) {
  const tokenPath = join(dataDir, 'credentials', 'horosa-mcp.token')
  if (!existsSync(tokenPath)) return null
  try {
    const token = readFileSync(tokenPath, 'utf8').trim()
    return token || null
  } catch {
    return null
  }
}

export function scrubTokenDeep(value, token) {
  if (!token) return value
  if (typeof value === 'string') return value.split(token).join('[REDACTED]')
  if (Array.isArray(value)) return value.map((item) => scrubTokenDeep(item, token))
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      out[k] = scrubTokenDeep(v, token)
    }
    return out
  }
  return value
}

function parseHorosaSearchLimit(raw, fallback = 6) {
  if (raw === undefined || raw === null) return fallback
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法参数 --limit：${String(raw)}（应为 1～10 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const n = Number(s)
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --limit 超出范围：${n}（应为 1～10）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return n
}

function parseHorosaTimeoutMs(raw) {
  if (raw === undefined || raw === null) return HOROSA_TOOL_CALL_TIMEOUT_MS
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `非法超时参数 --timeout-ms：${String(raw)}（应为 500～120000 毫秒整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const ms = Number(s)
  if (!Number.isInteger(ms) || ms < 500 || ms > 120_000) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `超时参数 --timeout-ms 超出范围：${ms}（应为 500～120000）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return ms
}

function parseHorosaCallArgs(flags, { dataDir, env }) {
  const hasInline = flags?.args !== undefined
  const hasFile = flags?.['args-file'] !== undefined
  if (hasInline && hasFile) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --args 与 --args-file 不能同时传入。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  let rawJson = '{}'
  if (hasInline) {
    if (typeof flags.args !== 'string' || !flags.args.trim()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --args 必须是合法的 JSON 对象字符串。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    rawJson = flags.args.trim()
  } else if (hasFile) {
    if (typeof flags['args-file'] !== 'string' || !flags['args-file'].trim()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --args-file 缺少有效路径。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    const safePath = guardSafePath(flags['args-file'].trim(), { dataDir, env })
    if (!existsSync(safePath)) {
      throw new CliError({
        code: 'NOT_FOUND',
        message: `找不到参数文件：${flags['args-file'].trim()}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    if (!statSync(safePath).isFile()) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '参数 --args-file 必须指向普通文件。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    rawJson = readFileSync(safePath, 'utf8').trim()
  }

  let parsed
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '工具参数不是合法 JSON 对象。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '工具参数必须是 JSON 对象（如 {"date":"2026-12-26"}）。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return parsed
}

export function createHorosaSearchCommand() {
  return {
    name: 'horosa.search',
    path: ['horosa', 'search'],
    summary: '动态检索玄学底座只读技法目录（过滤破坏性门面与记忆写工具，绝不泄漏 token）。',
    tier: 1,
    requiresHorosa: true,
    flags: [
      { name: 'query', type: 'string', description: '检索关键词（如 黄历 / 奇门 / 六爻 / 合盘；可省略以按分类浏览）。' },
      { name: 'category', type: 'string', description: '可选领域键（如 cn / astro / predict / chart / shenshu / knowledge / facade）。' },
      { name: 'limit', type: 'string', description: '返回上限（1～10，默认 6）。' },
      { name: 'port', type: 'string', description: `回环端口（默认 ${HOROSA_PORT}）。` },
    ],
    async run(ctx) {
      const env = ctx.env ?? process.env
      const dataDir = resolveCtxDataDir(ctx)
      guardCommandMountFlag(ctx.flags, { dataDir, env })
      const query = typeof ctx.flags?.query === 'string' ? ctx.flags.query.trim() : ''
      const category = typeof ctx.flags?.category === 'string' && ctx.flags.category.trim()
        ? ctx.flags.category.trim()
        : undefined
      const limit = parseHorosaSearchLimit(ctx.flags?.limit, 6)

      const catalog = await withHorosaLease(ctx, async (lease) => (
        listHorosaTools({ port: lease.port, dataDir, timeoutMs: 8_000 })
      ))
      if (!catalog.connected) {
        throw new CliError({
          code: 'HOROSA_OFFLINE',
          message: catalog.detail || '玄学底座尚未启动或回环端口不可达。',
          exitCode: EXIT_CODES.RUNTIME_ERROR,
          recoveryHint: '请运行 xuanshu horosa status / xuanshu horosa start 检查底座状态后重试。',
        })
      }

      const token = readLoopbackTokenForScrub(dataDir)
      const tools = scrubTokenDeep(searchHorosaCatalog(catalog.tools, query, { category, limit }), token)
      const facts = [
        `从底座动态发现 ${catalog.totalCount} 项技法（只读放行 ${catalog.readOnlyCount} 项，策略拦截 ${catalog.blockedCount} 项）。`,
        tools.length > 0
          ? `按条件命中 ${tools.length} 项只读技法${query ? `（query="${query}"）` : ''}${category ? `（category="${category}"）` : ''}。`
          : '当前筛选条件下未命中只读技法，可放宽关键词或去掉 --category。',
      ]

      return createOkEnvelope({
        command: 'horosa.search',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: {
          version: catalog.version || null,
          totalCount: catalog.totalCount,
          readOnlyCount: catalog.readOnlyCount,
          blockedCount: catalog.blockedCount,
          categories: catalog.categories,
          query,
          category: category || null,
          count: tools.length,
          tools,
        },
        facts,
        evidence: [
          {
            source: 'horosa-tools-catalog',
            value: {
              version: catalog.version || null,
              totalCount: catalog.totalCount,
              readOnlyCount: catalog.readOnlyCount,
              blockedCount: catalog.blockedCount,
              matchedCount: tools.length,
            },
          },
        ],
      })
    },
  }
}

export function createHorosaCallCommand() {
  return {
    name: 'horosa.call',
    path: ['horosa', 'call'],
    summary: '在只读白名单与敏感路径硬门下调用单个玄学底座工具，返回结构化 facts 与依据卡。',
    tier: 1,
    requiresHorosa: true,
    flags: [
      { name: 'tool', type: 'string', description: '待调用的底座工具名（如 horosa_cn_huangli）。' },
      { name: 'args', type: 'string', description: '工具 JSON 对象参数（与 --args-file 互斥）。' },
      { name: 'args-file', type: 'string', description: '工具 JSON 参数文件路径（硬拒藏库/凭据/~/.dsh）。' },
      { name: 'timeout-ms', type: 'string', description: `调用超时毫秒数（500～120000，默认 ${HOROSA_TOOL_CALL_TIMEOUT_MS}）。` },
      { name: 'port', type: 'string', description: `回环端口（默认 ${HOROSA_PORT}）。` },
    ],
    async run(ctx) {
      const env = ctx.env ?? process.env
      const dataDir = resolveCtxDataDir(ctx)
      guardCommandMountFlag(ctx.flags, { dataDir, env })

      if (typeof ctx.flags?.tool !== 'string' || !ctx.flags.tool.trim()) {
        throw new CliError({
          code: 'INVALID_ARGS',
          message: '缺少有效参数 --tool。',
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
        })
      }
      const toolName = ctx.flags.tool.trim()
      const timeoutMs = parseHorosaTimeoutMs(ctx.flags?.['timeout-ms'])
      const cangStore = createCangStore(dataDir)
      const toolArgs = parseHorosaCallArgs(ctx.flags, { dataDir, env })

      // 唤醒底座前先做静态只读白名单与敏感参数拦截
      const staticPolicy = checkHorosaToolPolicy({ name: toolName })
      if (!staticPolicy.readOnly) {
        const card = buildToolEvidenceCard({
          name: toolName,
          args: toolArgs,
          blockedReason: staticPolicy.reason,
        })
        throw new CliError({
          code: 'POLICY_BLOCKED',
          message: staticPolicy.reason,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          recoveryHint: '仅放行只读本地计算/检索工具；请改用 horosa search 查找安全技法。',
          details: { evidence: card },
        })
      }
      const sensitiveErr = checkSensitiveToolArgs(toolArgs, { cangStore, dataDir })
      if (sensitiveErr) {
        const card = buildToolEvidenceCard({
          name: toolName,
          args: toolArgs,
          blockedReason: sensitiveErr,
        })
        throw new CliError({
          code: 'POLICY_BLOCKED',
          message: sensitiveErr,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          recoveryHint: '请移除藏库、凭据或 ~/.dsh 相关路径后重试。',
          details: { evidence: card },
        })
      }

      const token = readLoopbackTokenForScrub(dataDir)
      const outcome = await withHorosaLease(ctx, async (lease) => {
        const catalog = await listHorosaTools({
          port: lease.port,
          dataDir,
          timeoutMs: Math.min(timeoutMs, 8_000),
        })
        if (!catalog.connected) {
          throw new CliError({
            code: 'HOROSA_OFFLINE',
            message: catalog.detail || '玄学底座尚未启动或回环端口不可达。',
            exitCode: EXIT_CODES.RUNTIME_ERROR,
            recoveryHint: '请运行 xuanshu horosa status / xuanshu horosa start 检查底座状态后重试。',
          })
        }

        const evalResult = evaluateHorosaToolCall({
          name: toolName,
          args: toolArgs,
          catalog: catalog.tools,
          cangStore,
          dataDir,
        })
        if (!evalResult.allowed) {
          const card = buildToolEvidenceCard({
            name: toolName,
            version: catalog.version,
            args: toolArgs,
            blockedReason: evalResult.reason,
          })
          throw new CliError({
            code: 'POLICY_BLOCKED',
            message: evalResult.reason,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            recoveryHint: '请改用 horosa search 发现且通过只读白名单的底座工具。',
            details: { evidence: card },
          })
        }

        const startedAt = Date.now()
        const callRes = await callHorosaMcpTool({
          name: toolName,
          args: toolArgs,
          port: lease.port,
          dataDir,
          timeoutMs,
        })
        return { catalog, callRes, durationMs: Date.now() - startedAt }
      })

      const effectiveToken = token || readLoopbackTokenForScrub(dataDir)
      const { catalog, callRes, durationMs } = outcome
      if (!callRes.ok) {
        const isTimeout = callRes.error === 'TIMEOUT'
        const errorCode = isTimeout ? 'TOOL_TIMEOUT' : (callRes.error === 'UNAVAILABLE' ? 'HOROSA_OFFLINE' : 'HOROSA_CALL_FAILED')
        const recoveryHint = isTimeout
          ? `调用在 ${timeoutMs}ms 内未完成，可调大 --timeout-ms 或检查底座日志后重试。`
          : '请检查工具参数与底座运行状态（xuanshu horosa status）后重试，本次未编造结果。'
        const errMsg = scrubTokenDeep(callRes.detail || '底座工具调用失败。', effectiveToken)
        const card = scrubTokenDeep(buildToolEvidenceCard({
          name: toolName,
          version: catalog.version,
          status: 'error',
          durationMs,
          args: toolArgs,
          errorCode,
          errorMessage: errMsg,
          recoveryHint,
        }), effectiveToken)
        throw new CliError({
          code: errorCode,
          message: errMsg,
          exitCode: EXIT_CODES.RUNTIME_ERROR,
          recoveryHint,
          details: { evidence: card },
        })
      }

      const scrubbedEnvelope = scrubTokenDeep(callRes.envelope, effectiveToken)
      const resolvedVersion = callRes.serverVersion || catalog.version || null
      const gate = extractHorosaClarificationGate(scrubbedEnvelope)
      if (gate) {
        const gateCard = scrubTokenDeep(buildToolEvidenceCard({
          name: toolName,
          version: resolvedVersion,
          durationMs,
          args: toolArgs,
          envelope: scrubbedEnvelope,
        }), effectiveToken)
        throw new CliError({
          code: 'HOROSA_CLARIFICATION_REQUIRED',
          message: gate.message,
          exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          recoveryHint: gate.recoveryHint,
          clarification: {
            required: true,
            source: 'horosa-gate',
            message: gate.message,
            recovery: scrubbedEnvelope?.error?.details?.agent_recovery ?? null,
          },
          details: { evidence: gateCard },
        })
      }

      if (scrubbedEnvelope.ok === false) {
        const errMsg = scrubTokenDeep(scrubbedEnvelope.error?.message || '底座返回了错误结果。', effectiveToken)
        const recoveryHint = '请核对输入参数与历法口径后重试，本次未编造结果。'
        const card = scrubTokenDeep(buildToolEvidenceCard({
          name: toolName,
          version: resolvedVersion,
          status: 'error',
          durationMs,
          args: toolArgs,
          envelope: scrubbedEnvelope,
          errorCode: scrubbedEnvelope.error?.code || 'MCP_ERROR',
          errorMessage: errMsg,
          recoveryHint,
        }), effectiveToken)
        throw new CliError({
          code: scrubbedEnvelope.error?.code || 'MCP_ERROR',
          message: errMsg,
          exitCode: EXIT_CODES.RUNTIME_ERROR,
          recoveryHint,
          details: { evidence: card },
        })
      }

      const evidenceCard = scrubTokenDeep(buildToolEvidenceCard({
        name: toolName,
        version: resolvedVersion,
        status: 'done',
        durationMs,
        args: toolArgs,
        envelope: scrubbedEnvelope,
      }), effectiveToken)

      const facts = [
        `已调用 ${toolName}（horosa-skill${resolvedVersion ? ` v${resolvedVersion}` : ''}，耗时 ${durationMs}ms）。`,
        ...(evidenceCard.keyPoints?.length ? evidenceCard.keyPoints : [evidenceCard.resultSummary]),
      ]

      return createOkEnvelope({
        command: 'horosa.call',
        mode: 'deterministic',
        responseStyle: 'four-part',
        data: {
          tool: toolName,
          version: resolvedVersion,
          durationMs,
          result: scrubbedEnvelope,
          evidenceCard,
        },
        facts,
        evidence: [evidenceCard],
      })
    },
  }
}
