/**
 * CLI 共享守卫与两段式确认凭证桥接（复用 `@xuanshu/core` 单一真源）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  AgentPolicyError,
  ConfirmTokenError,
  assertAgentSafeMountId,
  assertAgentSafePath,
  consumeConfirmToken,
  issueConfirmToken,
  openXuanshuDb,
  peekConfirmToken,
  resolveDataDir,
  resolveXuanshuHome,
} from '@xuanshu/core'
import { CliError, EXIT_CODES } from '../envelope.mjs'

export function resolveContextPaths(ctx) {
  const resolved = ctx.home ?? resolveXuanshuHome({
    explicitHome: ctx.globals.home,
    env: ctx.env,
  })
  const dataDir = resolveDataDir({ home: resolved.home, env: ctx.env })
  const dbPath = join(dataDir, 'xuanshu.db')
  return { home: resolved, dataDir, dbPath }
}

export function rethrowAsCliError(error) {
  if (error instanceof CliError) throw error
  if (error instanceof AgentPolicyError) {
    throw new CliError({
      code: 'POLICY_BLOCKED',
      message: error.message,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      details: error.details,
    })
  }
  if (error instanceof ConfirmTokenError) {
    throw new CliError({
      code: error.code,
      message: error.message,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      details: error.details,
      recoveryHint: '请先不带 --confirm 重新执行以获取最新预览与确认凭证。',
    })
  }
  throw error
}

export function guardSafePath(candidatePath, { dataDir, env }) {
  try {
    return assertAgentSafePath(candidatePath, { dataDir, env })
  } catch (error) {
    rethrowAsCliError(error)
  }
}

export function guardCommandMountFlag(flags, { dataDir, env }) {
  if (flags?.mount === undefined) return
  if (typeof flags.mount !== 'string' || !flags.mount.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --mount 缺少有效取值。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const value = flags.mount.trim()
  try {
    assertAgentSafeMountId(value)
    if (/[\\/:]|^(?:~|\.|file:\/\/)/i.test(value)) {
      assertAgentSafePath(value, { dataDir, env })
    }
  } catch (error) {
    rethrowAsCliError(error)
  }
}

export function readConfirmFlag(flags) {
  if (flags?.confirm === undefined) return null
  if (typeof flags.confirm !== 'string' || !flags.confirm.trim()) {
    throw new CliError({
      code: 'CONFIRM_REQUIRED',
      message: '参数 --confirm 必须携带有效的确认凭证。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags.confirm.trim()
}

export function issueConfirmation({ db, dbPath, action, targetId, payload, preview }) {
  if (db) {
    return issueConfirmToken(db, { action, targetId, payload, preview })
  }
  const handle = openXuanshuDb({ dbPath })
  try {
    return issueConfirmToken(handle.db, { action, targetId, payload, preview })
  } finally {
    handle.close()
  }
}

export function peekConfirmation({ dbPath, token, action, targetId, payload }) {
  if (!existsSync(dbPath)) {
    throw new CliError({
      code: 'CONFIRM_INVALID',
      message: '确认凭证无效或不存在，请先不带 --confirm 重新执行以获取预览凭证。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    return peekConfirmToken(db, { token, action, targetId, payload })
  } catch (error) {
    rethrowAsCliError(error)
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

export function consumeConfirmation({ db, dbPath, token, action, targetId, payload }) {
  if (db) {
    try {
      return consumeConfirmToken(db, { token, action, targetId, payload })
    } catch (error) {
      rethrowAsCliError(error)
    }
  }
  if (!existsSync(dbPath)) {
    throw new CliError({
      code: 'CONFIRM_INVALID',
      message: '确认凭证无效或不存在，请先不带 --confirm 重新执行以获取预览凭证。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const handle = openXuanshuDb({ dbPath })
  try {
    return consumeConfirmToken(handle.db, { token, action, targetId, payload })
  } catch (error) {
    rethrowAsCliError(error)
  } finally {
    handle.close()
  }
}
