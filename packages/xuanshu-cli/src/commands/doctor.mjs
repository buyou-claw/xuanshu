/**
 * `xuanshu doctor` 命令：纯只读诊断（绝不创建数据库、绝不拉起 horosa-skill）。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
  APP_ID,
  APP_NAME,
  APP_VERSION,
  HOROSA_PORT,
  SCHEMA_VERSION,
  checkHorosaEndpoint,
  discoverLocalHorosaInstall,
  resolveDataDir,
  resolveXuanshuHome,
} from '@xuanshu/core'
import { createOkEnvelope } from '../envelope.mjs'
import { parseHorosaPort } from './horosa.mjs'

function readBusyTimeoutMs(db) {
  const row = db.prepare('PRAGMA busy_timeout').get()
  if (!row) return null
  const value = row.timeout ?? row.busy_timeout ?? Object.values(row)[0]
  return Number.isFinite(Number(value)) ? Number(value) : null
}

function inspectDatabaseReadOnly(dbPath) {
  if (!existsSync(dbPath)) {
    return {
      path: dbPath,
      exists: false,
      initialized: false,
      schemaVersion: null,
      expectedSchemaVersion: SCHEMA_VERSION,
      ftsEnabled: null,
      busyTimeoutMs: null,
      journalMode: null,
    }
  }

  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const busyTimeoutMs = readBusyTimeoutMs(db)
    const journalRow = db.prepare('PRAGMA journal_mode').get()
    const journalMode = journalRow ? String(Object.values(journalRow)[0] ?? '') || null : null

    const hasMigrationsTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get(),
    )
    const schemaVersion = hasMigrationsTable
      ? Number(db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version ?? 0)
      : null
    const ftsEnabled = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'").get(),
    )

    return {
      path: dbPath,
      exists: true,
      initialized: hasMigrationsTable,
      schemaVersion,
      expectedSchemaVersion: SCHEMA_VERSION,
      ftsEnabled,
      busyTimeoutMs,
      journalMode,
    }
  } catch (error) {
    return {
      path: dbPath,
      exists: true,
      initialized: false,
      schemaVersion: null,
      expectedSchemaVersion: SCHEMA_VERSION,
      ftsEnabled: null,
      busyTimeoutMs: null,
      journalMode: null,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

export function createDoctorCommand() {
  return {
    name: 'doctor',
    path: ['doctor'],
    summary: '只读检查隔离 home、SQLite schema/FTS5 状态与本地 horosa-skill 可发现性（绝不拉起底座）。',
    tier: 1,
    requiresHorosa: false,
    flags: [],
    async run(ctx) {
      const resolved = ctx.home ?? resolveXuanshuHome({
        explicitHome: ctx.globals.home,
        env: ctx.env,
      })
      const dataDir = resolveDataDir({ home: resolved.home, env: ctx.env })
      const dbPath = join(dataDir, 'xuanshu.db')
      const db = inspectDatabaseReadOnly(dbPath)
      const port = parseHorosaPort(ctx.globals.port ?? HOROSA_PORT)
      const installed = discoverLocalHorosaInstall()
      const endpoint = await checkHorosaEndpoint({ dataDir, port })

      const facts = [
        `隔离 home：${resolved.home}（来源：${resolved.source}，realDsh=false）。`,
        db.exists
          ? `SQLite：已存在（schema=v${db.schemaVersion ?? '?'}，期望 v${SCHEMA_VERSION}，FTS5=${db.ftsEnabled ? 'on' : 'off'}，busy_timeout=${db.busyTimeoutMs ?? '?'}ms）。`
          : `SQLite：尚未初始化（${dbPath} 不存在，doctor 保持只读不创建）。`,
        `horosa-skill：${endpoint.verdict}（端口 ${port}，本地运行时${installed.ok ? `已就绪 v${installed.version}` : '未就绪'}，本次未拉起底座）。`,
      ]

      return createOkEnvelope({
        command: 'doctor',
        mode: 'deterministic',
        responseStyle: 'receipt',
        data: {
          app: { id: APP_ID, name: APP_NAME, version: APP_VERSION },
          nodeVersion: process.version,
          home: {
            path: resolved.home,
            source: resolved.source,
            realDsh: false,
          },
          dataDir,
          db,
          horosa: {
            installed,
            endpoint: { ...endpoint, port },
          },
        },
        facts,
        evidence: [
          { source: 'home-isolation', value: { source: resolved.source, realDsh: false } },
          { source: 'sqlite-readonly', value: { exists: db.exists, schemaVersion: db.schemaVersion, ftsEnabled: db.ftsEnabled } },
          { source: 'horosa-probe', value: { port, verdict: endpoint.verdict, ready: installed.ok } },
        ],
      })
    },
  }
}
