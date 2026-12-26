/**
 * v1.1 T05 · 轻量「随记」存储与检索模块（SQLite Schema v5 `suiji_entries`）。
 *
 * 领域边界（ADR-0013 / ADR-0019）：
 *   - 与自动扫描项目的 `shiji_entries`、人维护的 `pu`、纯派生的 `digao` 彻底隔离；
 *   - 默认归属主视角 `self`，所有查询严格按 `profile_id` 作用域过滤，绝不串台；
 *   - 追加写入用 UUID 标识，删除一律为可审计软删（写入 `deleted_at` + 更新 `updated_at`）。
 */
import { randomUUID } from 'node:crypto'
import { PROFILE_ID_RE } from './bazi.mjs'

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MAX_TAGS = 30
const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500

export class SuijiError extends Error {
  /**
   * @param {{ code: string, message: string }} options
   */
  constructor({ code, message }) {
    super(message)
    this.name = 'SuijiError'
    this.code = code
  }
}

export function formatLocalDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) {
    throw new SuijiError({ code: 'INVALID_DATE', message: '随记时间戳无效。' })
  }
  const y = String(d.getFullYear()).padStart(4, '0')
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function assertValidProfileId(profileId = 'self') {
  if (typeof profileId !== 'string') {
    throw new SuijiError({ code: 'INVALID_PROFILE_ID', message: 'profileId 必须是有效的档案标识字符串。' })
  }
  const clean = profileId.trim()
  if (!clean || !PROFILE_ID_RE.test(clean)) {
    throw new SuijiError({
      code: 'INVALID_PROFILE_ID',
      message: `无效的档案标识：${profileId || '(空)'}。`,
    })
  }
  return clean
}

export function assertValidEntryDate(raw, fieldName = 'entryDate') {
  if (typeof raw !== 'string') {
    throw new SuijiError({ code: 'INVALID_DATE', message: `${fieldName} 必须是 YYYY-MM-DD 格式。` })
  }
  const value = raw.trim()
  const match = ISO_DATE_RE.exec(value)
  if (!match) {
    throw new SuijiError({ code: 'INVALID_DATE', message: `${fieldName} 必须是 YYYY-MM-DD 格式。` })
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new SuijiError({ code: 'INVALID_DATE', message: `${fieldName} 不是有效的日历日期：${value}` })
  }
  return value
}

export function normalizeSuijiTags(tags) {
  if (tags === undefined || tags === null) return []
  if (!Array.isArray(tags)) {
    throw new SuijiError({ code: 'INVALID_TAGS', message: 'tags 必须为字符串数组。' })
  }
  const seen = new Set()
  const out = []
  for (const item of tags) {
    if (typeof item !== 'string') continue
    const clean = item.trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= MAX_TAGS) break
  }
  return out
}

function normalizeLimit(limit) {
  if (limit === undefined || limit === null || limit === '') return DEFAULT_LIMIT
  const n = Number(limit)
  if (!Number.isInteger(n) || n < 1) {
    throw new SuijiError({ code: 'INVALID_LIMIT', message: 'limit 必须是大于 0 的整数。' })
  }
  return Math.min(n, MAX_LIMIT)
}

function toIsoTimestamp(value) {
  const d = value instanceof Date ? value : new Date(value ?? Date.now())
  if (Number.isNaN(d.getTime())) {
    throw new SuijiError({ code: 'INVALID_DATE', message: '随记时间戳无效。' })
  }
  return d.toISOString()
}

function escapeLikePattern(text) {
  return text.replace(/[\\%_]/g, '\\$&')
}

