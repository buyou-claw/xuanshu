/**
 * v2.1 T04 · 底座多技法合参（证据层 / 术数并行）。
 *
 * 定位与分层：
 *   - 底座「多技法合参」属于证据层（同一问题并发多套只读术数技法，汇总收敛、分歧与口径冲突）；
 *   - 与输出层「多 AI 合参」（bestof.mjs，多模型/多视角生成并由人拍板）严格分离、互不混用；
 *   - 持久化复用 messages.tool_calls_json 信封（kind: 'xuanshu-turn-tools'），不改动 SQLite schema，
 *     并在回读时 100% 向后兼容旧版纯数组 ToolCallItem[]。
 */
import { randomUUID } from 'node:crypto'
import { readBaziProfile, readBaziSnapshot, toHorosaLat, toHorosaLon, toUtcOffset } from './bazi.mjs'
import { appendMessage, buildTurnContext } from './consult.mjs'
import { callHorosaMcpTool, listHorosaTools } from './horosa.mjs'
import {
  buildToolEvidenceCard,
  checkHorosaToolPolicy,
  checkSensitiveToolArgs,
  evaluateHorosaToolCall,
  HOROSA_SEARCH_TOOL_NAME,
  HOROSA_TOOL_CALL_TIMEOUT_MS,
  selectToolsForTurn,
} from './horosa-tools.mjs'
import { completeJsonOrFallback, getDefaultProviderWithSecret } from './providers.mjs'

export const HECAN_TOOL_NAME = 'horosa_hecan'
export const HECAN_ENVELOPE_KIND = 'xuanshu-turn-tools'
export const HECAN_MAX_TOOLS_DEFAULT = 5
export const HECAN_MAX_TOOLS_LIMIT = 8

const DEFAULT_HECAN_CONFIRM_NOTES =
  '玄枢 v2.1 底座多技法合参：已由用户显式发起只读合参请求并确认透传当前命盘出生参数（agent_confirmed_settings=true）。'

function truncate(text, max = 320) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(0, max - 1))}…`
}

function dedupeStrings(items, max = 8) {
  const seen = new Set()
  const out = []
  for (const item of Array.isArray(items) ? items : []) {
    const s = typeof item === 'string'
      ? truncate(item, 220)
      : (item && typeof item === 'object'
          ? truncate(item.summary || item.detail || item.message || item.text || item.topic || JSON.stringify(item), 220)
          : '')
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
    if (out.length >= max) break
  }
  return out
}

function normalizeToolsInput(rawTools) {
  if (!rawTools) return []
  const arr = Array.isArray(rawTools)
    ? rawTools
    : (typeof rawTools === 'string' ? rawTools.split(/[,，、;\s]+/) : [])
  const seen = new Set()
  const out = []
  for (const item of arr) {
    const token = String(item || '').trim()
    if (!token || seen.has(token)) continue
    seen.add(token)
    out.push(token)
  }
  return out
}

function makePolicyError(message, code = 'POLICY_BLOCKED', statusCode = 403) {
  const err = new Error(message)
  err.code = code
  err.statusCode = statusCode
  return err
}

function checkEmbeddedSensitivePaths(text, { cangStore, dataDir }) {
  const raw = String(text || '')
  if (!raw.trim()) return null
  const candidates = []
  const patterns = [
    /file:\/\/[^\s"'`<>|，。；！？、（）]+/gi,
    /[a-zA-Z]:[\\/][^\s"'`<>|，。；！？、（）]+/g,
    /~[\\/][^\s"'`<>|，。；！？、（）]+/g,
  ]
  for (const re of patterns) {
    const matches = raw.match(re)
    if (matches) candidates.push(...matches)
  }
  for (const candidate of candidates) {
    const hit = checkSensitiveToolArgs({ path: candidate }, { cangStore, dataDir })
    if (hit) return hit
  }
  // 兜底：将查询文本与已登记藏库路径做分隔符归一化比对，拦截含空格或内嵌路径引用
  if (cangStore?.list) {
    const norm = (p) => {
      const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '')
      return process.platform === 'win32' ? s.toLowerCase() : s
    }
    const normText = norm(raw)
    for (const entry of cangStore.list()) {
      const ep = norm(entry?.path)
      if (ep && ep.length >= 4 && normText.includes(ep)) {
        return '问题正文引用了藏库隔离路径，已拦截。'
      }
    }
  }
  return null
}

function validateRequestedTools(tokens, { cangStore, dataDir }) {
  if (tokens.length === 0) return
  // 复用 horosa-tools 单源策略检查嵌套禁用工具、写语义动词与敏感参数
  const syntheticCheck = evaluateHorosaToolCall({
    name: HECAN_TOOL_NAME,
    args: { tools: tokens },
    catalog: [{ name: HECAN_TOOL_NAME }],
    cangStore,
    dataDir,
  })
  if (!syntheticCheck.allowed) {
    throw makePolicyError(syntheticCheck.reason || '合参请求包含禁调工具，已拦截。')
  }
  for (const token of tokens) {
    if (/^horosa_/i.test(token)) {
      const verdict = checkHorosaToolPolicy({ name: token })
      if (!verdict.readOnly) {
        throw makePolicyError(`工具 ${token} 被安全策略拦截：${verdict.reason}`)
      }
    }
  }
}

