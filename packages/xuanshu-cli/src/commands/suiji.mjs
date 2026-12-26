/**
 * `xuanshu suiji` 子命令集：add（Tier 1 直写）、list/search（纯只读、严格主视角隔离）、
 * delete（Tier 2 两段式确认凭证软删）。
 *
 * 纪律（ADR-0013 / ADR-0019）：
 *   - 与 `shiji`、`pu`、`digao` 完全隔离，绝不启动 `horosa-skill`；
 *   - 默认归属主视角 `self`，显式 `--profile <id>` 仅当次生效，完成后自动回到 `self`。
 */
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  SuijiError,
  addSuijiEntry,
  assertValidProfileId,
  deleteSuijiEntry,
  getSuijiEntry,
  listSuijiEntries,
  openXuanshuDb,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import {
  consumeConfirmation,
  guardCommandMountFlag,
  issueConfirmation,
  readConfirmFlag,
  resolveContextPaths,
  rethrowAsCliError,
} from './guards.mjs'

function rethrowSuijiError(error) {
  if (error instanceof SuijiError) {
    throw new CliError({
      code: error.code,
      message: error.message,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  rethrowAsCliError(error)
}

function requireNonBlankFlag(flags, name) {
  if (typeof flags?.[name] !== 'string' || !flags[name].trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `缺少有效参数 --${name}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags[name].trim()
}

function parseProfileFlag(flags) {
  if (flags?.profile === undefined) return 'self'
  if (typeof flags.profile !== 'string' || !flags.profile.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --profile 缺少有效取值。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  try {
    return assertValidProfileId(flags.profile)
  } catch (error) {
    rethrowSuijiError(error)
  }
}

function parseTagsFlag(raw) {
  if (raw === undefined) return []
  if (typeof raw !== 'string') {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --tags 需为逗号分隔的字符串（如 --tags 睡眠,工作）。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  if (!raw.trim()) return []
  return raw.split(',').map((t) => t.trim()).filter(Boolean)
}

function parseOptionalStringFlag(flags, name) {
  if (flags?.[name] === undefined) return undefined
  if (typeof flags[name] !== 'string' || !flags[name].trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --${name} 缺少有效取值。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags[name].trim()
}

function parseOptionalLimit(flags) {
  if (flags?.limit === undefined) return undefined
  const num = Number(flags.limit)
  if (!Number.isInteger(num) || num < 1) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --limit 必须是大于 0 的整数。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return num
}

function openSuijiReadOnly(dbPath) {
  if (!existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const hasTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'suiji_entries'").get(),
    )
    if (!hasTable) {
      db.close()
      return null
    }
    return db
  } catch (error) {
    try { db?.close() } catch { /* ignore */ }
    throw error
  }
}

function readSuijiListReadOnly(dbPath, options) {
  const db = openSuijiReadOnly(dbPath)
  if (!db) return { initialized: false, items: [] }
  try {
    return { initialized: true, items: listSuijiEntries(db, options) }
  } catch (error) {
    rethrowSuijiError(error)
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
}

function readSuijiByIdReadOnly(dbPath, id) {
  const db = openSuijiReadOnly(dbPath)
  if (!db) return null
  try {
    return getSuijiEntry(db, id)
  } catch (error) {
    rethrowSuijiError(error)
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
}

function selfPerspective(targetId = 'self') {
  return { id: 'self', autoReset: true, targetId }
}

export function createSuijiCommands() {
  return [
    {
      name: 'suiji.add',
      path: ['suiji', 'add'],
      summary: '免确认直写追加一条随记（默认归属 self，不启动 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'content', type: 'string', description: '随记正文（必填，非空）。' },
        { name: 'date', type: 'string', description: '记录日期 YYYY-MM-DD（默认本机今日）。' },
        { name: 'tags', type: 'string', description: '逗号分隔的签列表。' },
        { name: 'profile', type: 'string', description: '归属档案标识（默认 self；本次结束后自动回到 self）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const content = requireNonBlankFlag(ctx.flags, 'content')
        const entryDate = parseOptionalStringFlag(ctx.flags, 'date')
        const tags = parseTagsFlag(ctx.flags.tags)
        const profileId = parseProfileFlag(ctx.flags)

        const handle = openXuanshuDb({ dbPath })
        try {
          const entry = addSuijiEntry(handle.db, {
            content,
            entryDate,
            tags,
            profileId,
            source: 'agent',
          })
          return createOkEnvelope({
            command: 'suiji.add',
            mode: 'deterministic',
            perspective: selfPerspective(entry.profileId),
            responseStyle: 'receipt',
            data: { entry },
            facts: [
              `已追加随记（id=${entry.id}，归属=${entry.profileId}，日期=${entry.entryDate}）。`,
              entry.profileId !== 'self' ? '本次定向记录已完成，主视角已自动回到 self。' : '与事记、谱、底稿相互独立，未启动 horosa-skill。',
            ],
            evidence: [{ source: 'suiji-ledger', value: { id: entry.id, profileId: entry.profileId, entryDate: entry.entryDate } }],
          })
        } catch (error) {
          rethrowSuijiError(error)
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'suiji.list',
      path: ['suiji', 'list'],
      summary: '只读列出随记（默认仅 self，不建库、不启动 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'from', type: 'string', description: '起始日期 YYYY-MM-DD（含）。' },
        { name: 'to', type: 'string', description: '结束日期 YYYY-MM-DD（含）。' },
        { name: 'tag', type: 'string', description: '按单个签精确筛选。' },
        { name: 'profile', type: 'string', description: '归属档案标识（默认 self）。' },
        { name: 'include-deleted', type: 'boolean', description: '包含已软删记录。' },
        { name: 'limit', type: 'string', description: '返回上限（默认 100，最大 500）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const profileId = parseProfileFlag(ctx.flags)
        const fromDate = parseOptionalStringFlag(ctx.flags, 'from')
        const toDate = parseOptionalStringFlag(ctx.flags, 'to')
        const tag = parseOptionalStringFlag(ctx.flags, 'tag')
        const includeDeleted = Boolean(ctx.flags['include-deleted'])
        const limit = parseOptionalLimit(ctx.flags)

        const { initialized, items } = readSuijiListReadOnly(dbPath, {
          profileId,
          fromDate,
          toDate,
          tag,
          includeDeleted,
          limit,
        })
        return createOkEnvelope({
          command: 'suiji.list',
          mode: 'deterministic',
          perspective: selfPerspective(profileId),
          responseStyle: 'receipt',
          data: { initialized, profileId, includeDeleted, count: items.length, items },
          facts: [
            initialized
              ? `共返回 ${items.length} 条随记（归属=${profileId}，includeDeleted=${includeDeleted}）。`
              : `SQLite 随记表尚未初始化，当前返回 0 条（归属=${profileId}，只读未建库）。`,
          ],
          evidence: [{ source: 'suiji-ledger', value: { initialized, profileId, count: items.length, includeDeleted } }],
        })
      },
    },
    {
      name: 'suiji.search',
      path: ['suiji', 'search'],
      summary: '只读按关键词与筛选条件检索随记（严格按 profileId 隔离）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'query', type: 'string', description: '搜索关键词（必填，匹配正文或签）。' },
        { name: 'from', type: 'string', description: '起始日期 YYYY-MM-DD（含）。' },
        { name: 'to', type: 'string', description: '结束日期 YYYY-MM-DD（含）。' },
        { name: 'tag', type: 'string', description: '按单个签精确筛选。' },
        { name: 'profile', type: 'string', description: '归属档案标识（默认 self）。' },
        { name: 'limit', type: 'string', description: '返回上限（默认 100，最大 500）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const query = requireNonBlankFlag(ctx.flags, 'query')
        const profileId = parseProfileFlag(ctx.flags)
        const fromDate = parseOptionalStringFlag(ctx.flags, 'from')
        const toDate = parseOptionalStringFlag(ctx.flags, 'to')
        const tag = parseOptionalStringFlag(ctx.flags, 'tag')
        const limit = parseOptionalLimit(ctx.flags)

        const { initialized, items } = readSuijiListReadOnly(dbPath, {
          profileId,
          query,
          fromDate,
          toDate,
          tag,
          includeDeleted: false,
          limit,
        })
        return createOkEnvelope({
          command: 'suiji.search',
          mode: 'deterministic',
          perspective: selfPerspective(profileId),
          responseStyle: 'receipt',
          data: { initialized, profileId, query, count: items.length, items },
          facts: [
            initialized
              ? `按「${query}」检索到 ${items.length} 条随记（归属=${profileId}）。`
              : `SQLite 随记表尚未初始化，按「${query}」检索返回 0 条（只读未建库）。`,
          ],
          evidence: [{ source: 'suiji-ledger', value: { initialized, profileId, query, count: items.length } }],
        })
      },
    },
    {
      name: 'suiji.delete',
      path: ['suiji', 'delete'],
      summary: '软删一条随记（两段式确认：无 --confirm 仅返回预览与一次性凭证）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'id', type: 'string', description: '待删除的随记 id。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const id = requireNonBlankFlag(ctx.flags, 'id')
        const confirmToken = readConfirmFlag(ctx.flags)
        const entry = readSuijiByIdReadOnly(dbPath, id)

        if (!entry) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到随记：${id}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const payload = {
          id: entry.id,
          profileId: entry.profileId,
          entryDate: entry.entryDate,
          content: entry.content,
          tags: entry.tags,
        }
        const snippet = entry.content.length > 60 ? `${entry.content.slice(0, 60)}…` : entry.content
        const preview = {
          op: 'delete',
          id: entry.id,
          profileId: entry.profileId,
          entryDate: entry.entryDate,
          content: entry.content,
          tags: entry.tags,
          softDelete: true,
          diff: `- 软删随记「${snippet}」（id=${entry.id}，归属=${entry.profileId}，日期=${entry.entryDate}）`,
        }

        if (!confirmToken) {
          if (entry.deleted) {
            throw new CliError({
              code: 'ALREADY_DELETED',
              message: `随记「${entry.id}」已删除，无需重复删除。`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          const confirmation = issueConfirmation({
            dbPath,
            action: 'suiji.delete',
            targetId: entry.id,
            payload,
            preview,
          })
          return createOkEnvelope({
            command: 'suiji.delete',
            mode: 'deterministic',
            perspective: selfPerspective(entry.profileId),
            responseStyle: 'receipt',
            data: { applied: false, id: entry.id, preview },
            facts: [
              `待确认软删随记（id=${entry.id}，归属=${entry.profileId}，日期=${entry.entryDate}），本次未写入删除标记。`,
              '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
            ],
            confirmation,
          })
        }

        // 先消费确认凭证，确保重放或目标不匹配始终返回精确 CONFIRM_* 错误码
        consumeConfirmation({
          dbPath,
          token: confirmToken,
          action: 'suiji.delete',
          targetId: entry.id,
          payload,
        })

        const handle = openXuanshuDb({ dbPath })
        try {
          const result = deleteSuijiEntry(handle.db, entry.id)
          return createOkEnvelope({
            command: 'suiji.delete',
            mode: 'deterministic',
            perspective: selfPerspective(result.entry.profileId),
            responseStyle: 'receipt',
            data: { applied: true, deleted: true, softDelete: true, entry: result.entry },
            facts: [`已软删随记（id=${result.entry.id}，归属=${result.entry.profileId}）。`],
            evidence: [{ source: 'suiji-ledger', value: { id: result.entry.id, deletedAt: result.entry.deletedAt ?? null } }],
          })
        } catch (error) {
          rethrowSuijiError(error)
        } finally {
          handle.close()
        }
      },
    },
  ]
}