function mapSuijiRow(row) {
  let tags = []
  try {
    const parsed = JSON.parse(row.tags_json || '[]')
    if (Array.isArray(parsed)) tags = parsed.filter((t) => typeof t === 'string')
  } catch {
    tags = []
  }
  return {
    id: row.id,
    profileId: row.profile_id,
    entryDate: row.entry_date,
    content: row.content,
    tags,
    source: row.source,
    deleted: Boolean(row.deleted_at),
    deletedAt: row.deleted_at || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/**
 * 纯追加一条随记记录（Tier 1 免确认直写；不触碰 shiji_entries / pu / digao）。
 */
export function addSuijiEntry(
  db,
  { content, entryDate, tags = [], profileId = 'self', source = 'agent', now = new Date() } = {},
) {
  if (typeof content !== 'string' || !content.trim()) {
    throw new SuijiError({ code: 'INVALID_CONTENT', message: '随记内容不能为空。' })
  }
  const cleanContent = content.trim()
  const cleanProfileId = assertValidProfileId(profileId)
  const cleanDate = entryDate !== undefined && entryDate !== null && String(entryDate).trim() !== ''
    ? assertValidEntryDate(String(entryDate), 'entryDate')
    : formatLocalDate(now)
  const cleanTags = normalizeSuijiTags(tags)
  const cleanSource = typeof source === 'string' && source.trim() ? source.trim() : 'agent'
  const timestamp = toIsoTimestamp(now)
  const id = `suiji-${randomUUID()}`

  db.prepare(`
    INSERT INTO suiji_entries
      (id, profile_id, entry_date, content, tags_json, source, deleted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    id,
    cleanProfileId,
    cleanDate,
    cleanContent,
    JSON.stringify(cleanTags),
    cleanSource,
    timestamp,
    timestamp,
  )

  return getSuijiEntry(db, id)
}

/**
 * 读取单条随记（包含已软删记录；不存在返回 null）。
 */
export function getSuijiEntry(db, id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new SuijiError({ code: 'INVALID_ID', message: '随记 id 不能为空。' })
  }
  const row = db.prepare('SELECT * FROM suiji_entries WHERE id = ?').get(id.trim())
  return row ? mapSuijiRow(row) : null
}

/**
 * 严格按 profileId 作用域查询或搜索随记列表。
 */
export function listSuijiEntries(
  db,
  {
    profileId = 'self',
    fromDate,
    toDate,
    tag,
    query,
    includeDeleted = false,
    limit = DEFAULT_LIMIT,
  } = {},
) {
  const cleanProfileId = assertValidProfileId(profileId)
  const cleanLimit = normalizeLimit(limit)
  const clauses = ['profile_id = ?']
  const params = [cleanProfileId]

  if (!includeDeleted) {
    clauses.push('deleted_at IS NULL')
  }
  if (fromDate !== undefined && fromDate !== null && String(fromDate).trim() !== '') {
    clauses.push('entry_date >= ?')
    params.push(assertValidEntryDate(String(fromDate), 'fromDate'))
  }
  if (toDate !== undefined && toDate !== null && String(toDate).trim() !== '') {
    clauses.push('entry_date <= ?')
    params.push(assertValidEntryDate(String(toDate), 'toDate'))
  }
  if (tag !== undefined && tag !== null && String(tag).trim() !== '') {
    clauses.push('EXISTS (SELECT 1 FROM json_each(tags_json) WHERE value = ?)')
    params.push(String(tag).trim())
  }
  if (query !== undefined && query !== null && String(query).trim() !== '') {
    const pattern = `%${escapeLikePattern(String(query).trim().toLowerCase())}%`
    clauses.push(
      "(LOWER(content) LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM json_each(tags_json) WHERE LOWER(value) LIKE ? ESCAPE '\\'))",
    )
    params.push(pattern, pattern)
  }

  params.push(cleanLimit)
  const rows = db
    .prepare(`
      SELECT *
      FROM suiji_entries
      WHERE ${clauses.join(' AND ')}
      ORDER BY entry_date DESC, created_at DESC, id DESC
      LIMIT ?
    `)
    .all(...params)

  return rows.map(mapSuijiRow)
}

/**
 * 软删一条随记（写入 deleted_at 与 updated_at；缺失或重复删除抛明确错误）。
 */
export function deleteSuijiEntry(db, id, { now = new Date() } = {}) {
  const existing = getSuijiEntry(db, id)
  if (!existing) {
    throw new SuijiError({ code: 'NOT_FOUND', message: `未找到随记：${String(id ?? '').trim()}` })
  }
  if (existing.deleted) {
    throw new SuijiError({ code: 'ALREADY_DELETED', message: `随记「${existing.id}」已删除，无需重复删除。` })
  }
  const timestamp = toIsoTimestamp(now)
  db.prepare(`
    UPDATE suiji_entries
    SET deleted_at = ?, updated_at = ?
    WHERE id = ? AND deleted_at IS NULL
  `).run(timestamp, timestamp, existing.id)
  return { deleted: true, entry: getSuijiEntry(db, existing.id) }
}
