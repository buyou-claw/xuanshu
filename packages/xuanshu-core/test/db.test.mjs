import { afterEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
    ]) {
      expect(tables).toContain(required)
    }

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
})