function validateCatalogResolvedTools(tokens, catalogTools = []) {
  for (const token of tokens) {
    const lower = token.toLowerCase()
    const matched = catalogTools.find((t) => {
      const name = String(t?.name || '').toLowerCase()
      return name === lower || name.endsWith(`_${lower}`)
    })
    if (matched) {
      const verdict = checkHorosaToolPolicy(matched)
      if (!verdict.readOnly) {
        throw makePolicyError(`工具 ${matched.name} 非只读或被禁用：${verdict.reason}`)
      }
    }
  }
}

function resolveBirthContext(dataDir, profileId) {
  if (profileId) {
    const loaded = readBaziProfile(dataDir, profileId)
    if (loaded.state === 'ready' && loaded.snapshot?.birth) {
      return toBirthPayload(loaded.snapshot)
    }
    return {
      args: null,
      summary: {
        used: false,
        profileId: String(profileId).trim(),
        note: loaded.reason || `未找到命盘档案「${profileId}」，本次以无出生参数方式发起。`,
      },
    }
  }
  const active = readBaziSnapshot(dataDir)
  if (active.state === 'ready' && active.snapshot?.birth) {
    return toBirthPayload(active.snapshot)
  }
  return {
    args: null,
    summary: {
      used: false,
      note: '当前未立八字命盘快照，本次以无出生参数方式发起；需要出生参数的技法可能返回待澄清提示。',
    },
  }
}

function toBirthPayload(snapshot) {
  const b = snapshot.birth
  const time = /^\d{2}:\d{2}:\d{2}$/.test(String(b.time || ''))
    ? String(b.time)
    : `${String(b.time || '12:00').slice(0, 5)}:00`
  const args = {
    date: b.date,
    time,
    zone: toUtcOffset(b.zone, b.date, time.slice(0, 5)),
    lat: toHorosaLat(b.latitude),
    lon: toHorosaLon(b.longitude),
    gender: b.gender === '女' ? '0' : '1',
    timeAlg: Number(b.timeAlg) === 1 ? 1 : 0,
  }
  return {
    args,
    summary: {
      used: true,
      profileId: snapshot.profile?.id || undefined,
      label: snapshot.profile?.label || '本人',
      date: b.date,
      time: String(b.time || '').slice(0, 5),
      place: b.place || b.zone || '',
    },
  }
}

export function unwrapTurnToolsEnvelope(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { toolCalls: undefined, hecan: undefined }
  }
  let parsed = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { toolCalls: undefined, hecan: undefined }
    }
  }
  if (Array.isArray(parsed)) {
    return { toolCalls: parsed, hecan: undefined }
  }
  if (parsed && typeof parsed === 'object' && parsed.kind === HECAN_ENVELOPE_KIND) {
    return {
      toolCalls: Array.isArray(parsed.toolCalls) ? parsed.toolCalls : undefined,
      hecan: parsed.hecan && typeof parsed.hecan === 'object' ? parsed.hecan : undefined,
    }
  }
  return { toolCalls: undefined, hecan: undefined }
}

export function wrapTurnToolsEnvelope({ toolCalls, hecan } = {}) {
  const validCalls = Array.isArray(toolCalls) && toolCalls.length > 0 ? toolCalls : undefined
  if (hecan && typeof hecan === 'object') {
    return {
      kind: HECAN_ENVELOPE_KIND,
      ...(validCalls ? { toolCalls: validCalls } : {}),
      hecan,
    }
  }
  return validCalls || null
}

export function formatHecanEvidenceForHistory(hecan) {
  if (!hecan || typeof hecan !== 'object') return ''
  const stateMap = {
    converged: '全路完成',
    partial: '部分缺席',
    degraded: '全部失败/未收敛',
    offline: '底座离线',
  }
  const bits = [
    `状态=${stateMap[hecan.convergenceState] || hecan.convergenceLabel || '未知'}`,
    `成功=${Number(hecan.succeededCount) || 0}/${Number(hecan.totalCount) || 0}`,
  ]
  if (Number(hecan.absentCount) > 0) bits.push(`缺席=${Number(hecan.absentCount)}路`)
  if (hecan.convergenceSummary) bits.push(`收敛=${truncate(hecan.convergenceSummary, 100)}`)
  if (Array.isArray(hecan.agreements) && hecan.agreements.length > 0) {
    bits.push(`共识=${truncate(hecan.agreements.slice(0, 2).join('；'), 80)}`)
  }
  if (Array.isArray(hecan.divergences) && hecan.divergences.length > 0) {
    bits.push(`分歧=${truncate(hecan.divergences.slice(0, 2).join('；'), 80)}`)
  }
  if (Array.isArray(hecan.caliberConflicts) && hecan.caliberConflicts.length > 0) {
    bits.push(`口径冲突=${truncate(hecan.caliberConflicts.slice(0, 2).join('；'), 80)}`)
  }
  return truncate(`[底座多技法合参（证据层）：${bits.join(' | ')}]`, 420)
}

