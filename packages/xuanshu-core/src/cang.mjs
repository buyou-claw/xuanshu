/**
 * T04 · 藏库登记表（永不上 AI）与跨模块 AI 物理隔离守卫。
 * 复用 v1 `cang/registry.mjs` 的追加式 JSONL、realpath 隔离与人话报错纪律。
 */
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'

const CASE_INSENSITIVE = process.platform === 'win32'
const fold = (p) => (CASE_INSENSITIVE ? p.toLowerCase() : p)

function isValidAbsolutePath(input) {
  return (
    isAbsolute(input) &&
    (process.platform !== 'win32' || /^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(input))
  )
}

export function containsPath(root, target) {
  const r = fold(resolve(root))
  const t = fold(resolve(target))
  const rel = relative(r, t)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export function isBlockedMountId(id) {
  const lower = String(id || '').toLowerCase()
  return lower.startsWith('cang-') || lower.includes('credential') || lower.includes('.dsh')
}

function readableFsError(code, message) {
  const map = {
    ENOENT: '路径不存在（可能写错了，或文件/文件夹已移走）',
    EACCES: '没有读取权限',
    EPERM: '没有读取权限',
    ENOTDIR: '路径中间存在非目录段',
    ELOOP: '存在循环链接',
  }
  return map[code] || message || String(code)
}

export function createCangStore(dataDir) {
  const dir = join(dataDir, 'cang')
  const file = join(dir, 'registry.jsonl')
  const absDataDir = resolve(dataDir)
  const sensitiveDirs = ['pus', 'credentials', 'digao', 'skills', 'bazi', 'horosa'].map((s) => resolve(absDataDir, s))
  const sensitiveDbFiles = ['xuanshu.db', 'xuanshu.db-wal', 'xuanshu.db-shm'].map((s) => resolve(absDataDir, s))

  const safeCanonical = (p) => {
    try { return existsSync(p) ? realpathSync(p) : resolve(p) } catch { return resolve(p) }
  }

  function overlapsSensitive(targetPath, canonicalTarget) {
    if (containsPath(targetPath, absDataDir) || containsPath(canonicalTarget, safeCanonical(absDataDir))) {
      return '该目录包含玄枢应用数据区（含谱与凭据），藏库必须与其隔离。'
    }
    for (const sDir of sensitiveDirs) {
      const cDir = safeCanonical(sDir)
      if (
        containsPath(sDir, targetPath) ||
        containsPath(cDir, canonicalTarget) ||
        containsPath(targetPath, sDir) ||
        containsPath(canonicalTarget, cDir)
      ) {
        return '谱目录及应用内部数据区（含凭据、底稿、配方与底座）必须与藏库隔离。'
      }
    }
    for (const sFile of sensitiveDbFiles) {
      const cFile = safeCanonical(sFile)
      if (containsPath(sFile, targetPath) || containsPath(cFile, canonicalTarget)) {
        return '玄枢索引库不能登记为藏库指针。'
      }
    }
    return null
  }

  function validatePath(inputPath) {
    const raw = typeof inputPath === 'string' ? inputPath.trim() : ''
    if (!isValidAbsolutePath(raw)) {
      return { valid: false, path: raw, reason: '请填写完整的本地绝对路径（如 D:\\Books\\a.pdf）。', checkedAt: new Date().toISOString() }
    }
    const normalized = resolve(raw)
    const preOverlap = overlapsSensitive(normalized, normalized)
    if (preOverlap) {
      return { valid: false, path: normalized, reason: preOverlap, checkedAt: new Date().toISOString() }
    }
    try {
      const canonical = realpathSync(normalized)
      const canonOverlap = overlapsSensitive(normalized, canonical)
      if (canonOverlap) {
        return { valid: false, path: normalized, reason: canonOverlap, checkedAt: new Date().toISOString() }
      }
      const st = statSync(normalized)
      if (!st.isFile() && !st.isDirectory()) {
        return { valid: false, path: normalized, reason: '只能登记本地文件或文件夹。', checkedAt: new Date().toISOString() }
      }
      return { valid: true, path: normalized, kind: st.isDirectory() ? 'folder' : 'file', checkedAt: new Date().toISOString() }
    } catch (error) {
      return {
        valid: false,
        path: normalized,
        reason: `指针失效：${readableFsError(error?.code, error?.message)}`,
        checkedAt: new Date().toISOString(),
      }
    }
  }

  function readEntries() {
    if (!existsSync(file)) return []
    const raw = readFileSync(file, 'utf8')
    const map = new Map()
    for (const [idx, line] of raw.split(/\r?\n/).entries()) {
      if (!line.trim()) continue
      let evt
      try {
        evt = JSON.parse(line)
      } catch {
        throw new Error(`藏库登记表第 ${idx + 1} 行损坏，请检查 ${file}`)
      }
      if (!evt?.id || !['register', 'update', 'remove'].includes(evt.op)) continue
      if (evt.op === 'remove') map.delete(evt.id)
      else {
        map.set(evt.id, {
          id: evt.id,
          name: evt.name,
          kind: evt.kind === 'folder' ? 'folder' : 'file',
          path: evt.path,
          tags: Array.isArray(evt.tags) ? [...new Set(evt.tags.map(String).map((t) => t.trim()).filter(Boolean))] : [],
          note: evt.note || undefined,
          createdAt: evt.createdAt,
          updatedAt: evt.updatedAt,
        })
      }
    }
    return [...map.values()]
  }

  function appendEvent(event) {
    mkdirSync(dir, { recursive: true })
    appendFileSync(file, `${JSON.stringify(event)}\n`, { encoding: 'utf8', mode: 0o600 })
  }

  function normalizeInput(input) {
    const rawPath = String(input?.path ?? '').trim()
    const check = validatePath(rawPath)
    if (!check.valid) throw new Error(check.reason)
    const name = String(input?.name ?? '').trim() || basename(check.path)
    if (!name || name.length > 200) throw new Error('名称不能为空且不超过 200 字')
    const tags = Array.isArray(input?.tags)
      ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))].slice(0, 30)
      : []
    return {
      path: check.path,
      kind: check.kind,
      name,
      tags,
      note: typeof input?.note === 'string' && input.note.trim() ? input.note.trim() : undefined,
      pointer: check,
    }
  }

  return {
    file,
    validatePath,
    list() {
      return readEntries().map((entry) => {
        const pointer = validatePath(entry.path)
        return {
          ...entry,
          valid: pointer.valid,
          kind: pointer.kind || entry.kind,
          verifiedAt: pointer.checkedAt,
          reason: pointer.reason,
        }
      })
    },
    register(input) {
      const value = normalizeInput(input)
      const now = new Date().toISOString()
      const entry = {
        id: `cang-${randomUUID().slice(0, 8)}`,
        name: value.name,
        kind: value.kind,
        path: value.path,
        tags: value.tags,
        note: value.note,
        createdAt: now,
        updatedAt: now,
      }
      appendEvent({ op: 'register', ...entry })
      return { ...entry, valid: true, verifiedAt: value.pointer.checkedAt }
    },
    update(id, input) {
      const prior = readEntries().find((e) => e.id === id)
      if (!prior) throw new Error('未找到该藏库记录')
      const value = normalizeInput(input)
      const entry = {
        ...prior,
        name: value.name,
        kind: value.kind,
        path: value.path,
        tags: value.tags,
        note: value.note,
        updatedAt: new Date().toISOString(),
      }
      appendEvent({ op: 'update', ...entry })
      return { ...entry, valid: true, verifiedAt: value.pointer.checkedAt }
    },
    remove(id) {
      const prior = readEntries().find((e) => e.id === id)
      if (!prior) throw new Error('未找到该藏库记录')
      appendEvent({ op: 'remove', id, updatedAt: new Date().toISOString() })
      return { removed: true }
    },
    /** 物理安全不变式：判定任意路径（含符号链接真实目标与父/子目录）是否命中藏库。 */
    isBlockedForAi(candidatePath) {
      if (!candidatePath) return false
      const safeCanon = (p) => {
        const abs = resolve(p)
        try { return existsSync(abs) ? realpathSync(abs) : abs } catch { return abs }
      }
      const targetRaw = resolve(candidatePath)
      const targetCanon = safeCanon(candidatePath)
      if (containsPath(dir, targetRaw) || containsPath(safeCanon(dir), targetCanon)) return true
      for (const entry of readEntries()) {
        const entryRaw = resolve(entry.path)
        const entryCanon = safeCanon(entry.path)
        if (
          containsPath(entryRaw, targetRaw) ||
          containsPath(entryCanon, targetCanon) ||
          containsPath(targetRaw, entryRaw) ||
          containsPath(targetCanon, entryCanon)
        ) {
          return true
        }
      }
      return false
    },
  }
}
