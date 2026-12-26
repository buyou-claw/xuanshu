/**
 * T09 · 多 AI 合参（2–4 路并发 + 单路隔离 + 判官不带挂载 + 结构化校验失败回落首份 + 人拍板）。
 */
import { randomUUID } from 'node:crypto'
import {
  callProviderChat,
  completeJsonOrFallback,
  getDefaultProviderWithSecret,
  isProviderReady,
  listProviders,
} from './providers.mjs'
import { buildTurnContext, appendMessage } from './consult.mjs'
import { normalizeSynastrySnapshot } from './synastry.mjs'

export async function runBestOfRound({
  db,
  dataDir,
  puStore,
  recipeStore,
  cangStore,
  sessionId,
  prompt,
  laneCount = 2,
  checkedPus = [],
  mountedIds = [],
  profileId,
  withJudge = true,
  signal,
}) {
  const count = Math.min(4, Math.max(2, Number(laneCount) || 2))
  const allEnabled = listProviders(db, dataDir).filter((p) => isProviderReady(p))
  if (allEnabled.length === 0) {
    throw new Error('尚未配置可用 AI 模型，请先前往「设置 → AI 模型」添加至少一个提供商。')
  }

  const sessionRow = db.prepare('SELECT title, synastry_json FROM sessions WHERE id = ?').get(sessionId)
  let sessionSynastry = null
  if (sessionRow?.synastry_json) {
    try {
      sessionSynastry = normalizeSynastrySnapshot(JSON.parse(sessionRow.synastry_json))
    } catch {
      sessionSynastry = null
    }
  }
  const existingMsgCount = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE session_id = ?').get(sessionId).c
  if (sessionRow && existingMsgCount === 0 && (!sessionRow.title || sessionRow.title === '新问事')) {
    const nextTitle = prompt.length > 22 ? `${prompt.slice(0, 22)}…` : prompt
    db.prepare('UPDATE sessions SET title = ?, checked_pus_json = ?, mounted_items_json = ?, updated_at = ? WHERE id = ?').run(
      nextTitle,
      JSON.stringify(checkedPus),
      JSON.stringify(mountedIds),
      new Date().toISOString(),
      sessionId,
    )
  } else {
    db.prepare('UPDATE sessions SET checked_pus_json = ?, mounted_items_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(checkedPus),
      JSON.stringify(mountedIds),
      new Date().toISOString(),
      sessionId,
    )
  }

  // 保存用户原话
  appendMessage(db, { sessionId, role: 'user', content: prompt })

  const { systemPrompt, snapshot } = buildTurnContext({
    db,
    dataDir,
    puStore,
    recipeStore,
    cangStore,
    checkedPus,
    mountedIds,
    includeMounts: true,
    synastry: sessionSynastry,
    profileId,
  })

  const asstMsgId = appendMessage(db, {
    sessionId,
    role: 'assistant',
    content: `已发起 **多 AI 合参（${count} 路并列）**，各路独立作答且不带工具。请审阅后由你拍板「采用 / 合并 / 否决」。`,
    contextSnapshot: snapshot,
  })

  const runId = `bo-${randomUUID().slice(0, 8)}`
  const now = new Date().toISOString()
  db.prepare(`
    INSERT INTO bestof_runs (id, session_id, user_message_id, lanes_json, status, created_at, updated_at)
    VALUES (?, ?, ?, '{}', 'running', ?, ?)
  `).run(runId, sessionId, asstMsgId, now, now)

  const lanePerspectives = ['克制稳健视角', '结构拆解视角', '长期复利视角', '反方挑刺视角']
  const tasks = Array.from({ length: count }).map(async (_, idx) => {
    const picked = allEnabled[idx % allEnabled.length]
    const provider = getDefaultProviderWithSecret(db, dataDir, picked.id)
    const candId = `cand-${randomUUID().slice(0, 8)}`
    const started = Date.now()

    db.prepare(`
      INSERT INTO bestof_candidates (id, run_id, lane_index, provider_label, model_label, content, status, created_at)
      VALUES (?, ?, ?, ?, ?, '', 'running', ?)
    `).run(candId, runId, idx, picked.name, `${picked.model} · ${lanePerspectives[idx]}`, now)

    try {
      const res = await callProviderChat({
        provider,
        systemPrompt: `${systemPrompt}\n\n请以「${lanePerspectives[idx]}」独立给出简明且有见地的回答。`,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        signal,
        timeoutMs: 60_000,
        maxTokens: 4096,
        sessionId: `${sessionId}-lane-${idx}`,
      })
      const durationMs = Date.now() - started
      db.prepare('UPDATE bestof_candidates SET content = ?, status = ?, duration_ms = ? WHERE id = ?').run(
        res.text.trim(),
        'done',
        durationMs,
        candId,
      )
      return { id: candId, laneIndex: idx, content: res.text.trim(), status: 'done', durationMs }
    } catch (error) {
      const durationMs = Date.now() - started
      const message = error instanceof Error ? error.message : String(error)
      db.prepare('UPDATE bestof_candidates SET status = ?, duration_ms = ?, error_message = ? WHERE id = ?').run(
        'failed',
        durationMs,
        message,
        candId,
      )
      return { id: candId, laneIndex: idx, content: '', status: 'failed', durationMs, error: message }
    }
  })

  const settled = await Promise.all(tasks)
  if (signal?.aborted) {
    db.prepare("UPDATE bestof_runs SET status = 'cancelled', judge_reason = ?, updated_at = ? WHERE id = ?").run(
      '已由用户中途停止生成。',
      new Date().toISOString(),
      runId,
    )
    const err = new Error('已停止合参生成')
    err.name = 'AbortError'
    throw err
  }
  const valid = settled.filter((c) => c.status === 'done' && c.content)

  let judgeMode = withJudge ? 'fallback' : 'skipped'
  let judgeReason = withJudge
    ? '判官未携带临时挂载数据。'
    : '已按参数禁用判官 LLM（withJudge=false），判官未调用，已默认标出完成顺序第一份。'
  let recommendedId = valid[0]?.id

  if (!withJudge) {
    if (valid.length === 0) {
      judgeReason = '本轮全部候选均未成功返回，请检查模型配置或网络。'
    }
  } else if (valid.length >= 2) {
    const judgeProvider = getDefaultProviderWithSecret(db, dataDir)
    const judgePrompt = valid
      .map((c, i) => `【候选 ${i + 1} id=${c.id}】\n${c.content.slice(0, 1200)}`)
      .join('\n\n')
    const judged = await completeJsonOrFallback({
      provider: judgeProvider,
      // 铁律 H4：判官不携带挂载数据
      systemPrompt: '你是合参判官（不携带挂载上下文）。只输出 JSON：{"recommendedId":"候选id","reason":"一句推荐理由"}。',
      prompt: judgePrompt,
      validate: (obj) => typeof obj?.recommendedId === 'string' && valid.some((v) => v.id === obj.recommendedId),
      timeoutMs: 45_000,
      sessionId: `${sessionId}-judge`,
      signal,
    })
    if (signal?.aborted) {
      db.prepare("UPDATE bestof_runs SET status = 'cancelled', judge_reason = ?, updated_at = ? WHERE id = ?").run(
        '已由用户中途停止生成。',
        new Date().toISOString(),
        runId,
      )
      const err = new Error('已停止合参生成')
      err.name = 'AbortError'
      throw err
    }
    if (judged.ok) {
      judgeMode = 'structured'
      recommendedId = judged.data.recommendedId
      judgeReason = `判官未携带临时挂载数据。${judged.data.reason || '已按清晰度与可执行性排序。'}`
    } else {
      judgeMode = 'fallback'
      recommendedId = valid[0].id
      judgeReason = `判官未携带临时挂载数据。结构化判定不可用（${judged.reason}），已如实回落至完成顺序第一份。`
    }
  } else if (valid.length === 1) {
    judgeReason = '判官未携带临时挂载数据。仅 1 路成功返回，已默认标出。'
  } else {
    judgeReason = '本轮全部候选均未成功返回，请检查模型配置或网络。'
  }

  db.prepare(`
    UPDATE bestof_runs
    SET judge_mode = ?, judge_reason = ?, lanes_json = ?, status = 'done', updated_at = ?
    WHERE id = ?
  `).run(judgeMode, judgeReason, JSON.stringify({ recommendedId }), new Date().toISOString(), runId)

  return { runId, messageId: asstMsgId, judgeMode, judgeReason, recommendedId, candidates: settled }
}

