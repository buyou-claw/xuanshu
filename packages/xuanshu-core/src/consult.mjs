/**
 * T06 · 问事会话存储、全文检索与显式上下文装配（绝不把依据伪装成用户消息）。
 */
import { randomUUID } from 'node:crypto'
import { readBaziProfile, readBaziSnapshot } from './bazi.mjs'
import { formatToolEvidenceForHistory } from './horosa-tools.mjs'
import { formatHecanEvidenceForHistory, unwrapTurnToolsEnvelope } from './hecan.mjs'
import { readDigao } from './shiji-digao.mjs'
import { listAvailableMounts, DEFAULT_MOUNT_BUDGET } from './mounts.mjs'
import { formatSynastryContextMarkdown, normalizeSynastrySnapshot } from './synastry.mjs'

function safeJsonParse(raw, fallback) {
  try { return JSON.parse(raw) } catch { return fallback }
}

function dayGroupLabel(iso) {
  const d = new Date(iso)
  const now = new Date()
  const dayStr = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  const target = dayStr(d)
  const today = dayStr(now)
  const yest = dayStr(new Date(now.getTime() - 86_400_000))
  if (target === today) return '今天'
  if (target === yest) return '昨天'
  return '更早'
}

export function formatTimeLabel(iso) {
  const d = new Date(iso)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const grp = dayGroupLabel(iso)
  if (grp === '今天') return `今天 ${hh}:${mm}`
  if (grp === '昨天') return `昨天 ${hh}:${mm}`
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hh}:${mm}`
}

export function listSessions(db, query = '') {
  const q = String(query || '').trim()
  let rows
  if (!q) {
    rows = db.prepare('SELECT * FROM sessions ORDER BY updated_at DESC').all()
  } else {
    const escapedLike = q.replace(/[\\%_]/g, '\\$&')
    const like = `%${escapedLike}%`
    const ftsIds = new Set()
    // 尝试 FTS5 检索正文（对英文/空格分词极快），再与 LIKE 合并兼容中文子串
    try {
      const ftsQuery = q.replace(/["'*]/g, ' ').trim()
      if (ftsQuery.length >= 2) {
        const matched = db
          .prepare('SELECT DISTINCT m.session_id FROM messages_fts f JOIN messages m ON m.rowid = f.rowid WHERE messages_fts MATCH ?')
          .all(`"${ftsQuery}"`)
        for (const r of matched) ftsIds.add(r.session_id)
      }
    } catch { /* fallback to LIKE */ }

    const likeRows = db
      .prepare(`
        SELECT DISTINCT s.*
        FROM sessions s
        LEFT JOIN messages m ON m.session_id = s.id
        WHERE s.title LIKE ? ESCAPE '\\' OR m.content LIKE ? ESCAPE '\\'
        ORDER BY s.updated_at DESC
      `)
      .all(like, like)
    const seen = new Set(likeRows.map((r) => r.id))
    for (const id of ftsIds) {
      if (seen.has(id)) continue
      const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
      if (row) likeRows.push(row)
    }
    rows = likeRows.sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''))
  }

  return rows.map((row) => {
    const msgCount = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE session_id = ?').get(row.id).c
    return {
      id: row.id,
      title: row.title,
      group: dayGroupLabel(row.updated_at),
      updatedAt: formatTimeLabel(row.updated_at),
      unread: row.unread === 1,
      checkedPus: safeJsonParse(row.checked_pus_json, []),
      mountedIds: safeJsonParse(row.mounted_items_json, []),
      hasSynastry: Boolean(row.synastry_json),
      turnCount: Math.ceil(msgCount / 2),
      createdAt: row.created_at,
    }
  })
}

export function createSession(db, { title = '新问事', checkedPus = [], mountedIds = [], synastry = null } = {}) {
  const now = new Date().toISOString()
  const id = `sess-${randomUUID().slice(0, 8)}`
  const normalizedSynastry = synastry ? normalizeSynastrySnapshot(synastry) : null
  const rawTitle = String(title || '').trim()
  const finalTitle =
    rawTitle && rawTitle !== '新问事'
      ? rawTitle
      : normalizedSynastry
        ? `合盘：${normalizedSynastry.participants.map((p) => p.label).join(' × ')}`
        : '新问事'
  db.prepare(`
    INSERT INTO sessions (id, kind, title, checked_pus_json, mounted_items_json, synastry_json, unread, archived, created_at, updated_at)
    VALUES (?, 'consult', ?, ?, ?, ?, 0, 0, ?, ?)
  `).run(
    id,
    finalTitle,
    JSON.stringify(checkedPus),
    JSON.stringify(mountedIds),
    normalizedSynastry ? JSON.stringify(normalizedSynastry) : null,
    now,
    now,
  )
  return getSessionDetail(db, id)
}

export function updateSessionSelections(db, sessionId, { checkedPus, mountedIds, title }) {
  const existing = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
  if (!existing) throw new Error('未找到该问事会话')
  const now = new Date().toISOString()
  db.prepare(`
    UPDATE sessions
    SET title = ?, checked_pus_json = ?, mounted_items_json = ?, updated_at = ?
    WHERE id = ?
  `).run(
    title !== undefined ? String(title).trim() || existing.title : existing.title,
    checkedPus !== undefined ? JSON.stringify(checkedPus) : existing.checked_pus_json,
    mountedIds !== undefined ? JSON.stringify(mountedIds) : existing.mounted_items_json,
    now,
    sessionId,
  )
  return getSessionDetail(db, sessionId)
}

export function deleteSession(db, sessionId) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId)
  return { removed: true }
}

export function getSessionDetail(db, sessionId) {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId)
  if (!row) return null
  const msgRows = db
    .prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC')
    .all(sessionId)
  const snapRows = db
    .prepare('SELECT * FROM context_snapshots WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId)
  const snapByMsg = new Map(snapRows.filter((s) => s.message_id).map((s) => [s.message_id, s]))

  const bestofRows = db
    .prepare('SELECT * FROM bestof_runs WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId)
  const bestofByMsg = new Map(bestofRows.map((b) => [b.user_message_id, b]))

  const messages = msgRows.map((m) => {
    const snap = snapByMsg.get(m.id)
    const bo = bestofByMsg.get(m.id)
    let bestOf
    if (bo) {
      const cands = db
        .prepare('SELECT * FROM bestof_candidates WHERE run_id = ? ORDER BY lane_index ASC')
        .all(bo.id)
        .map((c) => ({
          id: c.id,
          laneLabel: `${['一路', '二路', '三路', '四路'][c.lane_index] || `第${c.lane_index + 1}路`} · ${c.model_label}`,
          modelName: `${c.provider_label} / ${c.model_label}`,
          status: c.status,
          durationSec: c.duration_ms ? Number((c.duration_ms / 1000).toFixed(1)) : undefined,
          content: c.content,
          error: c.error_message || undefined,
        }))
      bestOf = {
        id: bo.id,
        status: bo.status,
        judgeMode: bo.judge_mode === 'structured' ? '结构化判定' : bo.judge_mode === 'skipped' ? '已跳过' : '降级回落',
        judgeSummary: bo.judge_reason || '',
        recommendedId: safeJsonParse(bo.lanes_json, {}).recommendedId,
        adoptedId: bo.adopted_candidate_id || undefined,
        mergedContent: safeJsonParse(bo.lanes_json, {}).mergedContent || undefined,
        rejected: bo.rejected === 1,
        candidates: cands,
      }
    }

    const { toolCalls, hecan } = unwrapTurnToolsEnvelope(m.tool_calls_json)
    return {
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: formatTimeLabel(m.created_at),
      status: m.status,
      toolCalls,
      hecan,
      approval: m.approval_json ? safeJsonParse(m.approval_json, undefined) : undefined,
      bestOf,
      contextSnapshot: snap
        ? {
            baseplateIncluded: snap.baseplate_included === 1,
            digaoIncluded: snap.digao_included === 1,
            puTitles: safeJsonParse(snap.pus_json, []),
            mounts: safeJsonParse(snap.mounts_json, []),
            budgetChars: snap.budget_chars,
            synastry: snap.synastry_json ? normalizeSynastrySnapshot(safeJsonParse(snap.synastry_json, null)) ?? undefined : undefined,
          }
        : undefined,
    }
  })

  const synastry = row.synastry_json
    ? normalizeSynastrySnapshot(safeJsonParse(row.synastry_json, null))
    : null

  return {
    id: row.id,
    title: row.title,
    group: dayGroupLabel(row.updated_at),
    updatedAt: formatTimeLabel(row.updated_at),
    unread: row.unread === 1,
    checkedPus: safeJsonParse(row.checked_pus_json, []),
    mountedIds: safeJsonParse(row.mounted_items_json, []),
    synastry,
    hasSynastry: Boolean(synastry),
    messages,
  }
}

export function appendMessage(db, { sessionId, role, content, toolCalls, approval, status = 'done', contextSnapshot }) {
  const now = new Date().toISOString()
  const id = `msg-${randomUUID().slice(0, 8)}`
  db.prepare(`
    INSERT INTO messages (id, session_id, role, content, tool_calls_json, approval_json, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    sessionId,
    role,
    content,
    toolCalls ? JSON.stringify(toolCalls) : null,
    approval ? JSON.stringify(approval) : null,
    status,
    now,
  )

  if (contextSnapshot) {
    const normalizedSynastry = contextSnapshot.synastry ? normalizeSynastrySnapshot(contextSnapshot.synastry) : null
    db.prepare(`
      INSERT INTO context_snapshots
        (id, session_id, message_id, baseplate_included, digao_included, pus_json, mounts_json, kept_chars, budget_chars, synastry_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      `ctx-${randomUUID().slice(0, 8)}`,
      sessionId,
      id,
      contextSnapshot.baseplateIncluded ? 1 : 0,
      contextSnapshot.digaoIncluded ? 1 : 0,
      JSON.stringify(contextSnapshot.puTitles || []),
      JSON.stringify(contextSnapshot.mounts || []),
      (contextSnapshot.mounts || []).reduce((sum, m) => sum + (m.keptChars || 0), 0),
      contextSnapshot.budgetChars || DEFAULT_MOUNT_BUDGET,
      normalizedSynastry ? JSON.stringify(normalizedSynastry) : null,
      now,
    )
  }

  db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(now, sessionId)
  return id
}

/**
 * 构造发给 LLM 的历史消息（铁律 T09：多 AI 合参轮次只带采用稿或合并稿，已否决轮次不入上下文）。
 */
export function buildLlmHistory(session, limit = 10) {
  const out = []
  const dropPairedUser = () => {
    if (out.length > 0 && out[out.length - 1].role === 'user') out.pop()
  }
  for (const m of session?.messages || []) {
    if (m.bestOf) {
      if (m.bestOf.rejected) {
        dropPairedUser()
        continue
      }
      if (m.bestOf.adoptedId) {
        const adopted = m.bestOf.candidates?.find((c) => c.id === m.bestOf.adoptedId)
        if (adopted?.content) out.push({ role: 'assistant', content: adopted.content })
        else dropPairedUser()
        continue
      }
      if (m.bestOf.mergedContent) {
        out.push({ role: 'assistant', content: m.bestOf.mergedContent })
        continue
      }
      // 尚未拍板的合参轮次不把占位提示或候选塞给下一轮，同时丢弃对应提问避免悬空 user 轮
      dropPairedUser()
      continue
    }
    if (m.status === 'error') {
      dropPairedUser()
      continue
    }
    if (m.role === 'user' || m.role === 'assistant') {
      const toolHint = m.role === 'assistant'
        ? (m.hecan ? formatHecanEvidenceForHistory(m.hecan) : formatToolEvidenceForHistory(m.toolCalls))
        : ''
      const content = toolHint ? `${m.content}\n\n${toolHint}` : m.content
      out.push({ role: m.role, content })
    }
  }
  const sliced = out.slice(-limit)
  while (sliced.length > 0 && sliced[0].role === 'assistant') sliced.shift()
  return sliced
}

export const DEFAULT_SUIJI_BUDGET = 2400

/**
 * 请求期显式装配系统上下文（绝不混入用户历史消息）。
 * 物理守卫：永不读取藏库与凭据目录；传入 profileId 时只读加载对应档案且不改写 activeId / snapshot.json；
 * 传入 suijiEntries 时严格校验 profileId 一致并受 suijiBudgetChars 预算约束。
 */
export function buildTurnContext({
  db,
  dataDir,
  puStore,
  recipeStore,
  cangStore,
  checkedPus = [],
  mountedIds = [],
  includeMounts = true,
  synastry = null,
  profileId,
  suijiEntries = [],
  suijiBudgetChars = DEFAULT_SUIJI_BUDGET,
}) {
  const parts = ['你是「玄枢」，只属于用户本人的个人 AI 中枢。回答直给结论、条理清晰、善用对比表与可执行建议，避免空泛套话。']
  const normalizedSynastry = synastry ? normalizeSynastrySnapshot(synastry) : null
  const effectiveProfileId = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : null
  const baziRead = effectiveProfileId
    ? readBaziProfile(dataDir, effectiveProfileId)
    : readBaziSnapshot(dataDir)
  const baseplateIncluded = baziRead.state === 'ready'
  if (baseplateIncluded) {
    const s = baziRead.snapshot
    const pillarLine = s.pillars
      ? `年${s.pillars.year} 月${s.pillars.month} 日${s.pillars.day} 时${s.pillars.hour}`
      : '待玄学底座计算四柱'
    const nowYear = new Date().getFullYear()
    const curStep = s.detail?.dayun?.steps?.find((st) => nowYear >= st.startYear && nowYear <= st.endYear)
    const curYearObj = curStep?.years?.find((y) => y.year === nowYear)
    const extraLines = [
      s.pattern ? `格局：${s.pattern}` : '',
      s.dayMasterDesc || '',
      s.detail?.meta?.tiaohou ? `调候：${s.detail.meta.tiaohou}` : '',
      s.detail?.elements?.strongest ? `五行：最旺${s.detail.elements.strongest} / 最弱${s.detail.elements.weakest}` : '',
      curStep ? `当前大运：${curStep.gz}（${curStep.startYear}–${curStep.endYear}，${curStep.startAge}岁起）` : '',
      curYearObj ? `当前流年：${nowYear} ${curYearObj.gz}（虚岁${curYearObj.age}，小运${curYearObj.xiaoyun || '无'}）` : '',
    ].filter(Boolean)
    const profileLine = s.profile?.label && s.profile.label !== '本人'
      ? `命主：${s.profile.label}${s.profile.relation ? `（${s.profile.relation}）` : ''}\n`
      : ''
    parts.push(`## 先天底座（八字）\n${profileLine}出生：${s.birth.date} ${s.birth.time}（${s.birth.place || s.birth.zone}）\n四柱：${pillarLine}${s.basis?.trueSolar ? `\n真太阳时：${s.basis.trueSolar}` : ''}${extraLines.length ? `\n${extraLines.join('\n')}` : ''}`)
  }

  if (normalizedSynastry) {
    const synMd = formatSynastryContextMarkdown(normalizedSynastry)
    if (synMd) parts.push(synMd)
  }

  const digao = readDigao(dataDir)
  const digaoIncluded = Boolean(digao?.rawMarkdown)
  if (digaoIncluded) {
    parts.push(`## 底稿（纯派生）\n${digao.rawMarkdown.slice(0, 2400)}`)
  }

  const puTitles = []
  for (const slug of checkedPus) {
    const pu = puStore.read(slug)
    if (!pu || pu.readonly) continue
    puTitles.push(pu.title)
    parts.push(`## 谱：${pu.title}（${pu.level === 'base' ? '基础级' : '可选级'}）\n${pu.body.slice(0, 3000)}`)
  }

  const mountsMeta = []
  if (includeMounts && mountedIds.length > 0) {
    const available = listAvailableMounts({ db, recipeStore, cangStore })
    let remainingBudget = DEFAULT_MOUNT_BUDGET
    for (const id of mountedIds) {
      const m = available.find((item) => item.id === id)
      if (!m) continue
      if (cangStore?.isBlockedForAi?.(m.path)) continue
      if (remainingBudget <= 0) {
        mountsMeta.push({ name: m.name, kind: m.kind, keptChars: 0, originalChars: m.totalChars })
        continue
      }
      const rawText = m.assembledText || ''
      const slice = rawText.length > remainingBudget ? rawText.slice(0, remainingBudget) : rawText
      const keptChars = Math.min(m.keptChars, remainingBudget)
      remainingBudget = Math.max(0, remainingBudget - slice.length)
      mountsMeta.push({ name: m.name, kind: m.kind, keptChars, originalChars: m.totalChars })
      if (slice) {
        const suffix = rawText.length > slice.length ? '\n（已按总挂载预算截断）' : ''
        parts.push(`## 临时挂载：${m.name}（${m.kind}）\n${slice}${suffix}`)
      }
    }
  }

  const parsedSuijiBudget =
    suijiBudgetChars !== null &&
    suijiBudgetChars !== undefined &&
    suijiBudgetChars !== '' &&
    Number.isFinite(Number(suijiBudgetChars)) &&
    Number(suijiBudgetChars) >= 0
      ? Number(suijiBudgetChars)
      : DEFAULT_SUIJI_BUDGET

  const suijiMeta = {
    included: false,
    profileId: effectiveProfileId || 'self',
    count: 0,
    totalCount: 0,
    keptChars: 0,
    totalChars: 0,
    truncated: false,
    budgetChars: parsedSuijiBudget,
    entries: [],
  }
  if (Array.isArray(suijiEntries) && suijiEntries.length > 0) {
    const scopeId = effectiveProfileId || 'self'
    const scoped = suijiEntries.filter((e) => e && !e.deleted && e.profileId === scopeId)
    suijiMeta.totalCount = scoped.length
    let remaining = suijiMeta.budgetChars
    const lines = []
    for (const entry of scoped) {
      const tagsText = Array.isArray(entry.tags) && entry.tags.length > 0 ? ` [${entry.tags.join('、')}]` : ''
      const line = `- ${entry.entryDate}${tagsText}：${String(entry.content || '').trim()}`
      suijiMeta.totalChars += line.length
      if (remaining <= 0) {
        suijiMeta.truncated = true
        continue
      }
      if (line.length <= remaining) {
        lines.push(line)
        remaining -= line.length
        suijiMeta.keptChars += line.length
        suijiMeta.count += 1
        suijiMeta.entries.push({
          id: entry.id,
          entryDate: entry.entryDate,
          tags: Array.isArray(entry.tags) ? entry.tags : [],
          content: String(entry.content || '').trim(),
        })
      } else {
        const sliced = line.slice(0, remaining)
        lines.push(sliced)
        suijiMeta.keptChars += sliced.length
        suijiMeta.count += 1
        suijiMeta.truncated = true
        remaining = 0
        suijiMeta.entries.push({
          id: entry.id,
          entryDate: entry.entryDate,
          tags: Array.isArray(entry.tags) ? entry.tags : [],
          content: sliced,
          truncated: true,
        })
      }
    }
    if (lines.length > 0) {
      suijiMeta.included = true
      const suffix = suijiMeta.truncated ? '\n（已按近期随记预算截断）' : ''
      parts.push(`## 近期随记（${scopeId}）\n${lines.join('\n')}${suffix}`)
    }
  }

  return {
    systemPrompt: parts.join('\n\n'),
    snapshot: {
      baseplateIncluded,
      digaoIncluded,
      puTitles,
      mounts: mountsMeta,
      budgetChars: DEFAULT_MOUNT_BUDGET,
      synastry: normalizedSynastry || undefined,
    },
    suiji: suijiMeta,
  }
}

export function resolveMessageApproval(db, messageId, decision) {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId)
  if (!row || !row.approval_json) throw new Error('未找到该审批项')
  const approval = safeJsonParse(row.approval_json, null)
  approval.decision = decision === 'allowed_once' ? 'allowed_once' : 'denied'
  db.prepare('UPDATE messages SET approval_json = ? WHERE id = ?').run(JSON.stringify(approval), messageId)
  return approval
}
