/**
 * T13 · 轻量工作流配方（工坊 · 配方）存储与导出至 `<dataDir>/skills/<slug>/SKILL.md`。
 * 纪律：是否跑通永远由人判定；只有点击导出才写入 skills 目录，随后立即可在问事挂载。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'

function slugifyRecipe(name) {
  const s = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
  return s || `recipe-${randomUUID().slice(0, 6)}`
}

export function createRecipeStore(dataDir) {
  const skillsRoot = join(dataDir, 'skills')
  const draftsRoot = join(skillsRoot, '_drafts')

  function readDrafts() {
    if (!existsSync(draftsRoot)) return []
    return readdirSync(draftsRoot)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        try { return JSON.parse(readFileSync(join(draftsRoot, f), 'utf8')) } catch { return null }
      })
      .filter(Boolean)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
  }

  function hydrateDraft(draft) {
    if (!draft) return null
    let exportedDirty = false
    if (draft.status === 'exported' && draft.exportedPath) {
      if (!existsSync(draft.exportedPath)) {
        exportedDirty = true
      } else {
        try {
          const onDisk = readFileSync(draft.exportedPath, 'utf8').trim()
          exportedDirty = onDisk !== String(draft.skillMarkdown || '').trim()
        } catch {
          exportedDirty = true
        }
      }
    }
    return { ...draft, exportedDirty }
  }

  function list() {
    return readDrafts().map(hydrateDraft)
  }

  function saveDraft(recipe) {
    mkdirSync(draftsRoot, { recursive: true })
    const now = new Date().toISOString()
    const id = recipe.id || `rec-${randomUUID().slice(0, 8)}`
    const next = {
      id,
      name: String(recipe.name || '新工作流配方').trim(),
      summary: String(recipe.summary || '可复用配方草稿，确认跑通后导出至本地 skills 目录。').trim(),
      stepCount: Number(recipe.stepCount || 3),
      usesMcp: Boolean(recipe.usesMcp),
      status: recipe.status === 'exported' ? 'exported' : 'draft',
      updatedAt: now,
      skillMarkdown: String(recipe.skillMarkdown || `---\nname: ${slugifyRecipe(recipe.name)}\ndescription: ${recipe.name}\n---\n\n# ${recipe.name}\n\n1. 明确输入目标。\n2. 按步骤梳理。\n3. 交回人工拍板。\n`),
      messages: Array.isArray(recipe.messages) ? recipe.messages : [],
      exportedPath: recipe.exportedPath,
      exportedSlug: recipe.exportedSlug,
    }
    writeFileAtomic(join(draftsRoot, `${id}.json`), `${JSON.stringify(next, null, 2)}\n`)
    return next
  }

  function exportRecipe(id) {
    const drafts = readDrafts()
    const existing = drafts.find((r) => r.id === id)
    if (!existing) throw new Error('未找到该配方草稿')
    const baseSlug = slugifyRecipe(existing.name)
    const collided = drafts.find(
      (d) => d.id !== id && d.status === 'exported' && slugifyRecipe(d.name) === baseSlug,
    )
    const folderSlug = existing.exportedSlug || (collided ? `${baseSlug}-${id.slice(-4)}` : baseSlug)
    const exportedPath = join(skillsRoot, folderSlug, 'SKILL.md')
    writeFileAtomic(exportedPath, existing.skillMarkdown.endsWith('\n') ? existing.skillMarkdown : `${existing.skillMarkdown}\n`)
    return hydrateDraft(saveDraft({ ...existing, status: 'exported', exportedPath, exportedSlug: folderSlug }))
  }

  function listExportedForMount() {
    if (!existsSync(skillsRoot)) return []
    const nameBySlug = new Map()
    for (const d of readDrafts()) {
      nameBySlug.set(d.exportedSlug || slugifyRecipe(d.name), d.name)
    }
    return readdirSync(skillsRoot, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('_') && !e.name.startsWith('.'))
      .map((e) => {
        const skillPath = join(skillsRoot, e.name, 'SKILL.md')
        if (!existsSync(skillPath)) return null
        const content = readFileSync(skillPath, 'utf8')
        return {
          id: `mnt-recipe-${e.name}`,
          name: nameBySlug.get(e.name) || e.name,
          kind: '配方',
          path: skillPath,
          content,
        }
      })
      .filter(Boolean)
  }

  return { skillsRoot, list, saveDraft, exportRecipe, listExportedForMount }
}
