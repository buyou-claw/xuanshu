import { afterEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openXuanshuDb, SCHEMA_VERSION } from '../src/db.mjs'

const tempDirs = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xuanshu-v2-db-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('xuanshu-core · 嵌入式 SQLite 初始化与幂等迁移', () => {
  it('幂等创建核心业务表、迁移记录与 FTS5 全文索引', () => {
    const dbPath = join(makeTempDir(), 'xuanshu.db')
    const first = openXuanshuDb({ dbPath })
    expect(first.schemaVersion).toBe(SCHEMA_VERSION)
    expect(first.ftsEnabled).toBe(true)

    const tables = first.db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')")
      .all()
      .map((row) => row.name)

    for (const required of [
      'schema_migrations',
      'providers',
      'sessions',
      'messages',
      'messages_fts',
      'context_snapshots',
      'bestof_runs',
      'bestof_candidates',
      'sediment_drafts',
      'projects',
      'shiji_entries',
      'schedules',
      'touch_ledger',
      'agent_confirm_tokens',
      'suiji_entries',
    ]) {
      expect(tables).toContain(required)
    }

    const indexes = first.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'agent_confirm_tokens'")
      .all()
      .map((row) => row.name)
    expect(indexes).toContain('idx_agent_confirm_tokens_expires_at')

    const suijiIndexes = first.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'suiji_entries'")
      .all()
      .map((row) => row.name)
    expect(suijiIndexes).toContain('idx_suiji_entries_profile_date')
    expect(suijiIndexes).toContain('idx_suiji_entries_deleted_at')

    const migrationCount = first.db
      .prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version = ?')
      .get(SCHEMA_VERSION).count
    expect(migrationCount).toBe(1)
    first.close()

    // 重复打开必须幂等，迁移记录不重复写入
    const second = openXuanshuDb({ dbPath })
    expect(second.schemaVersion).toBe(SCHEMA_VERSION)
    const countAfterReopen = second.db
      .prepare('SELECT COUNT(*) AS count FROM schema_migrations WHERE version = ?')
      .get(SCHEMA_VERSION).count
    expect(countAfterReopen).toBe(1)
    second.close()
  })

  it('messages 写入后自动同步到 messages_fts，可按关键字检索并随删除清理', () => {
    const dbPath = join(makeTempDir(), 'xuanshu-fts.db')
    const handle = openXuanshuDb({ dbPath })
    const now = new Date().toISOString()

    handle.db
      .prepare('INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('s1', 'consult', '事业方向梳理', now, now)
    handle.db
      .prepare('INSERT INTO messages (id, session_id, role, content, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('m1', 's1', 'user', 'focus transition career planning 2027', now)

    const hits = handle.db
      .prepare("SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'career'")
      .all()
    expect(hits.length).toBe(1)

    handle.db.prepare('DELETE FROM messages WHERE id = ?').run('m1')
    const afterDelete = handle.db
      .prepare("SELECT rowid FROM messages_fts WHERE messages_fts MATCH 'career'")
      .all()
    expect(afterDelete.length).toBe(0)

    handle.close()
  })

  it('开启 PRAGMA busy_timeout=5000，跨进程持写锁时并发读写等待完成而不立即报 SQLITE_BUSY', async () => {
    const dbPath = join(makeTempDir(), 'xuanshu-busy.db')
    const handle = openXuanshuDb({ dbPath })
    try {
      const busyTimeout = handle.db.prepare('PRAGMA busy_timeout').get()
      expect(Number(busyTimeout?.timeout ?? busyTimeout?.busy_timeout ?? Object.values(busyTimeout ?? {})[0])).toBe(5000)

      const lockScript = `
        import { DatabaseSync } from 'node:sqlite'
        const db = new DatabaseSync(process.argv[1])
        db.exec('PRAGMA busy_timeout = 5000;')
        db.exec('BEGIN IMMEDIATE;')
        const now = new Date().toISOString()
        db.prepare('INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
          .run('s-lock', 'consult', 'lock holder', now, now)
        process.stdout.write('LOCKED\\n')
        setTimeout(() => {
          db.exec('COMMIT;')
          db.close()
        }, 350)
      `
      const locker = spawn(process.execPath, ['--input-type=module', '-e', lockScript, dbPath], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      await new Promise((resolve, reject) => {
        let stdout = ''
        let stderr = ''
        locker.stdout.setEncoding('utf8')
        locker.stderr.setEncoding('utf8')
        locker.stdout.on('data', (chunk) => {
          stdout += chunk
          if (stdout.includes('LOCKED')) resolve()
        })
        locker.stderr.on('data', (chunk) => { stderr += chunk })
        locker.once('error', reject)
        locker.once('exit', (code) => {
          if (!stdout.includes('LOCKED')) reject(new Error(`lock holder exited early (${code}): ${stderr}`))
        })
      })

      const now = new Date().toISOString()
      handle.db
        .prepare('INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run('s-waiter', 'consult', 'concurrent waiter', now, now)

      const exitCode = await new Promise((resolve) => locker.once('exit', resolve))
      expect(exitCode).toBe(0)

      const ids = handle.db
        .prepare('SELECT id FROM sessions ORDER BY id')
        .all()
        .map((row) => row.id)
      expect(ids).toEqual(['s-lock', 's-waiter'])
    } finally {
      handle.close()
    }
  })

  it('从既有 v3 数据库幂等升级到 v5 且不丢任何数据', () => {
    const dbPath = join(makeTempDir(), 'xuanshu-v3.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'consult', title TEXT NOT NULL,
        checked_pus_json TEXT NOT NULL DEFAULT '[]', mounted_items_json TEXT NOT NULL DEFAULT '[]',
        unread INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
        synastry_json TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        tool_calls_json TEXT, approval_json TEXT, status TEXT NOT NULL DEFAULT 'done', created_at TEXT NOT NULL
      );
      CREATE TABLE shiji_entries (
        id TEXT PRIMARY KEY, project_id TEXT, project_name TEXT NOT NULL, summary TEXT NOT NULL,
        first_seen_at TEXT NOT NULL, last_active_at TEXT NOT NULL, evidence_count INTEGER NOT NULL DEFAULT 0,
        frozen_at TEXT, deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE kv_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE VIRTUAL TABLE messages_fts USING fts5(content, content='messages', content_rowid='rowid');
      INSERT INTO schema_migrations VALUES (1, 'v2-initial-schema', '2026-12-01T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (2, 'v2-kv-settings', '2026-12-02T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (3, 'v2.1-synastry-snapshots', '2026-12-03T00:00:00.000Z');
      INSERT INTO sessions VALUES ('s-v3', 'consult', 'v3 会话', '[]', '[]', 0, 0, '{"pair":true}', '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
      INSERT INTO shiji_entries VALUES ('sj-v3', 'p1', '玄枢', '个人中枢', '2026-12-01', '2026-12-10', 3, NULL, NULL, '2026-12-10T00:00:00.000Z', '2026-12-10T00:00:00.000Z');
      INSERT INTO kv_settings VALUES ('scan_exclude_rules', '*.log', '2026-12-10T00:00:00.000Z');
    `)
    raw.close()

    expect(SCHEMA_VERSION).toBe(5)
    const migrated = openXuanshuDb({ dbPath })
    try {
      expect(migrated.schemaVersion).toBe(5)
      expect(migrated.db.prepare('SELECT title, synastry_json FROM sessions WHERE id = ?').get('s-v3')).toEqual({
        title: 'v3 会话',
        synastry_json: '{"pair":true}',
      })
      expect(migrated.db.prepare('SELECT project_name, summary FROM shiji_entries WHERE id = ?').get('sj-v3')).toEqual({
        project_name: '玄枢',
        summary: '个人中枢',
      })
      expect(migrated.db.prepare('SELECT value FROM kv_settings WHERE key = ?').get('scan_exclude_rules').value).toBe('*.log')

      const cols = migrated.db.prepare('PRAGMA table_info(agent_confirm_tokens)').all().map((c) => c.name)
      expect(cols).toEqual([
        'token',
        'action',
        'target_id',
        'payload_hash',
        'preview_json',
        'expires_at',
        'consumed_at',
        'created_at',
      ])
    } finally {
      migrated.close()
    }
  })

  it('从既有 v4 数据库幂等升级到 v5（SCHEMA_VERSION=5）并保留既有业务与凭证数据', () => {
    const dbPath = join(makeTempDir(), 'xuanshu-v4.db')
    const raw = new DatabaseSync(dbPath)
    raw.exec(`
      CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL DEFAULT 'consult', title TEXT NOT NULL,
        checked_pus_json TEXT NOT NULL DEFAULT '[]', mounted_items_json TEXT NOT NULL DEFAULT '[]',
        unread INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
        synastry_json TEXT,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
        tool_calls_json TEXT, approval_json TEXT, status TEXT NOT NULL DEFAULT 'done', created_at TEXT NOT NULL
      );
      CREATE TABLE shiji_entries (
        id TEXT PRIMARY KEY, project_id TEXT, project_name TEXT NOT NULL, summary TEXT NOT NULL,
        first_seen_at TEXT NOT NULL, last_active_at TEXT NOT NULL, evidence_count INTEGER NOT NULL DEFAULT 0,
        frozen_at TEXT, deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE agent_confirm_tokens (
        token TEXT PRIMARY KEY, action TEXT NOT NULL, target_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL, preview_json TEXT NOT NULL, expires_at TEXT NOT NULL,
        consumed_at TEXT, created_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE messages_fts USING fts5(content, content='messages', content_rowid='rowid');
      INSERT INTO schema_migrations VALUES (1, 'v2-initial-schema', '2026-12-01T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (2, 'v2-kv-settings', '2026-12-02T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (3, 'v2.1-synastry-snapshots', '2026-12-03T00:00:00.000Z');
      INSERT INTO schema_migrations VALUES (4, 'v1.1-agent-confirm-tokens', '2026-12-20T00:00:00.000Z');
      INSERT INTO sessions VALUES ('s-v4', 'consult', 'v4 会话', '[]', '[]', 0, 0, NULL, '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z');
      INSERT INTO shiji_entries VALUES ('sj-v4', 'p4', '玄枢 CLI', '无头入口', '2026-12-18', '2026-12-20', 5, NULL, NULL, '2026-12-20T00:00:00.000Z', '2026-12-20T00:00:00.000Z');
      INSERT INTO agent_confirm_tokens VALUES ('tok_keep', 'pu.delete', 'demo', 'abc', '{}', '2099-01-01T00:00:00.000Z', NULL, '2026-12-20T00:00:00.000Z');
    `)
    raw.close()

    const migrated = openXuanshuDb({ dbPath })
    try {
      expect(migrated.schemaVersion).toBe(5)
      expect(migrated.db.prepare('SELECT title FROM sessions WHERE id = ?').get('s-v4').title).toBe('v4 会话')
      expect(migrated.db.prepare('SELECT project_name, summary FROM shiji_entries WHERE id = ?').get('sj-v4')).toEqual({
        project_name: '玄枢 CLI',
        summary: '无头入口',
      })
      expect(migrated.db.prepare('SELECT action, target_id FROM agent_confirm_tokens WHERE token = ?').get('tok_keep')).toEqual({
        action: 'pu.delete',
        target_id: 'demo',
      })

      const suijiCols = migrated.db.prepare('PRAGMA table_info(suiji_entries)').all().map((c) => c.name)
      expect(suijiCols).toEqual([
        'id',
        'profile_id',
        'entry_date',
        'content',
        'tags_json',
        'source',
        'deleted_at',
        'created_at',
        'updated_at',
      ])
    } finally {
      migrated.close()
    }
  })
})