function normalizeLaneStatus(rawStatus, rawOk, errorCode) {
  const s = String(rawStatus || '').toLowerCase()
  const code = String(errorCode || '').toUpperCase()
  if (s === 'blocked' || s === 'rejected' || code === 'POLICY_BLOCKED') return 'blocked'
  if (s === 'gate' || s === 'clarification' || code === 'CLARIFICATION_REQUIRED' || code === 'AGENT_GUIDANCE.REQUIRED') return 'gate'
  if (s === 'timeout' || s === 'timed_out' || code === 'TIMEOUT' || code === 'TOOL_TIMEOUT') return 'timeout'
  if (rawOk === false || s === 'error' || s === 'failed' || s === 'absent' || s === 'missing' || s === 'skipped') return 'error'
  return 'done'
}

function mapCardStatusFromLane(laneStatus) {
  if (laneStatus === 'blocked') return 'rejected'
  if (laneStatus === 'gate') return 'gate'
  if (laneStatus === 'timeout' || laneStatus === 'error') return 'error'
  return 'done'
}

function parseRawHecanLane(raw, { version, idx, fallbackDurationMs = 0 }) {
  const tool = String(raw?.tool || raw?.name || raw?.mcp_name || raw?.key || `technique_${idx + 1}`).trim()
  const label = String(raw?.label || raw?.title || tool).trim()
  const durationMs = Math.max(0, Math.round(Number(raw?.durationMs ?? raw?.duration_ms ?? fallbackDurationMs) || 0))
  const nestedEnvelope = raw?.envelope && typeof raw.envelope === 'object'
    ? raw.envelope
    : (raw?.error?.code === 'agent_guidance.required'
        ? { ok: false, version, error: raw.error }
        : (raw?.data && typeof raw.data === 'object'
            ? { ok: raw.ok !== false, version, data: raw.data }
            : (raw?.result && typeof raw.result === 'object'
                ? { ok: raw.ok !== false, version, data: raw.result }
                : null)))
  const rawErrorObj = raw?.error && typeof raw.error === 'object' ? raw.error : null
  const errorCode = raw?.errorCode || raw?.error_code || rawErrorObj?.code || null
  const status = normalizeLaneStatus(raw?.status, raw?.ok, errorCode)
  const errorMessage = status !== 'done'
    ? (raw?.errorMessage || raw?.error_message || rawErrorObj?.message || (typeof raw?.error === 'string' ? raw.error : null) || raw?.reason || raw?.summary || `${label} 未成功返回结果。`)
    : null
  const recoveryHint = raw?.recoveryHint || raw?.recovery_hint || (
    status === 'timeout'
      ? '该路技法执行超时，可稍后单独重跑或减少并发技法数。'
      : status === 'gate'
        ? '请补充该技法所需的出生时刻、地点或历法口径后再试。'
        : status === 'blocked'
          ? '该路技法命中只读/隔离安全边界，已被拦截。'
          : status === 'error'
            ? '该路技法未返回有效结果，其余成功路结果已保留。'
            : null
  )
  const summary = typeof raw?.summary === 'string' && raw.summary.trim()
    ? truncate(raw.summary, 240)
    : undefined
  const evidenceCard = buildToolEvidenceCard({
    id: `tc-hc-${randomUUID().slice(0, 8)}`,
    name: tool,
    title: `多技法合参 · ${label}`,
    version: raw?.version || version,
    status: mapCardStatusFromLane(status),
    durationMs,
    args: raw?.args || {},
    envelope: nestedEnvelope,
    errorCode: status === 'timeout'
      ? 'TOOL_TIMEOUT'
      : status === 'gate'
        ? 'CLARIFICATION_REQUIRED'
        : status === 'blocked'
          ? 'POLICY_BLOCKED'
          : (errorCode || (status === 'error' ? 'MCP_ERROR' : null)),
    errorMessage: status === 'done' || status === 'blocked' ? null : errorMessage,
    blockedReason: status === 'blocked' ? errorMessage : null,
    recoveryHint,
    resultSummary: summary || undefined,
  })
  return {
    tool,
    label,
    status,
    durationMs,
    ...(evidenceCard.errorCode ? { errorCode: evidenceCard.errorCode } : {}),
    ...(errorMessage ? { errorMessage: truncate(errorMessage, 220) } : {}),
    ...(evidenceCard.recoveryHint ? { recoveryHint: evidenceCard.recoveryHint } : {}),
    summary: evidenceCard.resultSummary,
    evidenceCard,
  }
}