export function decideBestOf(db, runId, { action, candidateId }) {
  const run = db.prepare('SELECT * FROM bestof_runs WHERE id = ?').get(runId)
  if (!run) throw new Error('未找到合参轮次')
  if (run.status === 'cancelled') throw new Error('该合参轮次已取消，不能拍板')
  const meta = JSON.parse(run.lanes_json || '{}')
  const now = new Date().toISOString()

  if (action === 'adopt') {
    const owned = db
      .prepare('SELECT id, status, content FROM bestof_candidates WHERE id = ? AND run_id = ?')
      .get(candidateId, runId)
    if (!owned) throw new Error('候选稿不属于当前合参轮次')
    if (owned.status !== 'done' || !String(owned.content || '').trim()) {
      throw new Error('该路候选生成失败或正文为空，不能采用')
    }
    delete meta.mergedContent
    db.prepare('UPDATE bestof_runs SET adopted_candidate_id = ?, rejected = 0, lanes_json = ?, updated_at = ? WHERE id = ?').run(
      candidateId,
      JSON.stringify(meta),
      now,
      runId,
    )
  } else if (action === 'merge') {
    const valid = db
      .prepare("SELECT content FROM bestof_candidates WHERE run_id = ? AND status = 'done' ORDER BY lane_index ASC")
      .all(runId)
      .filter((c) => String(c.content || '').trim())
    if (valid.length === 0) throw new Error('本轮没有成功的候选稿可供合并')
    const mergedContent = valid.map((c, i) => `**第 ${i + 1} 路要点**：${c.content.slice(0, 220)}`).join('\n\n')
    meta.mergedContent = mergedContent
    db.prepare('UPDATE bestof_runs SET adopted_candidate_id = NULL, rejected = 0, lanes_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(meta),
      now,
      runId,
    )
  } else if (action === 'reject') {
    meta.mergedContent = undefined
    db.prepare('UPDATE bestof_runs SET adopted_candidate_id = NULL, rejected = 1, lanes_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(meta),
      now,
      runId,
    )
  }
  return { ok: true }
}
