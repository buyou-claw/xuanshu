/**
 * `@xuanshu/cli` 子命令共享辅助：参数校验、只读 SQLite 打开与受守卫文件读取。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { CliError, EXIT_CODES } from '../envelope.mjs'
import { guardSafePath } from './guards.mjs'

export function requireStringFlag(flags, name, label) {
  const raw = flags?.[name]
  if (typeof raw !== 'string' || !raw.trim()) {
    const flagLabel = label ?? `--${name}`
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少有效参数 ${flagLabel}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return raw.trim()
}

export function requireIdFlag(flags, name = 'id') {
  return requireStringFlag(flags, name)
}

export function parseOptionalStringFlag(flags, name) {
  if (flags?.[name] === undefined) return undefined
  return requireStringFlag(flags, name)
}

export function parseIntRangeFlag(
  flags,
  name,
  { min = 0, max = Number.MAX_SAFE_INTEGER, defaultValue, message, recoveryHint } = {},
) {
  const raw = flags?.[name]
  if (raw === undefined || raw === null) return defaultValue
  const s = String(raw).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: message ?? `非法参数 --${name}：${String(raw)}（应为 ${min}～${max} 整数）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      ...(recoveryHint ? { recoveryHint } : {}),
    })
  }
  const n = Number(s)
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: message ?? `参数 --${name} 超出范围：${n}（应为 ${min}～${max}）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      ...(recoveryHint ? { recoveryHint } : {}),
    })
  }
  return n
}

export function parseStrictBooleanFlag(flags, name, defaultValue = false) {
  const raw = flags?.[name]
  if (raw === undefined) return defaultValue
  if (typeof raw === 'boolean') return raw
  if (raw === 'true') return true
  if (raw === 'false') return false
  throw new CliError({
    code: 'INVALID_ARGS',
    message: `布尔参数 --${name} 仅接受 true/false 或不带值。`,
    exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
  })
}

export function tableExists(db, name) {
  return Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  )
}

export function openDbReadOnlyIfExists(dbPath, { requiredTables = [] } = {}) {
  if (!existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    for (const table of requiredTables) {
      if (!tableExists(db, table)) {
        db.close()
        return null
      }
    }
    return db
  } catch (error) {
    try { db?.close() } catch { /* ignore */ }
    throw error
  }
}

export function readGuardedTextFile(
  filePath,
  { dataDir, env, maxBytes, flagName = 'file', notFoundMessage, trim = true } = {},
) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少有效参数 --${flagName}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const trimmedPath = filePath.trim()
  const safePath = guardSafePath(trimmedPath, { dataDir, env })
  if (!existsSync(safePath)) {
    throw new CliError({
      code: 'NOT_FOUND',
      message: notFoundMessage ?? `找不到文件：${trimmedPath}`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const st = statSync(safePath)
  if (!st.isFile()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 必须指向普通文件。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (maxBytes !== undefined && st.size > maxBytes) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 文件过大（${st.size} 字节，上限 ${maxBytes} 字节）。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const content = readFileSync(safePath, 'utf8')
  return trim ? content.trim() : content
}

export function readGuardedJsonFile(
  filePath,
  { dataDir, env, maxBytes, flagName = 'file', notFoundMessage, requirePlainObject = false } = {},
) {
  const raw = readGuardedTextFile(filePath, {
    dataDir,
    env,
    maxBytes,
    flagName,
    notFoundMessage,
    trim: true,
  })
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 不是合法 JSON。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (requirePlainObject && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${flagName} 必须是 JSON 对象。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return parsed
}