function parseHecanEnvelope(envelope, { version, durationMs, requestedTools = [] }) {
  if (!envelope || typeof envelope !== 'object') {
    const lane = parseRawHecanLane({
      tool: HECAN_TOOL_NAME,
      label: '底座多技法合参',
      status: 'error',
      errorCode: 'INVALID_ENVELOPE',
      errorMessage: '底座返回空结果，未获得可用技法依据。',
      durationMs,
    }, { version, idx: 0, fallbackDurationMs: durationMs })
    return { lanes: [lane], agreements: [], divergences: [], caliberConflicts: [] }
  }
  if (envelope.ok === false && envelope.error?.code === 'agent_guidance.required') {
    const gateCard = buildToolEvidenceCard({
      id: `tc-hc-${randomUUID().slice(0, 8)}`,
      name: HECAN_TOOL_NAME,
      title: '多技法合参 · 待澄清口径',
      version: envelope.version || version,
      durationMs,
      envelope,
    })
    return {
      lanes: [{
        tool: HECAN_TOOL_NAME,
        label: '多技法合参口径确认',
        status: 'gate',
        durationMs,
        errorCode: gateCard.errorCode,
        errorMessage: gateCard.resultSummary,
        recoveryHint: gateCard.recoveryHint,
        summary: gateCard.resultSummary,
        evidenceCard: gateCard,
      }],
      agreements: [],
      divergences: [],
      caliberConflicts: [],
    }
  }
  if (envelope.ok === false) {
    const lane = parseRawHecanLane({
      tool: HECAN_TOOL_NAME,
      label: '底座多技法合参',
      status: 'error',
      errorCode: envelope.error?.code || 'MCP_ERROR',
      errorMessage: envelope.error?.message || '底座多技法合参返回失败。',
      durationMs,
    }, { version: envelope.version || version, idx: 0, fallbackDurationMs: durationMs })
    return { lanes: [lane], agreements: [], divergences: [], caliberConflicts: [] }
  }

  const data = envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope
  const fillable = data.ai_fillable && typeof data.ai_fillable === 'object' ? data.ai_fillable : {}
  const resolvedVersion = envelope.version || data.version || version || null

  const rawLanes =
    (Array.isArray(data.lanes) && data.lanes) ||
    (Array.isArray(data.results) && data.results) ||
    (Array.isArray(data.techniques) && data.techniques) ||
    (Array.isArray(data.calls) && data.calls) ||
    (Array.isArray(data.entries) && data.entries) ||
    (Array.isArray(fillable.techniques) && fillable.techniques) ||
    (Array.isArray(data.evidence_sections) && data.evidence_sections) ||
    []

  const lanes = rawLanes.map((item, idx) =>
    parseRawHecanLane(item, { version: resolvedVersion, idx, fallbackDurationMs: 0 }),
  )

  const absentRaw = [
    ...(Array.isArray(data.absent) ? data.absent : []),
    ...(Array.isArray(data.missing) ? data.missing : []),
    ...(Array.isArray(data.failed) ? data.failed : []),
    ...(Array.isArray(data.skipped) ? data.skipped : []),
  ]
  const seenKeys = new Set(lanes.map((l) => l.tool.toLowerCase()))
  for (const item of absentRaw) {
    const rawObj = typeof item === 'string'
      ? { tool: item, label: item, status: 'error', errorCode: 'TECHNIQUE_ABSENT', errorMessage: `${item} 本轮缺席，未返回结果。` }
      : { ...item, status: item?.status || 'error' }
    const key = String(rawObj.tool || rawObj.name || rawObj.key || '').toLowerCase()
    if (key && seenKeys.has(key)) continue
    if (key) seenKeys.add(key)
    lanes.push(parseRawHecanLane(rawObj, { version: resolvedVersion, idx: lanes.length }))
  }

  for (const reqTool of requestedTools) {
    const low = reqTool.toLowerCase()
    const present = lanes.some((l) => {
      const lt = l.tool.toLowerCase()
      return lt === low || lt.endsWith(`_${low}`) || low.endsWith(`_${lt}`)
    })
    if (!present) {
      lanes.push(parseRawHecanLane({
        tool: reqTool,
        label: reqTool,
        status: 'error',
        errorCode: 'TECHNIQUE_ABSENT',
        errorMessage: `已请求的技法 ${reqTool} 未出现在底座返回结果中，已按缺席记录。`,
      }, { version: resolvedVersion, idx: lanes.length }))
    }
  }

  if (lanes.length === 0) {
    const fallbackCard = buildToolEvidenceCard({
      id: `tc-hc-${randomUUID().slice(0, 8)}`,
      name: HECAN_TOOL_NAME,
      title: '多技法合参 · 底座模板',
      version: resolvedVersion,
      durationMs,
      envelope,
    })
    lanes.push({
      tool: HECAN_TOOL_NAME,
      label: '底座多技法合参模板',
      status: fallbackCard.status === 'gate' ? 'gate' : (fallbackCard.status === 'error' ? 'error' : 'done'),
      durationMs,
      summary: fallbackCard.resultSummary,
      evidenceCard: fallbackCard,
    })
  }

  const agreements = dedupeStrings([
    ...(Array.isArray(data.agreements) ? data.agreements : []),
    ...(Array.isArray(fillable.agreements) ? fillable.agreements : []),
    ...(Array.isArray(data.convergence) ? data.convergence : []),
    ...(Array.isArray(fillable.convergence) ? fillable.convergence : []),
  ])
  const divergences = dedupeStrings([
    ...(Array.isArray(data.divergences) ? data.divergences : []),
    ...(Array.isArray(data.disagreements) ? data.disagreements : []),
    ...(Array.isArray(fillable.divergences) ? fillable.divergences : []),
    ...(Array.isArray(fillable.disagreements) ? fillable.disagreements : []),
  ])
  const caliberConflicts = dedupeStrings([
    ...(Array.isArray(data.caliberConflicts) ? data.caliberConflicts : []),
    ...(Array.isArray(data.caliber_conflicts) ? data.caliber_conflicts : []),
    ...(Array.isArray(data.conflicts) ? data.conflicts : []),
    ...(Array.isArray(fillable.caliberConflicts) ? fillable.caliberConflicts : []),
    ...(Array.isArray(fillable.caliber_conflicts) ? fillable.caliber_conflicts : []),
    ...(Array.isArray(fillable.conflicts) ? fillable.conflicts : []),
  ])
  const templateSummary = typeof (data.convergenceSummary || data.convergence_summary || fillable.summary) === 'string'
    ? truncate(data.convergenceSummary || data.convergence_summary || fillable.summary, 300)
    : ''

  return { lanes, agreements, divergences, caliberConflicts, templateSummary, version: resolvedVersion }
}

