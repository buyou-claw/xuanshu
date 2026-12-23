/**
 * T08 · 临时挂载与预算分层裁剪披露（只读已登记项目与已导出配方，严禁混入谱或藏库）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listProjects } from './shiji-digao.mjs'

export const DEFAULT_MOUNT_BUDGET = 8000

function safeReadSnippet(filePath, cangStore, maxRead = 12_000) {
  if (!existsSync(filePath)) return ''
  if (cangStore?.isBlockedForAi?.(filePath)) return ''
  try {
    return readFileSync(filePath, 'utf8').slice(0, maxRead)
  } catch {
    return ''
  }
}

export function buildMountItem({ id, name, kind, path, rawLayers, budget }) {
  const effectiveBudget = Math.max(500, budget || DEFAULT_MOUNT_BUDGET)
  let remaining = effectiveBudget
  const layers = []
  let totalChars = 0
  let keptChars = 0
  const keptTexts = []

  for (const layer of rawLayers) {
    const text = String(layer.text || '').trim()
    if (!text) {
      layers.push({ name: layer.name, status: 'empty', originalChars: 0, keptChars: 0, reason: layer.emptyReason || '目录中未找到对应说明文档' })
      continue
    }
    const orig = text.length
    totalChars += orig
    if (remaining <= 0) {
      layers.push({ name: layer.name, status: 'dropped', originalChars: orig, keptChars: 0, reason: '超出本轮挂载预算上限' })
      continue
    }
    if (orig <= remaining) {
      remaining -= orig
      keptChars += orig
      keptTexts.push(`### ${layer.name}\n${text}`)
      layers.push({ name: layer.name, status: 'kept', originalChars: orig, keptChars: orig })
    } else {
      const slice = text.slice(0, remaining)
      keptChars += slice.length
      keptTexts.push(`### ${layer.name}（已裁剪）\n${slice}`)
      layers.push({ name: layer.name, status: 'trimmed', originalChars: orig, keptChars: slice.length, reason: `按预算裁剪 ${orig}→${slice.length} 字` })
      remaining = 0
    }
  }

  return {
    id,
    name,
    kind,
    path,
    totalChars,
    keptChars,
    budgetShare: effectiveBudget,
    summary: kind === '配方' ? '已导出可复用配方（SKILL.md）' : '已登记外部工作区说明与术语摘录',
    layers,
    assembledText: keptTexts.join('\n\n'),
  }
}

export function listAvailableMounts({ db, recipeStore, cangStore, budget = DEFAULT_MOUNT_BUDGET }) {
  const items = []
  const projects = listProjects(db).filter((p) => !p.excluded)
  for (const proj of projects) {
    if (cangStore?.isBlockedForAi(proj.path)) continue
    const readme = safeReadSnippet(join(proj.path, 'README.md'), cangStore)
    const context = safeReadSnippet(join(proj.path, 'CONTEXT.md'), cangStore)
    const pkgRaw = safeReadSnippet(join(proj.path, 'package.json'), cangStore, 1500)
    items.push(
      buildMountItem({
        id: `mnt-proj-${proj.id}`,
        name: proj.name,
        kind: '工作区',
        path: proj.path,
        budget,
        rawLayers: [
          { name: '项目说明 (README.md)', text: readme, emptyReason: '未找到 README.md' },
          { name: '领域术语 (CONTEXT.md)', text: context, emptyReason: '未找到 CONTEXT.md' },
          { name: '项目配置摘要 (package.json)', text: pkgRaw, emptyReason: '未找到 package.json' },
        ],
      }),
    )
  }

  const exportedRecipes = recipeStore.listExportedForMount()
  for (const r of exportedRecipes) {
    if (cangStore?.isBlockedForAi(r.path)) continue
    items.push(
      buildMountItem({
        id: r.id,
        name: r.name,
        kind: '配方',
        path: r.path,
        budget,
        rawLayers: [{ name: '配方步骤与判据', text: r.content, emptyReason: '配方正文为空' }],
      }),
    )
  }
  return items
}
