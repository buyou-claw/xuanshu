/**
 * T10 · 沉淀闭环（生成结构化更新草稿 + diff 预览 + 人工确认后原子写谱）。
 */
import { randomUUID } from 'node:crypto'
import { callProviderChat, getDefaultProviderWithSecret } from './providers.mjs'
import { buildLlmHistory, getSessionDetail } from './consult.mjs'

export function createSedimentDraft({ db, puStore, sessionId, targetSlug, addition, aiUsed = false }) {
  const pu = puStore.read(targetSlug)
  if (!pu || pu.readonly) throw new Error('请选择一份可写的用户谱')
  const cleanAddition = String(addition || '').trim()
  if (!cleanAddition) throw new Error('沉淀新增内容不能为空')

  const nextBody = `${pu.body.trim()}\n\n${cleanAddition}`
  const diffLines = [
    { type: 'context', text: `目标谱：${pu.title}` },
    ...cleanAddition.split(/\r?\n/).map((line) => ({ type: 'add', text: line })),
  ]

  const draftId = `sed-${randomUUID().slice(0, 8)}`
  const summary = {
    targetSlug: pu.slug,
    targetTitle: pu.title,
    baseUpdatedAt: pu.updatedAt || '',
    aiUsed: Boolean(aiUsed),
    addedSections: 1,
    replacedLines: 0,
    unchangedSections: Math.max(1, pu.body.split(/^##\s+/m).length - 1),
    beforeChars: pu.charCount,
    afterChars: nextBody.length + pu.summary.length,
    addition: cleanAddition,
    nextBody,
    diffLines,
  }

  db.prepare(`
    INSERT INTO sediment_drafts (id, session_id, target_pu_slug, summary_json, diff_text, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(draftId, sessionId, pu.slug, JSON.stringify(summary), cleanAddition, new Date().toISOString())

  return { draftId, ...summary }
}

export async function planSediment({ db, dataDir, puStore, sessionId, targetSlug, signal }) {
  const session = getSessionDetail(db, sessionId)
  if (!session) throw new Error('未找到问事会话')
  const pu = puStore.read(targetSlug)
  if (!pu || pu.readonly) throw new Error('请选择一份可写的用户谱')

  const cleanHistory = buildLlmHistory(session, 8)
  const transcript = cleanHistory
    .map((m) => `${m.role === 'user' ? '用户' : '玄枢'}：${m.content.slice(0, 600)}`)
    .join('\n')

  let addition = `## 问事沉淀（${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })} · ${session.title}）\n\n` +
    (cleanHistory.filter((m) => m.role === 'assistant').pop()?.content.slice(0, 260) || transcript.slice(0, 260))

  let aiUsed = false
  const provider = getDefaultProviderWithSecret(db, dataDir)
  if (provider) {
    try {
      const res = await callProviderChat({
        provider,
        systemPrompt: '请从以下问事记录中提炼 2-4 条适合长期沉淀到个人谱的简洁 Markdown 要点（只输出新增段落本身，不加寒暄）。',
        messages: [{ role: 'user', content: `目标谱：${pu.title}\n\n${transcript}` }],
        stream: false,
        timeoutMs: 45_000,
        maxTokens: 2048,
        signal,
        sessionId: `sediment-${sessionId}`,
      })
      if (res.text.trim()) {
        addition = `## 问事沉淀（${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })}）\n\n${res.text.trim()}`
        aiUsed = true
      }
    } catch {
      if (signal?.aborted) {
        const err = new Error('已取消生成变更预览')
        err.name = 'AbortError'
        throw err
      }
      /* 回落确定性摘录 */
    }
  }
  if (signal?.aborted) {
    const err = new Error('已取消生成变更预览')
    err.name = 'AbortError'
    throw err
  }

  return createSedimentDraft({ db, puStore, sessionId, targetSlug, addition, aiUsed })
}

export function commitSediment({ db, puStore, draftId, confirmed }) {
  if (confirmed !== true) throw new Error('写入谱必须由人工显式确认')
  const row = db.prepare('SELECT * FROM sediment_drafts WHERE id = ?').get(draftId)
  if (!row) throw new Error('未找到沉淀草稿')
  if (row.status === 'committed') throw new Error('该草稿已写入，请勿重复提交')

  const summary = JSON.parse(row.summary_json)
  const pu = puStore.read(row.target_pu_slug)
  if (!pu || pu.readonly) throw new Error('目标谱不存在或为只读底座')
  if (summary.baseUpdatedAt && pu.updatedAt && summary.baseUpdatedAt !== pu.updatedAt) {
    throw new Error('目标谱在预览后已被修改，请重新生成变更预览后再确认写入。')
  }

  const saved = puStore.save(
    {
      slug: pu.slug,
      title: pu.title,
      level: pu.level,
      description: pu.description,
      summary: pu.summary,
      body: summary.nextBody,
    },
    { confirmed: true, source: 'sediment' },
  )

  db.prepare("UPDATE sediment_drafts SET status = 'committed', committed_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    draftId,
  )

  return { ok: true, pu: saved }
}
