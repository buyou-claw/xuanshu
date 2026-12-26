/**
 * T05 · 谱仓储（Markdown，base/optional，原子写，_base 只读保护）。
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { randomUUID } from 'node:crypto'

export function puSlug(name) {
  const raw = String(name ?? '').trim()
  if (!raw || raw.toLowerCase() === '_base') {
    throw new Error('谱名无效（请勿使用保留名 _base 或空名称）')
  }
  const slug = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  if (!slug || slug.toLowerCase() === '_base' || slug.length > 80) {
    throw new Error('谱名无效（请勿使用保留名 _base 或空名称）')
  }
  return slug
}

function assertSafePuSlug(root, rawSlug, { allowBase = false } = {}) {
  const slug = String(rawSlug ?? '').trim()
  if (!slug || slug === '.' || slug === '..' || /[\\/%\0]/.test(slug)) {
    throw new Error('谱标识无效（拒绝越界路径）')
  }
  if (!allowBase && slug.toLowerCase() === '_base') {
    throw new Error('底座谱只读，不能修改或删除')
  }
  if (slug.toLowerCase() === '_base') {
    return '_base'
  }
  if (!/^[a-z0-9\p{L}-]+$/iu.test(slug)) {
    throw new Error('谱标识包含不支持的字符')
  }
  const absRoot = resolve(root)
  const target = resolve(absRoot, slug)
  const rel = relative(absRoot, target)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('谱标识越界，已拒绝操作')
  }
  return slug
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return []
  return [...new Set(tags.map((t) => String(t ?? '').trim()).filter(Boolean))].slice(0, 30)
}

function formatManifest({ title, level, source, description, tags = [], updatedAt }) {
  return [
    '---',
    'spec: pu/1',
    `name: ${JSON.stringify(title.trim())}`,
    `level: ${level}`,
    `tags: ${JSON.stringify(normalizeTags(tags))}`,
    `source: ${source}`,
    `updated_at: ${JSON.stringify(updatedAt)}`,
    '---',
    `# ${title.trim()}（概览）`,
    description.trim() || title.trim(),
    '',
  ].join('\n')
}

function parseFrontmatter(raw) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(raw)
  if (!match) return { meta: {}, rest: raw }
  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line)
    if (!kv) continue
    let val = kv[2].trim()
    if (val.startsWith('"')) {
      try { val = JSON.parse(val) } catch { /* keep raw */ }
    }
    meta[kv[1]] = val
  }
  return { meta, rest: match[2] }
}

