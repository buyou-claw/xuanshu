/**
 * T12 · 8 品类本地数据统计与一键备份（不跟随符号链接，硬排除 credentials/，附带逐文件 SHA256SUMS.txt）。
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { canonicalizePathWithAncestor, containsPath } from './paths.mjs'
import { DatabaseSync } from 'node:sqlite'
import { writeFileAtomic } from './atomic.mjs'

function countActiveSuijiReadOnly(dbPath) {
  if (!existsSync(dbPath)) return 0
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    db.exec('PRAGMA busy_timeout = 5000;')
    const hasTable = Boolean(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'suiji_entries'").get(),
    )
    if (!hasTable) return 0
    return Number(db.prepare('SELECT COUNT(*) AS count FROM suiji_entries WHERE deleted_at IS NULL').get()?.count ?? 0)
  } catch {
    return 0
  } finally {
    try { db?.close() } catch { /* ignore */ }
  }
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function walkSafe(dir, maxFiles = 2000, skipDirs = new Set(['credentials'])) {
  const files = []
  let totalBytes = 0
  let truncated = false
  if (!existsSync(dir)) return { files, totalBytes, truncated }
  const stack = [dir]
  while (stack.length > 0) {
    if (files.length >= maxFiles) {
      truncated = true
      break
    }
    const current = stack.pop()
    let entries = []
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      const full = join(current, entry.name)
      try {
        const st = lstatSync(full)
        if (st.isSymbolicLink()) continue // 不跟随符号链接
        if (st.isDirectory()) {
          if (skipDirs.has(entry.name)) continue
          stack.push(full)
        } else if (st.isFile()) {
          if (/credential/i.test(entry.name)) continue
          files.push({ path: full, size: st.size })
          totalBytes += st.size
          if (files.length >= maxFiles) {
            truncated = true
            break
          }
        }
      } catch { /* ignore unreadable */ }
    }
  }
  return { files, totalBytes, truncated }
}

export function getDataOverview(dataDir) {
  const buckets = [
    { name: '谱', path: join(dataDir, 'pus'), note: 'Markdown 原文，随时可读' },
    { name: '藏（登记表）', path: join(dataDir, 'cang'), note: '不含外部原文件体积' },
    { name: '底稿', path: join(dataDir, 'digao'), note: '纯派生，可随时重建' },
    { name: '配方与扩展', path: join(dataDir, 'skills'), note: '草稿与已导出配方' },
    { name: '八字快照', path: join(dataDir, 'bazi'), note: '出生信息与只读盘面' },
  ]
  const dbPath = join(dataDir, 'xuanshu.db')
  const dbBytes = ['', '-wal', '-shm'].reduce((sum, sfx) => {
    const p = `${dbPath}${sfx}`
    try { return sum + (existsSync(p) ? lstatSync(p).size : 0) } catch { return sum }
  }, 0)

  const categories = buckets.map((b) => {
    const walked = walkSafe(b.path)
    return {
      name: b.name,
      bytes: walked.totalBytes,
      sizeLabel: formatBytes(walked.totalBytes),
      countLabel: `${walked.files.length} 个文件`,
      note: b.note,
    }
  })
  const suijiCount = countActiveSuijiReadOnly(dbPath)
  const horosaWalk = walkSafe(join(dataDir, 'horosa'))
  categories.push(
    { name: '本地索引库', bytes: dbBytes, sizeLabel: formatBytes(dbBytes), countLabel: existsSync(dbPath) ? '1 份' : '0 份', note: '会话、事记、随记、定时与全文检索' },
    { name: '底座日志与缓存', bytes: horosaWalk.totalBytes, sizeLabel: formatBytes(horosaWalk.totalBytes), countLabel: '可重建', note: '不入核心备份包' },
    { name: '凭据与密钥', bytes: 0, sizeLabel: '已排除', countLabel: '不入备份', note: '独立存放于隔离凭据区' },
  )
  const totalBytes = categories.reduce((sum, c) => sum + c.bytes, 0)
  return { dataDir, totalBytes, totalLabel: formatBytes(totalBytes), suijiCount, categories }
}

export function backupDataDir({ dataDir, targetDir }) {
  const cleanTarget = String(targetDir || '').trim()
  if (!cleanTarget) throw new Error('请选择目标备份目录')
  const absData = resolve(dataDir)
  const absTarget = resolve(cleanTarget)
  const canonData = canonicalizePathWithAncestor(absData)
  const canonTarget = canonicalizePathWithAncestor(absTarget)
  if (containsPath(absData, absTarget) || containsPath(canonData, canonTarget)) {
    throw new Error('备份目标目录不能位于数据目录内部，请另选独立位置。')
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupRoot = join(absTarget, `xuanshu-backup-${stamp}`)
  mkdirSync(backupRoot, { recursive: true })

  const walked = walkSafe(dataDir, 5000, new Set(['credentials', 'horosa', 'runtime']))
  const manifestLines = []
  let copiedCount = 0
  let copiedBytes = 0

  for (const file of walked.files) {
    const rel = relative(dataDir, file.path)
    const relNorm = rel.replace(/\\/g, '/')
    const topSeg = rel.split(/[\\/]/)[0]
    // 二次硬守：排除顶层 credentials / horosa / runtime 目录及任意文件名含 credential 的文件
    if (topSeg === 'credentials' || topSeg === 'horosa' || topSeg === 'runtime' || /credential/i.test(rel)) continue
    // SQLite 数据库及其 WAL/SHM 旁路文件由下方 VACUUM INTO 生成一致快照
    if (relNorm === 'xuanshu.db' || relNorm === 'xuanshu.db-wal' || relNorm === 'xuanshu.db-shm') continue
    const dest = join(backupRoot, rel)
    mkdirSync(join(dest, '..'), { recursive: true })
    copyFileSync(file.path, dest)
    const hash = createHash('sha256').update(readFileSync(dest)).digest('hex')
    manifestLines.push(`${hash}  ${relNorm}`)
    copiedCount += 1
    copiedBytes += file.size
  }

  const sourceDbPath = join(dataDir, 'xuanshu.db')
  if (existsSync(sourceDbPath)) {
    const destDbPath = join(backupRoot, 'xuanshu.db')
    let db
    try {
      db = new DatabaseSync(sourceDbPath)
      db.exec('PRAGMA busy_timeout = 5000;')
      const escapedDest = destDbPath.replace(/'/g, "''")
      db.exec(`VACUUM INTO '${escapedDest}';`)
    } finally {
      try { db?.close() } catch { /* ignore */ }
    }
    rmSync(`${destDbPath}-wal`, { force: true })
    rmSync(`${destDbPath}-shm`, { force: true })
    const hash = createHash('sha256').update(readFileSync(destDbPath)).digest('hex')
    manifestLines.push(`${hash}  xuanshu.db`)
    copiedCount += 1
    copiedBytes += lstatSync(destDbPath).size
  }

  const shaFile = join(backupRoot, 'SHA256SUMS.txt')
  writeFileAtomic(shaFile, `${manifestLines.join('\n')}\n`)
  return {
    ok: true,
    backupRoot,
    copiedCount,
    totalBytes: copiedBytes,
    shaFile,
    excludedCredentials: true,
    truncated: walked.truncated,
  }
}
