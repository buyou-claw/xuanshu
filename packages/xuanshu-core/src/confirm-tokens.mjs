/**
 * v1.1 T03 · Agent 两段式确认凭证（Schema v4 `agent_confirm_tokens`）与统一敏感路径硬门。
 *
 * 安全不变式（ADR-0003 / ADR-0006 / ADR-0019）：
 *   - 凭证短随机不可猜，绑定 action + targetId + canonical payload SHA-256 + 过期时间；
 *   - 原子单次消费：在 `BEGIN IMMEDIATE` 事务内用条件 `UPDATE` 校验并标记 `consumed_at`；
 *   - 任何路径参数硬拒真实 `~/.dsh`、已登记藏库及其父/子/软链重叠路径、凭据目录与 `horosa-mcp.token`。
 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { containsPath, createCangStore, isBlockedMountId } from './cang.mjs'
import {
  DATA_DIR_NAME,
  LEGACY_XUANSHU_HOME_ENV,
  XUANSHU_HOME_ENV,
  pointsAtRealDshHome,
} from './home.mjs'
import { credentialsDir } from './providers.mjs'

export const DEFAULT_CONFIRM_TTL_MS = 10 * 60_000

export class ConfirmTokenError extends Error {
  /**
   * @param {{ code: 'CONFIRM_REQUIRED' | 'CONFIRM_INVALID' | 'CONFIRM_EXPIRED' | 'CONFIRM_REPLAYED' | 'CONFIRM_MISMATCH', message: string, details?: unknown }} options
   */
  constructor({ code, message, details = null }) {
    super(message)
    this.name = 'ConfirmTokenError'
    this.code = code
    this.details = details
  }
}

export class AgentPolicyError extends Error {
  /**
   * @param {string} message
   * @param {{ details?: unknown }} [options]
   */
  constructor(message, { details = null } = {}) {
    super(message)
    this.name = 'AgentPolicyError'
    this.code = 'POLICY_BLOCKED'
    this.details = details
  }
}

function normalizeForCanonicalJson(value) {
  if (value === null || value === undefined) return null
  if (typeof value === 'bigint') return value.toString()
  if (value instanceof Date) return value.toISOString()
  if (value instanceof RegExp) {
    return { $type: 'RegExp', source: value.source, flags: value.flags }
  }
  if (value instanceof Set) {
    const items = [...value].map((entry) => normalizeForCanonicalJson(entry))
    items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    return { $type: 'Set', values: items }
  }
  if (value instanceof Map) {
    const entries = [...value.entries()].map(([k, v]) => [
      normalizeForCanonicalJson(k),
      normalizeForCanonicalJson(v),
    ])
    entries.sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])))
    return { $type: 'Map', entries }
  }
  if (Array.isArray(value)) return value.map((item) => normalizeForCanonicalJson(item))
  if (typeof value === 'object') {
    if (typeof value.toJSON === 'function') {
      return normalizeForCanonicalJson(value.toJSON())
    }
    const sorted = {}
    for (const key of Object.keys(value).sort()) {
      const entry = value[key]
      if (entry === undefined) continue
      sorted[key] = normalizeForCanonicalJson(entry)
    }
    return sorted
  }
  return value
}

export function computePayloadHash(payload) {
  const canonical = JSON.stringify(normalizeForCanonicalJson(payload ?? null))
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

function toIsoTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value ?? Date.now())
  if (Number.isNaN(date.getTime())) {
    throw new Error('确认凭证时间戳无效')
  }
  return date.toISOString()
}

/**
 * 签发一次性确认凭证（写入 `agent_confirm_tokens`，不执行业务写操作）。
 */
