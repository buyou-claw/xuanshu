/**
 * T07 · 扫描目录、事记账本（冻结 / 墓碑 / 恢复）与纯派生双段底稿生成。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import { callProviderChat, getDefaultProviderWithSecret } from './providers.mjs'

export function getExcludeRules(db) {
  try {
    const row = db.prepare('SELECT value FROM kv_settings WHERE key = ?').get('scan_exclude_rules')
    if (row !== undefined && row.value !== undefined && row.value !== null) return String(row.value)
  } catch { /* fallback */ }
  return 'node_modules\n.git\ndist\n.scratch\n*.log'
}

export function setExcludeRules(db, rules) {
  const val = String(rules ?? '').trim()
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO kv_settings (key, value, updated_at) VALUES ('scan_exclude_rules', ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(val, now)
  return val
}

function matchesExclude(name, patterns) {
  for (const raw of patterns) {
    const pat = raw.trim()
    if (!pat) continue
    if (pat.startsWith('*.')) {
      if (name.toLowerCase().endsWith(pat.slice(1).toLowerCase())) return true
    } else if (name.toLowerCase() === pat.toLowerCase()) {
      return true
    }
  }
  return false
}

export function listProjects(db) {
  return db
    .prepare('SELECT * FROM projects ORDER BY excluded ASC, created_at DESC')
    .all()
    .map((r) => {
      const count = db
        .prepare('SELECT COUNT(*) AS c FROM shiji_entries WHERE project_id = ? AND deleted_at IS NULL')
        .get(r.id).c
      return {
        id: r.id,
        name: r.name,
        path: r.path,
        kind: r.kind,
        excluded: r.excluded === 1,
        projectCount: count,
        lastScannedAt: r.last_scanned_at || '待扫描',
        status: existsSync(r.path) ? 'ready' : 'missing',
      }
    })
}

export function addProject(db, { name, path: projectPath, kind = 'workspace' }, { cangStore } = {}) {
  const cleanRaw = String(projectPath || '').trim()
  if (!cleanRaw) throw new Error('请填写目录路径')
  if (!isAbsolute(cleanRaw)) throw new Error('请填写完整的本地绝对目录路径')
  const normalized = resolve(cleanRaw)
  if (!existsSync(normalized)) throw new Error('目录不存在，请检查路径是否正确')
  let st
  try {
    st = statSync(normalized)
  } catch (err) {
    throw new Error(`无法读取该目录：${err instanceof Error ? err.message : String(err)}`)
  }
  if (!st.isDirectory()) throw new Error('扫描目录必须是文件夹，不能是单个文件')
  if (cangStore?.isBlockedForAi?.(normalized)) {
    throw new Error('该目录与藏库路径重叠（藏库永不进入 AI 上下文），拒绝加入扫描目录')
  }
  const cleanName = String(name || '').trim() || basename(normalized) || normalized
  const now = new Date().toISOString()
  const foldKey = process.platform === 'win32' ? normalized.toLowerCase() : normalized
  const existing = db
    .prepare('SELECT * FROM projects')
    .all()
    .find((r) => (process.platform === 'win32' ? resolve(r.path).toLowerCase() : resolve(r.path)) === foldKey)
  if (existing) return listProjects(db).find((p) => p.id === existing.id)
  const id = `proj-${randomUUID().slice(0, 8)}`
  db.prepare(
    'INSERT INTO projects (id, path, name, kind, excluded, created_at) VALUES (?, ?, ?, ?, 0, ?)',
  ).run(id, normalized, cleanName, kind, now)
  return listProjects(db).find((p) => p.id === id)
}

export function removeProject(db, id) {
  const today = new Date().toISOString().slice(0, 10)
  const now = new Date().toISOString()
  db.prepare(
    'UPDATE shiji_entries SET frozen_at = COALESCE(frozen_at, ?), updated_at = ? WHERE project_id = ? AND deleted_at IS NULL',
  ).run(today, now, id)
  db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  return { removed: true }
}

function isSafeRegularFile(filePath) {
  try {
    if (!existsSync(filePath)) return false
    const st = lstatSync(filePath)
    return !st.isSymbolicLink() && st.isFile()
  } catch {
    return false
  }
}

function readShortProjectNote(projectDir) {
  // 仅读 README 或 package.json 元信息，跳过符号链接，绝不读取源代码正文
  const pkgPath = join(projectDir, 'package.json')
  if (isSafeRegularFile(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      if (typeof pkg.description === 'string' && pkg.description.trim()) {
        return pkg.description.trim().slice(0, 140)
      }
    } catch { /* ignore */ }
  }
  for (const fname of ['README.md', 'readme.md', 'CONTEXT.md']) {
    const p = join(projectDir, fname)
    if (!isSafeRegularFile(p)) continue
    try {
      const lines = readFileSync(p, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && !l.startsWith('>'))
      if (lines[0]) return lines[0].slice(0, 140)
    } catch { /* ignore */ }
  }
  return '已登记的本地项目目录（未包含说明文档）。'
}

export function scanProjectsIntoShiji(db, { cangStore } = {}) {
  const projects = listProjects(db).filter((p) => !p.excluded)
  const excludePatterns = getExcludeRules(db).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
  const today = new Date().toISOString().slice(0, 10)
  const now = new Date().toISOString()

  const activeKeys = new Set()
  let scannedCount = 0

  for (const proj of projects) {
    if (cangStore?.isBlockedForAi?.(proj.path)) continue
    if (!existsSync(proj.path)) {
      db.prepare('UPDATE shiji_entries SET frozen_at = COALESCE(frozen_at, ?), updated_at = ? WHERE project_id = ? AND deleted_at IS NULL').run(
        today,
        now,
        proj.id,
      )
      continue
    }

    // 检查是单项目还是多子项目根目录
    const looksLikeProject =
      existsSync(join(proj.path, 'package.json')) ||
      existsSync(join(proj.path, 'README.md')) ||
      existsSync(join(proj.path, '.git'))

    const discovered = looksLikeProject
      ? [{ name: proj.name, path: proj.path }]
      : readdirSync(proj.path, { withFileTypes: true })
          .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !matchesExclude(e.name, excludePatterns))
          .slice(0, 20)
          .map((e) => ({ name: e.name, path: join(proj.path, e.name) }))

    for (const d of discovered) {
      if (cangStore?.isBlockedForAi?.(d.path)) continue
      activeKeys.add(`${proj.id}::${d.name}`)
      scannedCount += 1
      const existing =
        db.prepare('SELECT * FROM shiji_entries WHERE project_id = ? AND project_name = ?').get(proj.id, d.name) ||
        db.prepare('SELECT * FROM shiji_entries WHERE (project_id IS NULL OR project_id NOT IN (SELECT id FROM projects)) AND project_name = ?').get(d.name)
      // 墓碑规则：用户手动删除过（deleted_at 非空）绝不自动重生
      if (existing && existing.deleted_at) continue

      const summary = readShortProjectNote(d.path)
      let evidenceCount = 1
      try {
        evidenceCount = readdirSync(d.path).filter((n) => !n.startsWith('.')).length
      } catch { /* ignore */ }

      if (existing) {
        db.prepare(`
          UPDATE shiji_entries
          SET project_id = ?, summary = ?, last_active_at = ?, evidence_count = ?, frozen_at = NULL, updated_at = ?
          WHERE id = ?
        `).run(proj.id, summary, today, evidenceCount, now, existing.id)
      } else {
        let firstSeen = today
        try { firstSeen = statSync(d.path).birthtime.toISOString().slice(0, 10) } catch { /* ignore */ }
        db.prepare(`
          INSERT INTO shiji_entries
            (id, project_id, project_name, summary, first_seen_at, last_active_at, evidence_count, frozen_at, deleted_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)
        `).run(`sj-${randomUUID().slice(0, 8)}`, proj.id, d.name, summary, firstSeen, today, evidenceCount, now, now)
      }
    }

    db.prepare('UPDATE projects SET last_scanned_at = ? WHERE id = ?').run(now, proj.id)
  }

  // 目录已移除的活跃事记标记冻结（不删除）
  const allActive = db.prepare('SELECT id, project_id, project_name FROM shiji_entries WHERE deleted_at IS NULL AND frozen_at IS NULL').all()
  for (const row of allActive) {
    if (projects.length > 0 && !activeKeys.has(`${row.project_id}::${row.project_name}`)) {
      db.prepare('UPDATE shiji_entries SET frozen_at = ?, updated_at = ? WHERE id = ?').run(today, now, row.id)
    }
  }

  return { scannedCount, entries: listShiji(db) }
}