function buildPerToolArgs(toolDef, { query, birthArgs }) {
  const props = toolDef?.inputSchema?.properties || {}
  const args = {}
  if (birthArgs) {
    for (const k of ['date', 'time', 'zone', 'lat', 'lon', 'gender', 'timeAlg']) {
      if (k in props && birthArgs[k] !== undefined) args[k] = birthArgs[k]
    }
    if ('birth' in props) args.birth = birthArgs
    if ('agent_confirmed_settings' in props) args.agent_confirmed_settings = true
  }
  if ('query' in props && query) args.query = query
  return args
}

function computeConvergence(lanes) {
  const totalCount = lanes.length
  const succeededCount = lanes.filter((l) => l.status === 'done').length
  const absentCount = totalCount - succeededCount
  if (totalCount === 0 || succeededCount === 0) {
    return {
      totalCount,
      succeededCount,
      absentCount,
      convergenceState: 'degraded',
      convergenceLabel: '全部失败 · 未收敛',
    }
  }
  if (absentCount > 0) {
    return {
      totalCount,
      succeededCount,
      absentCount,
      convergenceState: 'partial',
      convergenceLabel: `部分缺席 · ${succeededCount}/${totalCount} 路完成`,
    }
  }
  if (totalCount === 1) {
    return {
      totalCount,
      succeededCount,
      absentCount: 0,
      convergenceState: 'partial',
      convergenceLabel: '单路完成 · 不足双路合参',
    }
  }
  return {
    totalCount,
    succeededCount,
    absentCount: 0,
    convergenceState: 'converged',
    convergenceLabel: `全路完成 · ${succeededCount}/${totalCount} 路`,
  }
}

function formatMessageMarkdown(hecan) {
  const lines = [
    `**底座多技法合参（证据层）** · ${hecan.convergenceLabel}`,
    '',
    hecan.convergenceSummary,
  ]
  if (hecan.absentCount > 0 && hecan.status !== 'offline') {
    const absentNames = hecan.lanes
      .filter((l) => l.status !== 'done')
      .map((l) => `${l.label}（${l.status === 'timeout' ? '超时' : l.status === 'gate' ? '待澄清' : l.status === 'blocked' ? '已拦截' : '失败'}）`)
      .join('、')
    lines.push('', `> 缺席披露：共 ${hecan.absentCount} 路未完成${absentNames ? `（${absentNames}）` : ''}，未宣称全路收敛。`)
  }
  if (hecan.recoveryHint) {
    lines.push('', `恢复提示：${hecan.recoveryHint}`)
  }
  return lines.join('\n')
}