export function issueConfirmToken(
  db,
  { action, targetId, payload = null, preview = null, ttlMs = DEFAULT_CONFIRM_TTL_MS, now = new Date() } = {},
) {
  const cleanAction = String(action ?? '').trim()
  const cleanTargetId = String(targetId ?? '').trim()
  if (!cleanAction || !cleanTargetId) {
    throw new Error('签发确认凭证必须提供非空的 action 与 targetId')
  }
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new Error('确认凭证有效期 ttlMs 必须为正数')
  }

  const createdAt = toIsoTimestamp(now)
  const expiresAt = new Date(Date.parse(createdAt) + ttlMs).toISOString()
  const payloadHash = computePayloadHash(payload)
  const token = `tok_${randomBytes(12).toString('base64url')}`
  const previewJson = JSON.stringify(preview ?? null)

  db.prepare(`
    INSERT INTO agent_confirm_tokens
      (token, action, target_id, payload_hash, preview_json, expires_at, consumed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(token, cleanAction, cleanTargetId, payloadHash, previewJson, expiresAt, createdAt)

  return {
    required: true,
    token,
    action: cleanAction,
    targetId: cleanTargetId,
    payloadHash,
    expiresAt,
    preview: preview ?? null,
  }
}

function assertConfirmRowValid(row, { cleanAction, cleanTargetId, payloadHash, nowIso }) {
  if (!row) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_INVALID',
      message: '确认凭证无效或不存在，请重新发起操作获取新凭证。',
    })
  }
  if (row.consumed_at !== null) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_REPLAYED',
      message: '确认凭证已被使用，请重新发起操作获取新凭证。',
    })
  }
  if (String(row.expires_at) <= nowIso) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_EXPIRED',
      message: '确认凭证已过期，请重新发起操作获取新凭证。',
    })
  }
  if (row.action !== cleanAction || row.target_id !== cleanTargetId || row.payload_hash !== payloadHash) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_MISMATCH',
      message: '确认凭证与当前操作或参数不一致，已拒绝执行，请重新预览并确认。',
      details: {
        expectedAction: row.action,
        expectedTargetId: row.target_id,
      },
    })
  }
}

/**
 * 只读预检确认凭证（不标记 `consumed_at`），用于执行前置外部步骤前避免无效凭证唤醒底座、或底座离线时误烧凭证。
 */
export function peekConfirmToken(
  db,
  { token, action, targetId, payload = null, now = new Date() } = {},
) {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!cleanToken) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_REQUIRED',
      message: '此操作属于两段式确认档，请先获取预览并传入 --confirm <token>。',
    })
  }

  const cleanAction = String(action ?? '').trim()
  const cleanTargetId = String(targetId ?? '').trim()
  const nowIso = toIsoTimestamp(now)
  const payloadHash = computePayloadHash(payload)
  const row = db.prepare('SELECT * FROM agent_confirm_tokens WHERE token = ?').get(cleanToken)
  assertConfirmRowValid(row, { cleanAction, cleanTargetId, payloadHash, nowIso })
  return {
    ok: true,
    token: cleanToken,
    action: cleanAction,
    targetId: cleanTargetId,
    payloadHash,
  }
}

/**
 * 原子校验并一次性消费确认凭证（在独立 `BEGIN IMMEDIATE` 事务内执行）。
 */
export function consumeConfirmToken(
  db,
  { token, action, targetId, payload = null, now = new Date() } = {},
) {
  const cleanToken = typeof token === 'string' ? token.trim() : ''
  if (!cleanToken) {
    throw new ConfirmTokenError({
      code: 'CONFIRM_REQUIRED',
      message: '此操作属于两段式确认档，请先获取预览并传入 --confirm <token>。',
    })
  }

  const cleanAction = String(action ?? '').trim()
  const cleanTargetId = String(targetId ?? '').trim()
  const nowIso = toIsoTimestamp(now)
  const payloadHash = computePayloadHash(payload)

  db.exec('BEGIN IMMEDIATE;')
  try {
    const result = db.prepare(`
      UPDATE agent_confirm_tokens
      SET consumed_at = ?
      WHERE token = ?
        AND action = ?
        AND target_id = ?
        AND payload_hash = ?
        AND consumed_at IS NULL
        AND expires_at > ?
    `).run(nowIso, cleanToken, cleanAction, cleanTargetId, payloadHash, nowIso)

    if (result.changes === 1) {
      db.exec('COMMIT;')
      return {
        ok: true,
        token: cleanToken,
        action: cleanAction,
        targetId: cleanTargetId,
        payloadHash,
        consumedAt: nowIso,
      }
    }

    const row = db.prepare('SELECT * FROM agent_confirm_tokens WHERE token = ?').get(cleanToken)
    db.exec('ROLLBACK;')
    assertConfirmRowValid(row, { cleanAction, cleanTargetId, payloadHash, nowIso })
    throw new ConfirmTokenError({
      code: 'CONFIRM_INVALID',
      message: '确认凭证无法通过校验，已拒绝执行。',
    })
  } catch (error) {
    if (error instanceof ConfirmTokenError) throw error
    try { db.exec('ROLLBACK;') } catch { /* already rolled back */ }
    throw error
  }
}

function canonicalizeWithAncestor(targetPath) {
  const abs = resolve(targetPath)
  const missingSegments = []
  let cursor = abs
  while (!existsSync(cursor)) {
    const parent = dirname(cursor)
    if (parent === cursor) break
    missingSegments.unshift(cursor.slice(parent.length).replace(/^[\\/]+/, ''))
    cursor = parent
  }
  let base = cursor
  try {
    if (existsSync(cursor)) base = realpathSync(cursor)
  } catch {
    base = cursor
  }
  return missingSegments.length > 0 ? join(base, ...missingSegments) : base
}

function normalizeCandidatePath(rawInput, homedirPath) {
  if (typeof rawInput !== 'string') {
    throw new AgentPolicyError('路径参数无效，已拒绝访问。')
  }
  const trimmed = rawInput.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new AgentPolicyError('路径参数为空或包含非法字符，已拒绝访问。')
  }
  let candidate = trimmed
  if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate)
    } catch {
      throw new AgentPolicyError('无法解析 file:// 路径，已拒绝访问。')
    }
  } else if (/^~(?:[\\/]|$)/.test(candidate)) {
    candidate = join(homedirPath, candidate.slice(1).replace(/^[\\/]/, ''))
  }
  return resolve(candidate)
}

function deriveEffectiveDataDir({ dataDir, env, homedirPath, realHome }) {
  if (typeof dataDir === 'string' && dataDir.trim()) return resolve(dataDir.trim())
  const envHome = env?.[XUANSHU_HOME_ENV]?.trim() || env?.[LEGACY_XUANSHU_HOME_ENV]?.trim()
  if (envHome && !pointsAtRealDshHome(envHome, { homedirPath, realHome })) {
    return join(resolve(envHome), DATA_DIR_NAME)
  }
  return null
}

function overlapsEitherWay(a, b) {
  return containsPath(a, b) || containsPath(b, a)
}

/**
 * 统一守卫任意供 Agent 使用的路径参数；命中敏感边界即抛 `AgentPolicyError`（code=`POLICY_BLOCKED`）。
 */
export function assertAgentSafePath(
  candidatePath,
  { dataDir, cangStore, env = process.env, homedirPath = homedir(), realHome } = {},
) {
  const resolved = normalizeCandidatePath(candidatePath, homedirPath)
  const canonical = canonicalizeWithAncestor(resolved)

  if (
    pointsAtRealDshHome(resolved, { homedirPath, realHome }) ||
    pointsAtRealDshHome(canonical, { homedirPath, realHome })
  ) {
    throw new AgentPolicyError('拒绝访问真实 ~/.dsh 目录或其子路径。')
  }

  if (
    basename(resolved).toLowerCase() === 'horosa-mcp.token' ||
    basename(canonical).toLowerCase() === 'horosa-mcp.token'
  ) {
    throw new AgentPolicyError('拒绝访问底座凭据文件 horosa-mcp.token。')
  }

  const effectiveDataDir = deriveEffectiveDataDir({ dataDir, env, homedirPath, realHome })
  if (effectiveDataDir) {
    const credDir = resolve(credentialsDir(effectiveDataDir))
    const credDirCanon = canonicalizeWithAncestor(credDir)
    if (
      overlapsEitherWay(credDir, resolved) ||
      overlapsEitherWay(credDirCanon, canonical)
    ) {
      throw new AgentPolicyError('拒绝访问玄枢凭据隔离目录或其父/子路径。')
    }

    const cangDir = resolve(effectiveDataDir, 'cang')
    const cangDirCanon = canonicalizeWithAncestor(cangDir)
    if (
      overlapsEitherWay(cangDir, resolved) ||
      overlapsEitherWay(cangDirCanon, canonical)
    ) {
      throw new AgentPolicyError('藏库永远不上 AI（ADR-0003），拒绝访问藏库登记目录。')
    }
  }

  const store = cangStore ?? (effectiveDataDir ? createCangStore(effectiveDataDir) : null)
  if (store?.isBlockedForAi?.(resolved) || store?.isBlockedForAi?.(canonical)) {
    throw new AgentPolicyError('藏库永远不上 AI（ADR-0003），路径与已登记藏库重叠，已拒绝访问。')
  }

  return resolved
}

/**
 * 统一守卫挂载标识；命中 `cang-*` / `credential` / `.dsh` 即抛 `AgentPolicyError`（code=`POLICY_BLOCKED`）。
 */
export function assertAgentSafeMountId(mountId) {
  const clean = String(mountId ?? '').trim()
  if (!clean) {
    throw new AgentPolicyError('挂载标识为空，已拒绝。')
  }
  if (isBlockedMountId(clean)) {
    throw new AgentPolicyError(`拒绝使用受保护或藏库挂载标识：${clean}（ADR-0003）。`)
  }
  return clean
}