export function listShiji(db) {
  return db
    .prepare('SELECT * FROM shiji_entries ORDER BY deleted_at IS NOT NULL ASC, last_active_at DESC')
    .all()
    .map((r) => ({
      id: r.id,
      projectName: r.project_name,
      summary: r.summary,
      firstSeen: r.first_seen_at,
      lastActive: r.last_active_at,
      evidenceCount: r.evidence_count,
      frozen: Boolean(r.frozen_at),
      deleted: Boolean(r.deleted_at),
      deletedAt: r.deleted_at || undefined,
    }))
}

export function deleteShiji(db, id) {
  const today = new Date().toISOString().slice(0, 10)
  db.prepare('UPDATE shiji_entries SET deleted_at = ?, updated_at = ? WHERE id = ?').run(today, new Date().toISOString(), id)
  return { deleted: true }
}

export function restoreShiji(db, id) {
  db.prepare('UPDATE shiji_entries SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), id)
  return { restored: true }
}

export function readDigao(dataDir) {
  const mdFile = join(dataDir, 'digao', 'digao.md')
  const jsonFile = join(dataDir, 'digao', 'digao.json')
  if (!existsSync(jsonFile)) {
    return {
      updatedAt: null,
      aiUsed: false,
      note: '尚未生成底稿，点击「刷新底稿」即可按现有谱与事记生成。',
      segments: [],
      rawMarkdown: existsSync(mdFile) ? readFileSync(mdFile, 'utf8') : '# 底稿\n\n（暂无材料，请先创建基础级谱或添加扫描目录）\n',
    }
  }
  try {
    return JSON.parse(readFileSync(jsonFile, 'utf8'))
  } catch {
    return { updatedAt: null, aiUsed: false, note: '底稿缓存损坏，请刷新。', segments: [], rawMarkdown: '' }
  }
}

export async function refreshDigao({ db, dataDir, puStore, recipeList = [], useAi = true }) {
  const basePus = puStore.list({ level: 'base' })
  const activeShiji = listShiji(db).filter((e) => !e.deleted)
  const projects = listProjects(db).filter((p) => !p.excluded)
  const exportedRecipes = recipeList.filter((r) => r.status === 'exported')
  const updatedAt = new Date().toISOString()
  const segments = []

  if (basePus.length > 0) {
    segments.push({
      id: 'dg-pu',
      section: 'recent',
      source: '谱',
      sourceLabel: basePus.map((p) => p.title).join(' · '),
      sourceHref: '/archive/pu',
      text: basePus.map((p) => `【${p.title}】${p.summary}`).join(' '),
      updatedAt,
    })
  }
  if (projects.length > 0) {
    segments.push({
      id: 'dg-ws',
      section: 'recent',
      source: '工作区',
      sourceLabel: projects.map((p) => p.name).join(' · '),
      sourceHref: '/settings/scan',
      text: `当前登记了 ${projects.length} 个本地工作区目录（${projects.map((p) => p.name).join('、')}）。`,
      updatedAt,
    })
  }
  if (exportedRecipes.length > 0) {
    segments.push({
      id: 'dg-wf',
      section: 'recent',
      source: '工作流',
      sourceLabel: exportedRecipes.map((r) => r.name).join(' · '),
      sourceHref: '/workshop',
      text: `已导出 ${exportedRecipes.length} 个可挂载配方：${exportedRecipes.map((r) => r.name).join('、')}。`,
      updatedAt,
    })
  }
  if (activeShiji.length > 0) {
    segments.push({
      id: 'dg-shiji',
      section: 'past',
      source: '事记',
      sourceLabel: `${activeShiji.length} 条活跃事记（含 ${activeShiji.filter((e) => e.frozen).length} 条已冻结）`,
      sourceHref: '/archive/shiji',
      text: activeShiji
        .slice(0, 8)
        .map((e) => `${e.projectName}（${e.firstSeen}～${e.lastActive}${e.frozen ? ' · 已冻结' : ''}）：${e.summary}`)
        .join('；'),
      updatedAt,
    })
  }

  let aiUsed = false
  let note = segments.length === 0 ? '当前暂无基础级谱与事记材料，仅保留规则骨架。' : '已按最新谱、工作区、配方与事记汇总生成。'

  if (useAi && segments.length > 0) {
    const provider = getDefaultProviderWithSecret(db, dataDir)
    if (provider) {
      try {
        const res = await callProviderChat({
          provider,
          systemPrompt: '你是个人底稿提炼助手。请基于提供的事实材料，输出一段 80 字以内、朴实客观的「最近在做什么」总结，不编造、不加套话。',
          messages: [{ role: 'user', content: segments.map((s) => `[${s.source}] ${s.text}`).join('\n') }],
          stream: false,
          timeoutMs: 25_000,
          maxTokens: 1024,
          sessionId: `digao-${updatedAt.slice(0, 10)}`,
        })
        if (res.text.trim()) {
          segments.unshift({
            id: 'dg-ai-lead',
            section: 'recent',
            source: '谱',
            sourceLabel: '提炼总述',
            sourceHref: '/archive/pu',
            text: res.text.trim(),
            updatedAt,
          })
          aiUsed = true
          note = '已完成 AI 摘要提炼。'
        }
      } catch (err) {
        note = `AI 提炼未成功（${err instanceof Error ? err.message : String(err)}），已如实保留规则骨架。`
      }
    } else {
      note = '尚未配置 AI 模型，已如实保留规则骨架。'
    }
  }

  const recentLines = segments.filter((s) => s.section === 'recent').map((s) => `- [来源：${s.source}] ${s.text}`)
  const pastLines = segments.filter((s) => s.section === 'past').map((s) => `- [来源：${s.source}] ${s.text}`)
  const rawMarkdown = [
    `# 底稿（纯派生 · 自动生成于 ${updatedAt}）`,
    '',
    `> ${note}`,
    '',
    '## 最近在做什么',
    ...(recentLines.length ? recentLines : ['- （暂无材料）']),
    '',
    '## 曾经做过什么',
    ...(pastLines.length ? pastLines : ['- （暂无事记）']),
    '',
  ].join('\n')

  const result = { updatedAt, aiUsed, note, segments, rawMarkdown }
  writeFileAtomic(join(dataDir, 'digao', 'digao.md'), rawMarkdown)
  writeFileAtomic(join(dataDir, 'digao', 'digao.json'), `${JSON.stringify(result, null, 2)}\n`)
  return result
}