export async function runHorosaHecan({
  db,
  dataDir,
  puStore,
  recipeStore,
  cangStore,
  sessionId,
  query,
  tools,
  maxTools = HECAN_MAX_TOOLS_DEFAULT,
  profileId,
  horosaPort,
  timeoutMs = HOROSA_TOOL_CALL_TIMEOUT_MS,
  checkedPus = [],
  mountedIds = [],
  signal,
}) {
  const cleanQuery = String(query || '').trim()
  if (!cleanQuery) {
    throw makePolicyError('请输入合参问题内容', 'INVALID_QUERY', 400)
  }

  // 安全硬拦：挂载项 / 查询文本 / profileId / 显式工具名
  if (Array.isArray(mountedIds) && mountedIds.length > 0) {
    for (const id of mountedIds) {
      const lower = String(id || '').toLowerCase()
      if (lower.startsWith('cang-') || lower.includes('credential') || lower.includes('.dsh')) {
        throw makePolicyError('藏库、凭据与外部宿主目录永不进入 AI 或合参上下文。')
      }
      if (cangStore?.isBlockedForAi?.(String(id || ''))) {
        throw makePolicyError('参数命中藏库隔离边界，已拦截。')
      }
    }
  }

  const normalizedTools = normalizeToolsInput(tools)
  const sensitiveHit = checkSensitiveToolArgs(
    { query: cleanQuery, tools: normalizedTools, ...(profileId ? { profileId: String(profileId) } : {}) },
    { cangStore, dataDir },
  ) || checkEmbeddedSensitivePaths(cleanQuery, { cangStore, dataDir })
  if (sensitiveHit) throw makePolicyError(sensitiveHit)
  validateRequestedTools(normalizedTools, { cangStore, dataDir })

  const safeMaxTools = Math.min(HECAN_MAX_TOOLS_LIMIT, Math.max(1, Number(maxTools) || HECAN_MAX_TOOLS_DEFAULT))
  const birthCtx = resolveBirthContext(dataDir, profileId)

  const sessionRow = db.prepare('SELECT title, checked_pus_json, mounted_items_json FROM sessions WHERE id = ?').get(sessionId)
  if (!sessionRow) {
    throw makePolicyError('会话不存在', 'NOT_FOUND', 404)
  }
  const existingMsgCount = db.prepare('SELECT COUNT(*) AS c FROM messages WHERE session_id = ?').get(sessionId).c
  if (existingMsgCount === 0 && (!sessionRow.title || sessionRow.title === '新问事')) {
    const nextTitle = cleanQuery.length > 22 ? `${cleanQuery.slice(0, 22)}…` : cleanQuery
    db.prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(nextTitle, new Date().toISOString(), sessionId)
  }

  appendMessage(db, { sessionId, role: 'user', content: cleanQuery })

  const { snapshot } = buildTurnContext({
    db,
    dataDir,
    puStore,
    recipeStore,
    cangStore,
    checkedPus,
    mountedIds,
    includeMounts: false,
  })

  const catalog = await listHorosaTools({
    port: horosaPort,
    dataDir,
    timeoutMs: Math.min(timeoutMs, 5_000),
  })

  const hecanId = `hc-${randomUUID().slice(0, 8)}`
  const createdAt = new Date().toISOString()

  // 底座离线：诚实记录，绝不编造结果
  if (!catalog.connected) {
    const offlineCard = buildToolEvidenceCard({
      id: `tc-hc-${randomUUID().slice(0, 8)}`,
      name: HECAN_TOOL_NAME,
      title: '多技法合参 · 底座离线',
      source: 'horosa-skill',
      version: catalog.version,
      status: 'error',
      durationMs: 0,
      args: { query: truncate(cleanQuery, 60), tools: normalizedTools },
      errorCode: 'HOROSA_OFFLINE',
      errorMessage: catalog.detail || '玄学底座尚未启动或回环端口不可达。',
      recoveryHint: '请前往「设置 → 玄学底座」点击启动底座后重试，本轮不会编造任何结果。',
    })
    const hecan = {
      id: hecanId,
      layer: 'evidence',
      layerLabel: '底座 · 证据层',
      mode: 'offline',
      status: 'offline',
      query: cleanQuery,
      convergenceState: 'offline',
      convergenceLabel: '底座离线 · 未执行',
      requestedTools: normalizedTools,
      maxTools: safeMaxTools,
      birthBasis: birthCtx.summary,
      totalCount: 0,
      succeededCount: 0,
      absentCount: normalizedTools.length,
      lanes: [],
      convergenceSummary: '玄学底座当前未就绪，本次未能发起底座多技法合参，不会编造任何排盘或收敛结论。',
      agreements: [],
      divergences: [],
      caliberConflicts: [],
      synthesisMode: 'none',
      errorCode: 'HOROSA_OFFLINE',
      errorMessage: offlineCard.resultSummary,
      recoveryHint: offlineCard.recoveryHint,
      version: catalog.version || null,
      createdAt,
    }
    const content = formatMessageMarkdown(hecan)
    const msgId = appendMessage(db, {
      sessionId,
      role: 'assistant',
      content,
      toolCalls: wrapTurnToolsEnvelope({ toolCalls: [offlineCard], hecan }),
      status: 'error',
      contextSnapshot: snapshot,
    })
    return {
      ok: false,
      status: 'offline',
      errorCode: 'HOROSA_OFFLINE',
      message: { id: msgId, role: 'assistant', content, status: 'error', toolCalls: [offlineCard], hecan, createdAt },
      hecan,
    }
  }

  // 在实时发现目录上再做一次注解与策略校验（防 annotations.readOnlyHint=false 绕过）
  validateCatalogResolvedTools(normalizedTools, catalog.tools)

  const hecanToolDef = catalog.tools.find((t) => t.name === HECAN_TOOL_NAME && checkHorosaToolPolicy(t).readOnly)
  let parsed = null
  let executionMode = 'horosa_hecan'
  let fallbackReason = null

  if (hecanToolDef) {
    const hecanArgs = {
      query: cleanQuery,
      ...(birthCtx.args ? { birth: birthCtx.args } : {}),
      ...(normalizedTools.length > 0 ? { tools: normalizedTools.slice(0, safeMaxTools) } : {}),
      max_tools: safeMaxTools,
      ...(birthCtx.args ? { agent_confirmed_settings: true, clarification_notes: DEFAULT_HECAN_CONFIRM_NOTES } : {}),
    }
    const preflight = evaluateHorosaToolCall({
      name: HECAN_TOOL_NAME,
      args: hecanArgs,
      catalog: catalog.tools,
      cangStore,
      dataDir,
    })
    if (!preflight.allowed) {
      throw makePolicyError(preflight.reason || '合参调用未通过安全策略校验。')
    }
    const t0 = Date.now()
    const callRes = await callHorosaMcpTool({
      name: HECAN_TOOL_NAME,
      args: hecanArgs,
      port: horosaPort,
      dataDir,
      timeoutMs,
    })
    const durationMs = Date.now() - t0
    if (callRes.ok) {
      parsed = parseHecanEnvelope(callRes.envelope, {
        version: callRes.serverVersion || catalog.version,
        durationMs,
        requestedTools: normalizedTools.slice(0, safeMaxTools),
      })
    } else if (normalizedTools.length >= 2) {
      executionMode = 'concurrent_fallback'
      fallbackReason = `horosa_hecan 调用未成功（${callRes.detail || callRes.error}），已切换为多路只读技法并发调用。`
    } else {
      const failStatus = callRes.error === 'TIMEOUT' ? 'timeout' : 'error'
      const failLane = parseRawHecanLane({
        tool: HECAN_TOOL_NAME,
        label: '底座多技法合参',
        status: failStatus,
        errorCode: callRes.error === 'TIMEOUT' ? 'TOOL_TIMEOUT' : 'MCP_ERROR',
        errorMessage: callRes.detail || '底座多技法合参调用失败。',
        durationMs,
      }, { version: catalog.version, idx: 0, fallbackDurationMs: durationMs })
      parsed = { lanes: [failLane], agreements: [], divergences: [], caliberConflicts: [], version: catalog.version }
    }
  } else {
    executionMode = 'concurrent_fallback'
    fallbackReason = '当前底座清单未暴露 horosa_hecan，已改用多路只读技法并发调用。'
  }

  if (!parsed) {
    const candidateNames = normalizedTools.length > 0
      ? normalizedTools.slice(0, safeMaxTools)
      : selectToolsForTurn({ catalog: catalog.tools, query: cleanQuery })
          .map((t) => t.name)
          .filter((name) => name !== HOROSA_SEARCH_TOOL_NAME && name !== HECAN_TOOL_NAME)
          .slice(0, safeMaxTools)

    const lanes = await Promise.all(
      candidateNames.map(async (rawName, idx) => {
        const lower = rawName.toLowerCase()
        const toolDef = catalog.tools.find((t) => {
          const n = String(t?.name || '').toLowerCase()
          return n === lower || n.endsWith(`_${lower}`)
        })
        if (!toolDef) {
          return parseRawHecanLane({
            tool: rawName,
            label: rawName,
            status: 'error',
            errorCode: 'TOOL_NOT_FOUND',
            errorMessage: `当前底座未发现技法 ${rawName}。`,
          }, { version: catalog.version, idx })
        }
        const args = buildPerToolArgs(toolDef, { query: cleanQuery, birthArgs: birthCtx.args })
        const check = evaluateHorosaToolCall({ name: toolDef.name, args, catalog: catalog.tools, cangStore, dataDir })
        if (!check.allowed) {
          return parseRawHecanLane({
            tool: toolDef.name,
            label: toolDef.name,
            status: 'blocked',
            errorCode: 'POLICY_BLOCKED',
            errorMessage: check.reason,
          }, { version: catalog.version, idx })
        }
        const t0 = Date.now()
        const res = await callHorosaMcpTool({ name: toolDef.name, args, port: horosaPort, dataDir, timeoutMs })
        const durationMs = Date.now() - t0
        if (!res.ok) {
          return parseRawHecanLane({
            tool: toolDef.name,
            label: toolDef.description ? truncate(toolDef.description, 16) : toolDef.name,
            status: res.error === 'TIMEOUT' ? 'timeout' : 'error',
            errorCode: res.error === 'TIMEOUT' ? 'TOOL_TIMEOUT' : (res.error === 'UNAVAILABLE' ? 'HOROSA_OFFLINE' : 'MCP_ERROR'),
            errorMessage: res.detail || '调用失败。',
            durationMs,
          }, { version: catalog.version, idx, fallbackDurationMs: durationMs })
        }
        return parseRawHecanLane({
          tool: toolDef.name,
          label: toolDef.description ? truncate(toolDef.description, 16) : toolDef.name,
          ok: res.envelope?.ok !== false,
          envelope: res.envelope,
          durationMs,
          version: res.serverVersion || catalog.version,
        }, { version: res.serverVersion || catalog.version, idx, fallbackDurationMs: durationMs })
      }),
    )
    parsed = { lanes, agreements: [], divergences: [], caliberConflicts: [], version: catalog.version }
  }

  const convergence = computeConvergence(parsed.lanes)
  let agreements = dedupeStrings(parsed.agreements)
  let divergences = dedupeStrings(parsed.divergences)
  let caliberConflicts = dedupeStrings(parsed.caliberConflicts)
  let synthesisMode = 'none'
  let synthesisNote = null
  let convergenceSummary = ''

  if (convergence.succeededCount === 0) {
    const reasons = parsed.lanes.map((l) => `${l.label}：${l.errorMessage || l.summary || '未返回'}`).slice(0, 4).join('；')
    convergenceSummary = `本轮参与的 ${convergence.totalCount} 路技法均未成功返回（${reasons || '无可用技法'}），未达成收敛，请根据恢复提示处理后重试。`
  } else {
    const detSummary = parsed.templateSummary
      || (convergence.absentCount > 0
        ? `已完成 ${convergence.succeededCount}/${convergence.totalCount} 路技法（缺席 ${convergence.absentCount} 路），已保留成功路依据，未达成全路收敛。`
        : (convergence.totalCount === 1
            ? `仅完成 1 路技法（${parsed.lanes[0].label}），不足以完成双路交叉合参。`
            : `已完成 ${convergence.succeededCount}/${convergence.totalCount} 路技法并保留各自依据卡。`))
    convergenceSummary = detSummary

    const provider = getDefaultProviderWithSecret(db, dataDir)
    if (provider) {
      const lanesBrief = parsed.lanes.map((l) =>
        `- ${l.label}（${l.tool}）：状态=${l.status}${l.errorMessage ? `，原因=${l.errorMessage}` : ''}，摘要=${l.summary}`,
      ).join('\n')
      const synthPrompt = [
        `用户问题：${cleanQuery}`,
        `统计：total=${convergence.totalCount}，succeeded=${convergence.succeededCount}，absent=${convergence.absentCount}`,
        `各路真实结果：\n${lanesBrief}`,
        agreements.length ? `底座模板共识：\n- ${agreements.join('\n- ')}` : '',
        divergences.length ? `底座模板分歧：\n- ${divergences.join('\n- ')}` : '',
        caliberConflicts.length ? `底座模板口径冲突：\n- ${caliberConflicts.join('\n- ')}` : '',
      ].filter(Boolean).join('\n\n')
      const judged = await completeJsonOrFallback({
        provider,
        systemPrompt: [
          '你是玄枢「底座多技法合参（证据层）」的汇总器。注意：这不是输出层「多 AI 合参」，禁止混用术语。',
          '仅基于提供的真实底座技法结果输出 JSON：{"convergenceSummary":"不超过120字","agreements":["..."],"divergences":["..."],"caliberConflicts":["..."]}。',
          '若 absent > 0，必须在 convergenceSummary 中如实披露缺席路数与技法名，严禁使用“全路收敛”“全部收敛”“完全一致”等说法。',
        ].join(''),
        prompt: synthPrompt,
        validate: (obj) => Boolean(obj && typeof obj.convergenceSummary === 'string' && obj.convergenceSummary.trim()),
        timeoutMs: 30_000,
        sessionId: `${sessionId}-hecan`,
        signal,
      })
      if (judged.ok) {
        synthesisMode = 'ai'
        convergenceSummary = truncate(judged.data.convergenceSummary, 280)
        // 硬防线：存在缺席路时绝不允许 AI 宣称全路收敛
        if (convergence.absentCount > 0 && (/全路收敛|全部收敛|完全一致|一致通过/.test(convergenceSummary) || !/缺席|未完成|失败|超时|待澄清|拦截/.test(convergenceSummary))) {
          convergenceSummary = `${convergenceSummary}（注：本轮共 ${convergence.absentCount} 路未完成/缺席，未达到全路收敛，请勿视作全部一致。）`
        }
        agreements = dedupeStrings([...(judged.data.agreements || []), ...agreements])
        divergences = dedupeStrings([...(judged.data.divergences || []), ...divergences])
        caliberConflicts = dedupeStrings([...(judged.data.caliberConflicts || []), ...caliberConflicts])
      } else {
        synthesisMode = 'deterministic'
        synthesisNote = `AI 汇总不可用（${judged.reason}），已回落为底座真实返回结果的确定性摘录。`
      }
    } else {
      synthesisMode = 'deterministic'
      synthesisNote = '未配置可用 AI 模型，仅展示底座真实返回的确定性摘要与分歧披露。'
    }
  }

  const toolCalls = parsed.lanes.map((l) => l.evidenceCard).filter(Boolean)
  const hecan = {
    id: hecanId,
    layer: 'evidence',
    layerLabel: '底座 · 证据层',
    mode: executionMode,
    status: convergence.succeededCount > 0 ? (convergence.absentCount > 0 ? 'partial' : 'done') : 'degraded',
    query: cleanQuery,
    convergenceState: convergence.convergenceState,
    convergenceLabel: convergence.convergenceLabel,
    requestedTools: normalizedTools,
    maxTools: safeMaxTools,
    birthBasis: birthCtx.summary,
    totalCount: convergence.totalCount,
    succeededCount: convergence.succeededCount,
    absentCount: convergence.absentCount,
    lanes: parsed.lanes,
    convergenceSummary,
    agreements,
    divergences,
    caliberConflicts,
    synthesisMode,
    ...(synthesisNote ? { synthesisNote } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
    version: parsed.version || catalog.version || null,
    createdAt,
  }

  const content = formatMessageMarkdown(hecan)
  const msgStatus = convergence.succeededCount > 0 ? 'done' : 'error'
  const msgId = appendMessage(db, {
    sessionId,
    role: 'assistant',
    content,
    toolCalls: wrapTurnToolsEnvelope({ toolCalls, hecan }),
    status: msgStatus,
    contextSnapshot: snapshot,
  })

  return {
    ok: true,
    status: hecan.status,
    message: { id: msgId, role: 'assistant', content, status: msgStatus, toolCalls, hecan, createdAt },
    hecan,
  }
}
