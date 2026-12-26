/**
 * `xuanshu touch` 子命令集：
 *   - rikke：确定性黄历骨架（默认零内部 LLM，仅 --with-ai 才调内部模型；同日幂等，--force 刷新，不弹桌面 Toast）
 *   - wansheng：纯本地事实汇总（当日问事 + 当日 self 随记 + 活跃事记 + 待审沉淀；绝不启动 horosa-skill、绝不改写谱）
 *   - list：纯只读查看触达账本（不建库、不写默认值）
 *   - read：标记触达记录已读（共享 SQLite `touch_ledger`）
 */
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  HOROSA_PORT,
  SuijiError,
  assertValidEntryDate,
  ensureDefaultSchedules,
  generateTouchEntry,
  getTodayDateInZone,
  mapTouchRow,
  markTouchRead,
  openXuanshuDb,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import { guardCommandMountFlag, resolveContextPaths } from './guards.mjs'
import { withHorosaLease } from './horosa.mjs'

const VALID_TOUCH_KINDS = new Set(['rikke', 'wansheng'])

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

function parseOptionalBooleanFlag(flags, name) {
  if (flags?.[name] === undefined) return undefined
  return parseStrictBooleanFlag(flags, name)
}

function parseTargetDate(flags, timezone) {
  const raw = flags?.date
  if (raw === undefined) return getTodayDateInZone(timezone)
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --date 必须是合法的 YYYY-MM-DD。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  try {
    return assertValidEntryDate(raw, 'date')
  } catch (error) {
    if (error instanceof SuijiError) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: error.message,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    throw error
  }
}

function parseKindFilter(flags) {
  if (flags?.kind === undefined) return undefined
  if (typeof flags.kind !== 'string' || !VALID_TOUCH_KINDS.has(flags.kind.trim())) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: `参数 --kind 仅支持 rikke 或 wansheng，收到：${String(flags.kind)}。`,
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return flags.kind.trim()
}

function parseTouchLimit(flags) {
  if (flags?.limit === undefined) return 30
  const s = String(flags.limit).trim()
  if (!/^\d+$/.test(s)) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --limit 必须是 1～200 的整数。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  const n = Number(s)
  if (!Number.isInteger(n) || n < 1 || n > 200) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '参数 --limit 必须是 1～200 的整数。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return n
}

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

function tableExists(db, name) {
  return Boolean(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name),
  )
}

function readScheduleTimesMap(db) {
  if (!tableExists(db, 'schedules')) return new Map()
  return new Map(
    db.prepare('SELECT kind, time_hhmm FROM schedules').all().map((r) => [r.kind, r.time_hhmm]),
  )
}

