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
import {
  DEFAULT_HOROSA_IDLE_TTL_MS,
  DEFAULT_HOST,
  HOROSA_PORT,
  ensureManagedHorosa,
  getHorosaLeaseStatus,
  resolveDataDir,
  resolveXuanshuHome,
  stopManagedHorosa,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'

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
