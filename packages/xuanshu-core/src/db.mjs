/**
 * 玄枢 v2 嵌入式 SQLite 初始化与版本化迁移（Node 24 内置 `node:sqlite`，零原生编译）。
 *
 * 按 ADR-0018 统一管理结构化运行态与全文检索索引；谱 Markdown、底稿、藏库登记表与
 * 八字快照仍以人类可读文件留在 `<dataDir>` 对应子目录中。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const SCHEMA_VERSION = 5

const MIGRATIONS = [
  {
    version: 1,
    name: 'v2-initial-schema',
    sql: `
      CREATE TABLE IF NOT EXISTS providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        base_url TEXT NOT NULL,
        model TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        credential_ref TEXT,
        last_probe_at TEXT,
        last_probe_ok INTEGER,
        last_probe_detail TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL DEFAULT 'consult',
        title TEXT NOT NULL,
        checked_pus_json TEXT NOT NULL DEFAULT '[]',
        mounted_items_json TEXT NOT NULL DEFAULT '[]',
        unread INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        tool_calls_json TEXT,
        approval_json TEXT,
        status TEXT NOT NULL DEFAULT 'done',
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_session_created
        ON messages(session_id, created_at);

      CREATE TABLE IF NOT EXISTS context_snapshots (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_id TEXT,
        baseplate_included INTEGER NOT NULL DEFAULT 0,
        digao_included INTEGER NOT NULL DEFAULT 0,
        pus_json TEXT NOT NULL DEFAULT '[]',
        mounts_json TEXT NOT NULL DEFAULT '[]',
        kept_chars INTEGER NOT NULL DEFAULT 0,
        budget_chars INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bestof_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        user_message_id TEXT NOT NULL,
        lanes_json TEXT NOT NULL,
        judge_mode TEXT,
        judge_reason TEXT,
        adopted_candidate_id TEXT,
        rejected INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'running',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bestof_candidates (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        lane_index INTEGER NOT NULL,
        provider_label TEXT NOT NULL,
        model_label TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'running',
        duration_ms INTEGER,
        error_message TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES bestof_runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS sediment_drafts (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        target_pu_slug TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        diff_text TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        committed_at TEXT,
        FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'workspace',
        excluded INTEGER NOT NULL DEFAULT 0,
        last_scanned_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS shiji_entries (
        id TEXT PRIMARY KEY,
        project_id TEXT,
        project_name TEXT NOT NULL,
        summary TEXT NOT NULL,
        first_seen_at TEXT NOT NULL,
        last_active_at TEXT NOT NULL,
        evidence_count INTEGER NOT NULL DEFAULT 0,
        frozen_at TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS schedules (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        time_hhmm TEXT NOT NULL,
        timezone TEXT NOT NULL,
        ai_enabled INTEGER NOT NULL DEFAULT 1,
        notify_enabled INTEGER NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_status TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS touch_ledger (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        target_date TEXT NOT NULL,
        title TEXT NOT NULL,
        skeleton_json TEXT NOT NULL,
        ai_note TEXT,
        ai_status TEXT,
        is_catchup INTEGER NOT NULL DEFAULT 0,
        delivery_status TEXT NOT NULL DEFAULT 'recorded',
        delivery_error TEXT,
        unread INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
        content,
        content='messages',
        content_rowid='rowid'
      );

      CREATE TRIGGER IF NOT EXISTS trg_messages_ai AFTER INSERT ON messages BEGIN
        INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_messages_ad AFTER DELETE ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_messages_au AFTER UPDATE OF content ON messages BEGIN
        INSERT INTO messages_fts(messages_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
        INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
      END;
    `,
  },
  {
    version: 2,
    name: 'v2-kv-settings',
    sql: `
      CREATE TABLE IF NOT EXISTS kv_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 3,
    name: 'v2.1-synastry-snapshots',
    sql: `
      ALTER TABLE sessions ADD COLUMN synastry_json TEXT;
      ALTER TABLE context_snapshots ADD COLUMN synastry_json TEXT;
    `,
  },
  {
    version: 4,
    name: 'v1.1-agent-confirm-tokens',
    sql: `
      CREATE TABLE IF NOT EXISTS agent_confirm_tokens (
        token TEXT PRIMARY KEY,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        preview_json TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        consumed_at TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_agent_confirm_tokens_expires_at
        ON agent_confirm_tokens(expires_at);
    `,
  },
  {
    version: 5,
    name: 'v1.1-suiji-entries',
    sql: `
      CREATE TABLE IF NOT EXISTS suiji_entries (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL DEFAULT 'self',
        entry_date TEXT NOT NULL,
        content TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'agent',
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_suiji_entries_profile_date
        ON suiji_entries(profile_id, entry_date);

      CREATE INDEX IF NOT EXISTS idx_suiji_entries_deleted_at
        ON suiji_entries(deleted_at);
    `,
  },
]

/**
 * 打开（并幂等迁移）玄枢 v2 SQLite 数据库。
 * @param {{ dbPath?: string }} [options]
 */
export function openXuanshuDb({ dbPath = ':memory:' } = {}) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true })
  }

  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA busy_timeout = 5000;')
  db.exec('PRAGMA foreign_keys = ON;')
  db.exec('PRAGMA recursive_triggers = ON;')
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;')
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `)

  const hasMigrationStmt = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?')
  const recordMigrationStmt = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
  )

  for (const migration of MIGRATIONS) {
    if (hasMigrationStmt.get(migration.version)) continue
    db.exec('BEGIN IMMEDIATE;')
    try {
      db.exec(migration.sql)
      recordMigrationStmt.run(migration.version, migration.name, new Date().toISOString())
      db.exec('COMMIT;')
    } catch (error) {
      db.exec('ROLLBACK;')
      db.close()
      throw error
    }
  }

  const currentVersion =
    db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()?.version ?? 0
  const ftsRow = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts'")
    .get()

  return {
    db,
    dbPath,
    schemaVersion: currentVersion,
    ftsEnabled: Boolean(ftsRow),
    close() {
      db.close()
    },
  }
}