function readScheduleTimezoneReadOnly(dbPath, kind) {
  if (!existsSync(dbPath)) return 'Asia/Shanghai'
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    if (!tableExists(db, 'schedules')) return 'Asia/Shanghai'
    const row = db.prepare('SELECT timezone FROM schedules WHERE kind = ?').get(kind)
    return row?.timezone || 'Asia/Shanghai'
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

function findExistingTouchReadOnly(dbPath, kind, targetDate) {
  if (!existsSync(dbPath)) return null
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    if (!tableExists(db, 'touch_ledger')) return null
    const row = db
      .prepare('SELECT * FROM touch_ledger WHERE kind = ? AND target_date = ? ORDER BY created_at DESC LIMIT 1')
      .get(kind, targetDate)
    if (!row) return null
    return mapTouchRow(row, readScheduleTimesMap(db))
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

function readTouchListReadOnly(dbPath, { kind, unreadOnly, limit }) {
  if (!existsSync(dbPath)) return { initialized: false, items: [] }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    if (!tableExists(db, 'touch_ledger')) return { initialized: false, items: [] }
    const clauses = []
    const params = []
    if (kind) {
      clauses.push('kind = ?')
      params.push(kind)
    }
    if (unreadOnly) {
      clauses.push('unread = 1')
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    params.push(limit)
    const schTimes = readScheduleTimesMap(db)
    const rows = db
      .prepare(`SELECT * FROM touch_ledger ${where} ORDER BY target_date DESC, created_at DESC LIMIT ?`)
      .all(...params)
    return { initialized: true, items: rows.map((r) => mapTouchRow(r, schTimes)) }
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

function buildRikkeFacts(entry, { withAi, reused }) {
  const sk = entry.skeleton || {}
  const facts = [
    `${reused ? '已复用当日日课' : '已生成日课'}：${entry.title}（${entry.date}，骨架来源=${sk.source || 'calendar-fallback'}）。`,
  ]
  if (sk.lunar) facts.push(`农历：${sk.lunar}`)
  if (sk.liuri) facts.push(`流日：${sk.liuri}`)
  if (Array.isArray(sk.yi) && sk.yi.length > 0) facts.push(`宜：${sk.yi.join('、')}`)
  if (Array.isArray(sk.ji) && sk.ji.length > 0) facts.push(`忌：${sk.ji.join('、')}`)
  if (withAi) {
    if (entry.aiStatus === 'ok' && entry.aiNote) {
      facts.push(`AI 提示（推断）：${entry.aiNote}`)
    } else {
      facts.push(`AI 状态：${entry.aiStatus}${entry.aiFallbackReason ? `（${entry.aiFallbackReason}）` : ''}，仅保留确定性骨架。`)
    }
  } else {
    facts.push(`AI 状态：${entry.aiStatus}（默认零内部 LLM，未调用模型）。`)
  }
  return facts
}

function buildRikkeEnvelope({ entry, reused, withAi }) {
  const horosaUsed = entry.skeleton?.source === 'horosa_cn_huangli'
  const aiStatus = entry.aiStatus || 'off'
  const aiNote = entry.aiNote ?? null
  const aiFallbackReason = entry.aiFallbackReason ?? null
  return createOkEnvelope({
    command: 'touch.rikke',
    mode: withAi && aiStatus === 'ok' ? 'hybrid' : 'deterministic',
    responseStyle: 'receipt',
    data: {
      entry,
      reused,
      horosaUsed,
      aiRequested: withAi,
      aiStatus,
      aiNote,
      aiFallbackReason,
    },
    facts: buildRikkeFacts(entry, { withAi, reused }),
    evidence: [
      {
        source: entry.skeleton?.source || 'touch-ledger',
        value: { id: entry.id, targetDate: entry.date, reused, horosaUsed, aiStatus },
      },
    ],
    renderHint: {
      sections: ['receipt'],
      maxActions: 1,
      separateFactsFromInference: true,
      note: '精简输出确定性黄历骨架（宜/忌/干支/值神）与可选 AI 提示；aiStatus 非 ok 时严禁补编建议。',
    },
  })
}

export function createTouchCommands() {
  return [
    {
      name: 'touch.rikke',
      path: ['touch', 'rikke'],
      summary: '拉取或生成当日早间日课确定性黄历骨架（默认零内部 LLM，同日幂等复用，不弹桌面 Toast）。',
      tier: 1,
      requiresHorosa: true,
      flags: [
        { name: 'date', type: 'string', description: '目标日期 YYYY-MM-DD（默认按 sch-rikke 时区取今日）。' },
        { name: 'with-ai', type: 'boolean', description: '显式启用内部模型生成简短提示段（默认 false；失败仅保留骨架）。' },
        { name: 'force', type: 'boolean', description: '忽略同日幂等缓存强制刷新。' },
        { name: 'port', type: 'string', description: `horosa-skill 回环端口（默认 ${HOROSA_PORT}）。` },
      ],
      async run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const withAi = parseStrictBooleanFlag(ctx.flags, 'with-ai', false)
        const force = parseStrictBooleanFlag(ctx.flags, 'force', false)
        const timezone = readScheduleTimezoneReadOnly(dbPath, 'rikke')
        const targetDate = parseTargetDate(ctx.flags, timezone)

        // 幂等优先：未传 --force 且同日记录已存在时，直接复用且绝不唤醒 horosa-skill；
        // 但若显式传 --with-ai 且既有同日行 aiStatus === 'off'，则继续走 AI 补全刷新。
        let shouldRegenerate = force
        if (!force) {
          const existing = findExistingTouchReadOnly(dbPath, 'rikke', targetDate)
          if (existing) {
            if (withAi && existing.aiStatus === 'off') {
              shouldRegenerate = true
            } else {
              return buildRikkeEnvelope({ entry: existing, reused: true, withAi })
            }
          }
        }

        const entry = await withHorosaLease(ctx, async (lease) => {
          const handle = openXuanshuDb({ dbPath })
          try {
            ensureDefaultSchedules(handle.db)
            return await generateTouchEntry({
              db: handle.db,
              dataDir,
              horosaPort: lease.port,
              kind: 'rikke',
              targetDate,
              isCatchup: false,
              preserveCatchup: shouldRegenerate,
              aiEnabled: withAi,
              sendNotify: false,
              force: shouldRegenerate,
            })
          } finally {
            handle.close()
          }
        })

        return buildRikkeEnvelope({ entry, reused: Boolean(entry.reused), withAi })
      },
    },
    {
      name: 'touch.wansheng',
      path: ['touch', 'wansheng'],
      summary: '纯本地汇总晚省事实（当日问事/self 随记/活跃事记/待审沉淀），绝不启动 horosa-skill、绝不下结论或改写谱。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'date', type: 'string', description: '目标日期 YYYY-MM-DD（默认按 sch-wansheng 时区取今日）。' },
        { name: 'force', type: 'boolean', description: '忽略同日幂等缓存强制刷新。' },
      ],
      async run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const force = parseStrictBooleanFlag(ctx.flags, 'force', false)
        const timezone = readScheduleTimezoneReadOnly(dbPath, 'wansheng')
        const targetDate = parseTargetDate(ctx.flags, timezone)

        const handle = openXuanshuDb({ dbPath })
        let entry
        try {
          ensureDefaultSchedules(handle.db)
          entry = await generateTouchEntry({
            db: handle.db,
            dataDir,
            kind: 'wansheng',
            targetDate,
            isCatchup: false,
            preserveCatchup: force,
            aiEnabled: false,
            sendNotify: false,
            force,
          })
        } finally {
          handle.close()
        }

        const reused = Boolean(entry.reused)
        const factItems = Array.isArray(entry.skeleton?.facts) ? entry.skeleton.facts : []
        const facts = [
          `${reused ? '已复用当日晚省' : '已生成晚省'}：${entry.title}（未启动 horosa-skill，未改写谱）。`,
          ...factItems.map((f) => `${f.label}：${f.value}${f.hint ? `（${f.hint}）` : ''}`),
        ]
        if (entry.skeleton?.reminder) facts.push(entry.skeleton.reminder)

        return createOkEnvelope({
          command: 'touch.wansheng',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { entry, reused },
          facts,
          evidence: [{ source: 'touch-ledger', value: { id: entry.id, targetDate: entry.date, reused } }],
          renderHint: {
            sections: ['receipt'],
            maxActions: 1,
            separateFactsFromInference: true,
            note: '晚省只摆事实、不下结论，不自动改写谱；提醒用户回看并按需确认沉淀。',
          },
        })
      },
    },
    {
      name: 'touch.list',
      path: ['touch', 'list'],
      summary: '纯只读查看触达账本（不建库、不启动 horosa-skill）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'kind', type: 'string', description: '按类型过滤：rikke 或 wansheng。' },
        { name: 'unread', type: 'boolean', description: '仅返回未读记录。' },
        { name: 'limit', type: 'string', description: '返回条数上限（1～200，默认 30）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const kind = parseKindFilter(ctx.flags)
        const unreadOnly = Boolean(parseOptionalBooleanFlag(ctx.flags, 'unread'))
        const limit = parseTouchLimit(ctx.flags)
        const { initialized, items } = readTouchListReadOnly(dbPath, { kind, unreadOnly, limit })

        return createOkEnvelope({
          command: 'touch.list',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data: { initialized, count: items.length, items },
          facts: [
            initialized
              ? `共返回 ${items.length} 条触达记录（kind=${kind ?? 'all'}，unread=${unreadOnly}）。`
              : 'SQLite 触达账本尚未初始化，当前返回 0 条（只读未建库）。',
          ],
          evidence: [{ source: 'touch-ledger', value: { initialized, count: items.length, kind: kind ?? null, unreadOnly } }],
        })
      },
    },
    {
      name: 'touch.read',
      path: ['touch', 'read'],
      summary: '标记指定触达记录为已读（共享 SQLite `touch_ledger`）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'id', type: 'string', description: '触达记录 id（必填）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const id = requireIdFlag(ctx.flags)
        if (!existsSync(dbPath)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到触达记录：${id}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const handle = openXuanshuDb({ dbPath })
        try {
          const existing = handle.db.prepare('SELECT * FROM touch_ledger WHERE id = ?').get(id)
          if (!existing) {
            throw new CliError({
              code: 'NOT_FOUND',
              message: `未找到触达记录：${id}`,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          markTouchRead(handle.db, id)
          const updated = handle.db.prepare('SELECT * FROM touch_ledger WHERE id = ?').get(id)
          const entry = mapTouchRow(updated, readScheduleTimesMap(handle.db))
          return createOkEnvelope({
            command: 'touch.read',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { updated: true, entry },
            facts: [`已将触达记录「${entry.title}」（id=${entry.id}）标记为已读。`],
            evidence: [{ source: 'touch-ledger', value: { id: entry.id, unread: entry.unread } }],
          })
        } finally {
          handle.close()
        }
      },
    },
  ]
}
