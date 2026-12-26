/**
 * `xuanshu shiji` 子命令集：list（纯只读）、delete（两段式确认、墓碑软删）、restore（显式恢复）。
 *
 * 纪律（ADR-0013 / ADR-0019）：
 *   - 绝不启动 `horosa-skill`；
 *   - 区分 `deleted` 墓碑与 `frozen` 冻结语义，删除后自动扫描不再重生，可显式 restore。
 */
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  consumeConfirmToken,
  deleteShiji,
  issueConfirmToken,
  listShiji,
  openXuanshuDb,
  restoreShiji,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import {
  guardCommandMountFlag,
  readConfirmFlag,
  resolveContextPaths,
  rethrowAsCliError,
} from './guards.mjs'

function requireIdFlag(flags) {
  if (typeof flags?.id !== 'string' || !flags.id.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '缺少有效参数 --id。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags.id.trim()
}

function readShijiReadOnly(dbPath, includeDeleted) {
  if (!existsSync(dbPath)) {
    return { initialized: false, items: [] }
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const hasTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'shiji_entries'").get(),
    )
    if (!hasTable) return { initialized: false, items: [] }
    const all = listShiji(db)
    return {
      initialized: true,
      items: includeDeleted ? all : all.filter((entry) => !entry.deleted),
    }
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

export function createShijiCommands() {
  return [
    {
      name: 'shiji.list',
      path: ['shiji', 'list'],
      summary: '只读列出事记（默认隐藏已删墓碑；不建库、不拉起 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [{ name: 'include-deleted', type: 'boolean', description: '包含已软删的墓碑记录。' }],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const includeDeleted = Boolean(ctx.flags['include-deleted'])
        const { initialized, items } = readShijiReadOnly(dbPath, includeDeleted)
        return createOkEnvelope({
          command: 'shiji.list',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: {
            initialized,
            includeDeleted,
            count: items.length,
            items,
          },
          facts: [
            initialized
              ? `共返回 ${items.length} 条事记（includeDeleted=${includeDeleted}，只读未启动 horosa-skill）。`
              : 'SQLite 尚未初始化，当前无事记（只读未建库）。',
          ],
          evidence: [{ source: 'shiji-ledger', value: { initialized, count: items.length, includeDeleted } }],
        })
      },
    },
    {
      name: 'shiji.delete',
      path: ['shiji', 'delete'],
      summary: '软删事记（两段式确认，写入墓碑阻止后续自动重生，可显式 restore）。',
      tier: 2,
      requiresHorosa: false,
      flags: [
        { name: 'id', type: 'string', description: '待删除的事记 id。' },
        { name: 'confirm', type: 'string', description: '一次性确认凭证。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const id = requireIdFlag(ctx.flags)
        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到事记：${id}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const handle = openXuanshuDb({ dbPath })
        try {
          const entry = listShiji(handle.db).find((e) => e.id === id)
          if (!entry) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到事记：${id}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          if (entry.deleted) {
            throw new CliError({
              code: 'ALREADY_DELETED',
              message: `事记「${id}」已处于墓碑删除状态，无需重复删除。`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }

          const payload = {
            id: entry.id,
            projectName: entry.projectName,
            summary: entry.summary,
            firstSeen: entry.firstSeen,
            lastActive: entry.lastActive,
          }
          const preview = {
            op: 'delete',
            id: entry.id,
            projectName: entry.projectName,
            summary: entry.summary,
            firstSeen: entry.firstSeen,
            lastActive: entry.lastActive,
            frozen: entry.frozen,
            tombstone: true,
            diff: `- 软删事记「${entry.projectName}」（id=${entry.id}，写入墓碑后自动扫描不再重生，可显式 shiji restore）`,
          }

          const confirmToken = readConfirmFlag(ctx.flags)
          if (!confirmToken) {
            const confirmation = issueConfirmToken(handle.db, {
              action: 'shiji.delete',
              targetId: entry.id,
              payload,
              preview,
            })
            return createOkEnvelope({
              command: 'shiji.delete',
              mode: 'deterministic',
              responseStyle: 'receipt',
              data: { applied: false, id: entry.id, preview },
              facts: [
                `待确认软删事记「${entry.projectName}」（id=${entry.id}），本次未写入墓碑。`,
                '经用户确认后，请携带相同参数与 --confirm <token> 再次调用。',
              ],
              confirmation,
            })
          }

          try {
            consumeConfirmToken(handle.db, {
              token: confirmToken,
              action: 'shiji.delete',
              targetId: entry.id,
              payload,
            })
          } catch (error) {
            rethrowAsCliError(error)
          }

          deleteShiji(handle.db, entry.id)
          const updated = listShiji(handle.db).find((e) => e.id === entry.id)
          return createOkEnvelope({
            command: 'shiji.delete',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { applied: true, deleted: true, tombstone: true, entry: updated },
            facts: [`已软删事记「${entry.projectName}」（id=${entry.id}，写入墓碑，可用 shiji restore 恢复）。`],
            evidence: [{ source: 'shiji-ledger', value: { id: entry.id, deletedAt: updated?.deletedAt ?? null } }],
          })
        } finally {
          handle.close()
        }
      },
    },
    {
      name: 'shiji.restore',
      path: ['shiji', 'restore'],
      summary: '显式恢复已软删的事记（清除墓碑）。',
      tier: 1,
      requiresHorosa: false,
      flags: [{ name: 'id', type: 'string', description: '待恢复的事记 id。' }],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const id = requireIdFlag(ctx.flags)
        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到事记：${id}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const handle = openXuanshuDb({ dbPath })
        try {
          const entry = listShiji(handle.db).find((e) => e.id === id)
          if (!entry) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到事记：${id}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          restoreShiji(handle.db, entry.id)
          const updated = listShiji(handle.db).find((e) => e.id === entry.id)
          return createOkEnvelope({
            command: 'shiji.restore',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { restored: true, entry: updated },
            facts: [`已显式恢复事记「${entry.projectName}」（id=${entry.id}，墓碑已清除）。`],
            evidence: [{ source: 'shiji-ledger', value: { id: entry.id, deleted: false } }],
          })
        } finally {
          handle.close()
        }
      },
    },
  ]
}