export function createPuStore(dataDir) {
  const root = join(dataDir, 'pus')

  function readBySlug(rawSlug) {
    const slug = assertSafePuSlug(root, rawSlug, { allowBase: true })
    const dir = join(root, slug)
    const singleFile = `${dir}.md`
    const isSingle = !existsSync(dir) && existsSync(singleFile)
    const targetPath = isSingle ? singleFile : dir
    if (!existsSync(targetPath)) return null
    if (lstatSync(targetPath).isSymbolicLink()) throw new Error('谱不允许使用符号链接')

    const manifestPath = isSingle ? singleFile : join(dir, 'manifest.md')
    if (!existsSync(manifestPath)) return null
    const { meta, rest } = parseFrontmatter(readFileSync(manifestPath, 'utf8'))
    const description = rest.replace(/^#.*\r?\n/, '').trim()
    const bodyPath = join(dir, 'content.md')
    const summaryPath = join(dir, 'summary.md')
    const body = isSingle
      ? description
      : existsSync(bodyPath)
        ? readFileSync(bodyPath, 'utf8')
        : readdirSync(dir)
            .filter((f) => f.endsWith('.md') && !['manifest.md', 'summary.md'].includes(f))
            .map((f) => readFileSync(join(dir, f), 'utf8'))
            .join('\n\n')
    const summary = !isSingle && existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8').trim() : ''
    const title = String(meta.name || slug)
    const level = meta.level === 'base' ? 'base' : 'optional'
    const source = meta.source === 'sediment' ? '问事沉淀' : '用户维护'
    let tags = []
    if (typeof meta.tags === 'string' && meta.tags.trim().startsWith('[')) {
      try {
        const parsed = JSON.parse(meta.tags)
        tags = normalizeTags(parsed)
      } catch {
        tags = []
      }
    }
    return {
      slug,
      title,
      level,
      source,
      rawSource: meta.source || 'manual',
      tags,
      description,
      summary: summary || description.slice(0, 120),
      body,
      updatedAt: String(meta.updated_at || ''),
      charCount: body.length + summary.length,
      readonly: slug.toLowerCase() === '_base',
    }
  }

  function list({ level, query } = {}) {
    if (!existsSync(root)) return []
    const items = readdirSync(root, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.name.endsWith('.md')) && !e.name.startsWith('.') && !e.name.startsWith('_'))
      .map((e) => {
        const slug = e.isFile() ? e.name.slice(0, -3) : e.name
        try { return readBySlug(slug) } catch { return null }
      })
      .filter(Boolean)
      .filter((p) => (!level || level === 'all' || p.level === level))
      .filter((p) => {
        if (!query || !String(query).trim()) return true
        const q = String(query).trim().toLowerCase()
        return `${p.title} ${p.description} ${p.summary} ${p.body}`.toLowerCase().includes(q)
      })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    return items
  }

  function save(input, { confirmed = false, source } = {}) {
    if (confirmed !== true) throw new Error('写入谱必须经过人工确认')
    const title = String(input?.title ?? '').trim()
    if (!title) throw new Error('请填写谱名称')
    const level = input?.level === 'base' ? 'base' : 'optional'
    const description = String(input?.description ?? title).trim()
    const summary = String(input?.summary ?? description.slice(0, 120)).trim()
    const body = String(input?.body ?? '').trim() || `# ${title}\n\n${description}`
    const requestedSlug = input?.slug ? assertSafePuSlug(root, input.slug, { allowBase: false }) : null
    const slug = requestedSlug || puSlug(title)
    if (slug.toLowerCase() === '_base') throw new Error('底座谱只读，不能直接覆盖')

    mkdirSync(root, { recursive: true })
    const dest = join(root, slug)
    const staging = join(root, `.stage-${randomUUID()}`)
    const backup = join(root, `.old-${randomUUID()}`)
    const updatedAt = new Date().toISOString()

    mkdirSync(staging, { recursive: true })
    const replacing = existsSync(dest)
    const existing = replacing ? readBySlug(slug) : null
    const effectiveSource = source || existing?.rawSource || 'manual'
    const effectiveTags = Array.isArray(input?.tags) ? normalizeTags(input.tags) : existing?.tags ?? []
    try {
      writeFileSync(
        join(staging, 'manifest.md'),
        formatManifest({ title, level, source: effectiveSource, description, tags: effectiveTags, updatedAt }),
        'utf8',
      )
      writeFileSync(join(staging, 'content.md'), `${body}\n`, 'utf8')
      writeFileSync(join(staging, 'summary.md'), `${summary}\n`, 'utf8')
      if (replacing) renameSync(dest, backup)
      try {
        renameSync(staging, dest)
      } catch (err) {
        if (replacing) renameSync(backup, dest)
        throw err
      }
      if (replacing) rmSync(backup, { recursive: true, force: true })
    } catch (error) {
      rmSync(staging, { recursive: true, force: true })
      throw error
    }
    return readBySlug(slug)
  }

  function remove(rawSlug) {
    const slug = assertSafePuSlug(root, rawSlug, { allowBase: false })
    const dest = join(root, slug)
    const single = `${dest}.md`
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
    else if (existsSync(single)) rmSync(single, { force: true })
    else throw new Error('未找到该谱')
    return { removed: true }
  }

  function readBase() {
    return readBySlug('_base')
  }

  return { root, list, read: readBySlug, readBase, save, remove }
}
