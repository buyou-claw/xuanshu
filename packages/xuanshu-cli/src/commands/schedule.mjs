/**
 * `xuanshu schedule` 子命令集：与桌面端共享同一 SQLite `schedules` 表（绝不启动 horosa-skill）。
 *   - list：纯只读读取定时任务配置
 *   - update：校验后更新开关、时间、AI 开关、通知开关或时区
 */
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import {
  DEFAULT_SCHEDULES,
  mapScheduleRow,
  openXuanshuDb,
  updateSchedule,
} from '@xuanshu/core'
import { CliError, EXIT_CODES, createOkEnvelope } from '../envelope.mjs'
import { guardCommandMountFlag, resolveContextPaths } from './guards.mjs'
import { parseStrictBooleanFlag } from './touch.mjs'

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DEFAULT_SCHEDULE_IDS = new Set(DEFAULT_SCHEDULES.map((d) => d.id))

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

function parseSchedulePatch(flags) {
  const patch = {}
  if (flags?.enabled !== undefined) {
    patch.enabled = parseStrictBooleanFlag(flags, 'enabled')
  }
  if (flags?.['ai-enabled'] !== undefined) {
    patch.aiEnabled = parseStrictBooleanFlag(flags, 'ai-enabled')
  }
  if (flags?.['notify-enabled'] !== undefined) {
    patch.notifyEnabled = parseStrictBooleanFlag(flags, 'notify-enabled')
  }
  if (flags?.time !== undefined) {
    if (typeof flags.time !== 'string' || !TIME_HHMM_RE.test(flags.time.trim())) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '每日时刻格式无效，请填写 HH:mm（如 07:30）。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    patch.time = flags.time.trim()
  }
  if (flags?.timezone !== undefined) {
    const tz = typeof flags.timezone === 'string' ? flags.timezone.trim() : ''
    if (!tz) {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: '时区不能为空。',
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
    } catch {
      throw new CliError({
        code: 'INVALID_ARGS',
        message: `无效的时区标识：${tz}`,
        exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
      })
    }
    patch.timezone = tz
  }
  if (Object.keys(patch).length === 0) {
    throw new CliError({
      code: 'INVALID_ARGS',
      message: '请至少提供一个待更新字段（--enabled / --time / --ai-enabled / --notify-enabled / --timezone）。',
      exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
    })
  }
  return patch
}

function readSchedulesReadOnly(dbPath) {
  if (!existsSync(dbPath)) return { initialized: false, persisted: false, schedules: [] }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const hasTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schedules'").get(),
    )
    if (!hasTable) return { initialized: false, persisted: false, schedules: [] }
    const rows = db.prepare('SELECT * FROM schedules ORDER BY id ASC').all()
    if (rows.length > 0) {
      return { initialized: true, persisted: true, schedules: rows.map(mapScheduleRow) }
    }
    // 表已存在但尚未写入默认行时，只读投影默认清单而不落盘写入
    const defaults = [...DEFAULT_SCHEDULES]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((d) => mapScheduleRow({
        id: d.id,
        kind: d.kind,
        time_hhmm: d.time,
        timezone: d.tz,
        ai_enabled: d.ai,
        notify_enabled: d.notify,
        enabled: 1,
        last_run_at: null,
        last_status: null,
      }))
    return { initialized: true, persisted: false, schedules: defaults }
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

export function createScheduleCommands() {
  return [
    {
      name: 'schedule.list',
      path: ['schedule', 'list'],
      summary: '纯只读列出定时任务配置（与桌面端共享 SQLite `schedules` 表，不建库）。',
      tier: 1,
      requiresHorosa: false,
      flags: [],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const { initialized, persisted, schedules } = readSchedulesReadOnly(dbPath)
        const data = initialized
          ? { initialized: true, persisted, count: schedules.length, schedules }
          : { initialized: false, count: 0, schedules: [] }
        return createOkEnvelope({
          command: 'schedule.list',
          mode: 'deterministic',
          responseStyle: 'receipt',
          data,
          facts: [
            initialized
              ? `共返回 ${schedules.length} 项定时任务配置（persisted=${persisted}，与桌面端共享 schedules 表）。`
              : 'SQLite 调度表尚未初始化，当前返回空列表（只读未建库）。',
          ],
          evidence: [{ source: 'schedules', value: { initialized, count: schedules.length } }],
        })
      },
    },
    {
      name: 'schedule.update',
      path: ['schedule', 'update'],
      summary: '更新指定定时任务的开关、时刻、AI 开关、通知开关或时区（共享 SQLite `schedules` 表）。',
      tier: 1,
      requiresHorosa: false,
      flags: [
        { name: 'id', type: 'string', description: '定时任务 id（如 sch-rikke / sch-wansheng / sch-digao）。' },
        { name: 'enabled', type: 'boolean', description: '是否启用（true/false）。' },
        { name: 'time', type: 'string', description: '每日触发时刻（HH:MM）。' },
        { name: 'ai-enabled', type: 'boolean', description: '是否启用 AI 段（true/false）。' },
        { name: 'notify-enabled', type: 'boolean', description: '是否启用桌面通知（true/false）。' },
        { name: 'timezone', type: 'string', description: 'IANA 时区标识（如 Asia/Shanghai）。' },
      ],
      run(ctx) {
        const { dataDir, dbPath } = resolveContextPaths(ctx)
        guardCommandMountFlag(ctx.flags, { dataDir, env: ctx.env })
        const id = requireIdFlag(ctx.flags)
        const patch = parseSchedulePatch(ctx.flags)
        if (!existsSync(dbPath) && !DEFAULT_SCHEDULE_IDS.has(id)) {
          throw new CliError({
            code: 'NOT_FOUND',
            message: `未找到定时任务：${id}`,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        }

        const handle = openXuanshuDb({ dbPath })
        try {
          const schedule = updateSchedule(handle.db, id, patch)
          return createOkEnvelope({
            command: 'schedule.update',
            mode: 'deterministic',
            responseStyle: 'receipt',
            data: { schedule },
            facts: [
              `已更新定时任务「${schedule.name}」（id=${schedule.id}，enabled=${schedule.enabled}，time=${schedule.time}，timezone=${schedule.timezone}，aiEnabled=${schedule.aiEnabled}，notifyEnabled=${schedule.notifyEnabled}）。`,
            ],
            evidence: [{ source: 'schedules', value: { id: schedule.id, enabled: schedule.enabled, time: schedule.time } }],
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          if (message.includes('未找到定时任务')) {
            throw new CliError({
              code: 'NOT_FOUND',
              message,
              exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
            })
          }
          throw new CliError({
            code: 'INVALID_ARGS',
            message,
            exitCode: EXIT_CODES.VALIDATION_OR_POLICY,
          })
        } finally {
          handle.close()
        }
      },
    },
  ]
}
