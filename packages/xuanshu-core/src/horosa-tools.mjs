/**
 * 玄学底座（horosa-skill）动态技法分类、只读白名单、敏感路径硬拦、
 * 「少数常驻 + 按需检索」选择策略与确定性技法依据卡。
 *
 * 纪律：
 *   - 零硬编码技法总数：所有统计与分类均从实时 MCP `tools/list` 结果动态计算；
 *   - 只读白名单 fail-closed：未列入允许域/门面或标注非只读/含写语义动词的工具一律硬拒；
 *   - 参数硬拦藏库（cang）、凭据区（credentials/、horosa-mcp.token、providers.json）与 ~/.dsh；
 *   - 依据卡仅保存结构化摘要与脱敏口径，不落盘冗长原始排盘文本或密钥。
 */
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import {
  canonicalizePathWithAncestor,
  containsPath,
  normalizeCandidatePath,
  overlapsEitherWay,
  pathSegmentMatches,
} from './paths.mjs'

export const HOROSA_TOOL_CALL_TIMEOUT_MS = 20_000
export const HOROSA_MAX_TOOL_CALLS_PER_TURN = 4
export const HOROSA_MAX_SEARCH_CALLS_PER_TURN = 3
export const HOROSA_SEARCH_TOOL_NAME = 'xuanshu_search_horosa_tools'

export const HOROSA_PINNED_TOOL_NAMES = Object.freeze([
  'horosa_cn_huangli',
  'horosa_cn_nongli_time',
  'horosa_cn_bazi_birth',
  'horosa_sky_at',
])

const MAX_DYNAMIC_QUERY_TOOLS = 4
const MAX_EXTRA_DISCOVERED_TOOLS = 6
const MAX_SUMMARY_CHARS = 360
const MAX_KEY_POINTS = 5

const DOMAIN_LABELS = Object.freeze({
  cn: '中式术数与历法',
  astro: '西洋与古典占星',
  predict: '推运与时限',
  chart: '专项排盘与择时',
  shenshu: '神数与古法',
  knowledge: '典籍与知识检索',
  export: '导出结构解析',
  other: '其他术数',
  facade: '组合门面与辅助',
})

const READONLY_DOMAIN_PREFIXES = Object.freeze([
  'horosa_cn_',
  'horosa_astro_',
  'horosa_predict_',
  'horosa_chart_',
  'horosa_shenshu_',
  'horosa_knowledge_',
  'horosa_export_',
  'horosa_other_',
])

const READONLY_FACADE_ALLOWLIST = new Set([
  'horosa_sky_at',
  'horosa_place_search',
  'horosa_agent_guidance',
  'horosa_hecan',
  'horosa_report_template',
])

const KNOWN_FACADE_NAMES = new Set([
  ...READONLY_FACADE_ALLOWLIST,
  'horosa_technique_report',
  'horosa_report_render',
  'horosa_report_from_tool',
  'horosa_dispatch',
  'horosa_profile',
  'horosa_tool_run',
  'horosa_memory_record_answer',
  'horosa_memory_manage',
  'horosa_memory_query',
  'horosa_memory_show',
])

const EXPLICIT_DENY_NAMES = new Set([
  'horosa_memory_record_answer',
  'horosa_memory_manage',
  'horosa_memory_query',
  'horosa_memory_show',
  'horosa_profile',
  'horosa_dispatch',
  'horosa_tool_run',
])

const DENY_NESTED_TOKENS = new Set([
  'memory_record_answer',
  'memory_manage',
  'memory_query',
  'memory_show',
  'horosa_memory_record_answer',
  'horosa_memory_manage',
  'horosa_memory_query',
  'horosa_memory_show',
  'profile',
  'horosa_profile',
  'dispatch',
  'horosa_dispatch',
  'tool_run',
  'horosa_tool_run',
  'bazi_direct',
  'horosa_cn_bazi_direct',
])

const NESTED_TOOL_FACADES = new Set(['horosa_hecan', 'horosa_report_from_tool'])
const MUTATING_VERB_RE = /(?:^|_)(?:record|manage|write|save|update|delete|remove|drop|create|set|put|patch|import|reset|clear|exec|shell|eval|admin|profile)(?:_|$)/i
const SENSITIVE_TEXT_RE = /(?:^|[\\/~\s"'`:])\.dsh(?:[\\/]|$|\b)|(?:^|[\\/\s"'`:])credentials(?:[\\/]|$)|horosa-mcp\.token|providers\.json|(?:^|[\\/\s"'`])\.env(?:\b|$)/i
const SENSITIVE_KEY_RE = /^(?:token|secret|password|apikey|api_key|authorization|bearer|credential|credentials)$/i

function normalizeName(toolOrName) {
  return String(typeof toolOrName === 'string' ? toolOrName : (toolOrName?.name || '')).trim()
}

export function classifyHorosaTool(toolOrName) {
  const name = normalizeName(toolOrName)
  if (KNOWN_FACADE_NAMES.has(name) || name.startsWith('horosa_memory_') || name.startsWith('horosa_report_')) {
    return { key: 'facade', label: DOMAIN_LABELS.facade }
  }
  const match = /^horosa_([a-z0-9]+)_/i.exec(name)
  if (match) {
    const key = match[1].toLowerCase()
    return { key, label: DOMAIN_LABELS[key] || key }
  }
  return { key: 'facade', label: DOMAIN_LABELS.facade }
}

export function checkHorosaToolPolicy(tool) {
  const name = normalizeName(tool)
  if (!name) return { readOnly: false, reason: '工具名为空，已拒绝。' }
  if (EXPLICIT_DENY_NAMES.has(name) || name.startsWith('horosa_memory_')) {
    return { readOnly: false, reason: '涉及记忆变更、档案读写或通用旁路分发，默认禁调。' }
  }
  if (MUTATING_VERB_RE.test(name)) {
    return { readOnly: false, reason: '工具名包含写入/变更/管理语义，已拦截。' }
  }
  const ann = tool && typeof tool === 'object' ? tool.annotations : null
  if (ann?.destructiveHint === true || ann?.openWorldHint === true) {
    return { readOnly: false, reason: '底座工具标注为具破坏性或外网访问，已拦截。' }
  }
  const inAllowPrefix = READONLY_DOMAIN_PREFIXES.some((prefix) => name.startsWith(prefix))
  const inAllowFacade = READONLY_FACADE_ALLOWLIST.has(name)
  const isSafeLocalCalc =
    (inAllowPrefix || inAllowFacade) &&
    ann?.destructiveHint === false &&
    ann?.openWorldHint === false
  if (ann?.readOnlyHint === false && !isSafeLocalCalc) {
    return { readOnly: false, reason: '底座工具标注为非只读且未明确为本地无破坏计算，已拦截。' }
  }
  const explicitlyReadOnly = ann?.readOnlyHint === true && ann?.destructiveHint !== true
  if (!inAllowPrefix && !inAllowFacade && !explicitlyReadOnly) {
    return { readOnly: false, reason: '不在玄枢只读白名单内（fail-closed 默认禁调）。' }
  }
  return { readOnly: true, reason: null }
}

export function isHorosaToolReadOnly(tool) {
  return checkHorosaToolPolicy(tool).readOnly
}

function decodeCandidatePaths(raw, homeDir) {
  const s = String(raw || '').trim()
  if (!s) return []
  const out = []
  if (/^file:\/\//i.test(s) || /^~(?:[\\/]|$)/.test(s) || isAbsolute(s) || /^[a-z]:[\\/]/i.test(s) || /^\\\\[^\\]+\\[^\\]+/.test(s)) {
    try {
      out.push(normalizeCandidatePath(s, homeDir))
    } catch {
      out.push(s)
    }
  }
  return out
}

function checkSinglePathCandidate(candidate, { realDshDir, credDir, cangDir, cangStore }) {
  const candCanon = canonicalizePathWithAncestor(candidate)
  const realDshCanon = canonicalizePathWithAncestor(realDshDir)
  if (containsPath(realDshDir, candidate) || containsPath(realDshCanon, candCanon)) {
    return '参数指向真实 ~/.dsh 目录，已拦截。'
  }
  if (credDir) {
    const credCanon = canonicalizePathWithAncestor(credDir)
    if (overlapsEitherWay(credDir, candidate) || overlapsEitherWay(credCanon, candCanon)) {
      return '参数指向玄枢凭据隔离区，已拦截。'
    }
  }
  if (cangDir) {
    const cangCanon = canonicalizePathWithAncestor(cangDir)
    if (overlapsEitherWay(cangDir, candidate) || overlapsEitherWay(cangCanon, candCanon)) {
      return '参数指向藏库登记表目录，已拦截。'
    }
  }
  if (cangStore?.isBlockedForAi?.(candidate) || cangStore?.isBlockedForAi?.(candCanon)) {
    return '参数路径命中藏库隔离边界，已拦截。'
  }
  return null
}

function checkEmbeddedPathText(raw, { realDshDir, credDir, cangDir, cangStore, homedirPath }) {
  const text = String(raw || '')
  if (!text.trim()) return null
  const candidates = []
  const patterns = [
    /file:\/\/[^\s"'`<>|，。；！？、（）]+/gi,
    /[a-zA-Z]:[\\/][^\s"'`<>|，。；！？、（）]+/g,
    /~[\\/][^\s"'`<>|，。；！？、（）]+/g,
  ]
  for (const re of patterns) {
    const matches = text.match(re)
    if (matches) candidates.push(...matches)
  }
  const posixRe = /(?:^|[\s"'`<>|，。；！？、（）(])(\/[^/\s"'`<>|，。；！？、（）]+(?:\/[^\s"'`<>|，。；！？、（）]*)*)/g
  for (const match of text.matchAll(posixRe)) {
    if (match[1]) candidates.push(match[1])
  }
  for (const candidate of candidates) {
    if (SENSITIVE_TEXT_RE.test(candidate)) {
      return '参数涉及凭据或外部宿主目录（.dsh / credentials / token），已拦截。'
    }
    if (/^file:\/\//i.test(candidate)) {
      let decoded = candidate
      try { decoded = decodeURIComponent(candidate) } catch { /* ignore */ }
      if (SENSITIVE_TEXT_RE.test(decoded)) {
        return '参数 URI 涉及凭据或外部宿主目录，已拦截。'
      }
    }
    for (const resolvedPath of decodeCandidatePaths(candidate, homedirPath)) {
      const hit = checkSinglePathCandidate(resolvedPath, { realDshDir, credDir, cangDir, cangStore })
      if (hit) return hit
    }
  }
  // 兜底：将文本与已登记藏库路径做路径段级边界比对，拦截含空格或内嵌路径引用且避免 D:\data 误伤 D:\database
  if (cangStore?.list) {
    for (const entry of cangStore.list()) {
      if (entry?.path && pathSegmentMatches(text, entry.path)) {
        return '参数正文引用了藏库隔离路径，已拦截。'
      }
    }
  }
  return null
}

export function checkEmbeddedSensitivePaths(text, { cangStore, dataDir, homedirPath = homedir() } = {}) {
  const realDshDir = resolve(homedirPath, '.dsh')
  const credDir = dataDir ? resolve(dataDir, 'credentials') : null
  const cangDir = dataDir ? resolve(dataDir, 'cang') : null
  return checkEmbeddedPathText(text, { realDshDir, credDir, cangDir, cangStore, homedirPath })
}

export function checkSensitiveToolArgs(args, { cangStore, dataDir, homedirPath = homedir() } = {}) {
  const seen = new WeakSet()
  const realDshDir = resolve(homedirPath, '.dsh')
  const credDir = dataDir ? resolve(dataDir, 'credentials') : null
  const cangDir = dataDir ? resolve(dataDir, 'cang') : null
  const pathCtx = { realDshDir, credDir, cangDir, cangStore, homedirPath }

  function inspect(value, depth = 0) {
    if (depth > 8 || value === null || value === undefined) return null
    if (typeof value === 'string') {
      const normalized = value.trim()
      if (!normalized) return null
      if (SENSITIVE_TEXT_RE.test(normalized)) {
        return '参数涉及凭据或外部宿主目录（.dsh / credentials / token），已拦截。'
      }
      if (/^file:\/\//i.test(normalized)) {
        let decoded = normalized
        try { decoded = decodeURIComponent(normalized) } catch { /* ignore */ }
        if (SENSITIVE_TEXT_RE.test(decoded)) {
          return '参数 URI 涉及凭据或外部宿主目录，已拦截。'
        }
      }
      for (const candidate of decodeCandidatePaths(normalized, homedirPath)) {
        const hit = checkSinglePathCandidate(candidate, pathCtx)
        if (hit) return hit
      }
      return checkEmbeddedPathText(normalized, pathCtx)
    }
    if (typeof value !== 'object') return null
    if (seen.has(value)) return null
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) {
        const hit = inspect(item, depth + 1)
        if (hit) return hit
      }
      return null
    }
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(key)) {
        return '参数包含疑似密钥/凭据字段，已拦截。'
      }
      const hit = inspect(val, depth + 1)
      if (hit) return hit
    }
    return null
  }

  return inspect(args)
}

function extractNestedToolTokens(args) {
  if (!args || typeof args !== 'object') return { tokens: [], error: null }
  const tokens = []
  for (const field of ['tool', 'tool_name', 'tools']) {
    const raw = args[field]
    if (raw === undefined || raw === null || raw === '') continue
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item !== 'string') {
          return { tokens: [], error: `嵌套参数 ${field} 含非字符串工具项，已拦截。` }
        }
        const trimmed = item.trim()
        if (trimmed) tokens.push(trimmed)
      }
    } else if (typeof raw === 'string') {
      for (const part of raw.split(/[,，、;\s]+/)) {
        const trimmed = part.trim()
        if (trimmed) tokens.push(trimmed)
      }
    } else {
      return { tokens: [], error: `嵌套参数 ${field} 类型无效，已拦截。` }
    }
  }
  return { tokens, error: null }
}

function checkNestedFacadeTools(parentToolName, args, catalog = []) {
  const { tokens, error } = extractNestedToolTokens(args)
  if (error) return error
  if (tokens.length === 0) return null
  const hasCatalogEntries = Array.isArray(catalog) && catalog.some((t) => {
    const n = normalizeName(t)
    return n && n !== parentToolName
  })
  for (const rawToken of tokens) {
    const token = rawToken.toLowerCase()
    if (DENY_NESTED_TOKENS.has(token) || token.startsWith('memory_') || token.startsWith('horosa_memory_') || MUTATING_VERB_RE.test(token)) {
      return `嵌套参数包含禁调子工具（${token}），已拦截。`
    }
    const matches = (Array.isArray(catalog) ? catalog : []).filter((t) => {
      const cn = normalizeName(t).toLowerCase()
      return cn === token || cn.endsWith(`_${token}`)
    })
    if (matches.length > 0) {
      for (const matched of matches) {
        const verdict = checkHorosaToolPolicy(matched)
        if (!verdict.readOnly) {
          return `嵌套子工具 ${normalizeName(matched)} 未通过只读白名单（${verdict.reason}），已拦截。`
        }
      }
    } else if (hasCatalogEntries) {
      return `嵌套子工具 ${rawToken} 不在当前底座实时发现目录中，已拦截。`
    } else {
      const verdict = checkHorosaToolPolicy({ name: rawToken })
      if (!verdict.readOnly) {
        return `嵌套子工具 ${rawToken} 未通过只读白名单（${verdict.reason}），已拦截。`
      }
    }
  }
  return null
}

export function evaluateHorosaToolCall({ name, args = {}, catalog = [], cangStore, dataDir, homedirPath } = {}) {
  const toolName = normalizeName(name)
  if (toolName === HOROSA_SEARCH_TOOL_NAME) {
    return { allowed: true, isLocalSearch: true, tool: null, errorCode: null, reason: null }
  }
  const found = catalog.find((t) => normalizeName(t) === toolName)
  if (!found) {
    return {
      allowed: false,
      isLocalSearch: false,
      tool: null,
      errorCode: 'POLICY_BLOCKED',
      reason: `工具 ${toolName || '(空)'} 不在当前底座实时发现目录中，拒绝调用未登记工具。`,
    }
  }
  const policy = checkHorosaToolPolicy(found)
  if (!policy.readOnly) {
    return {
      allowed: false,
      isLocalSearch: false,
      tool: found,
      errorCode: 'POLICY_BLOCKED',
      reason: policy.reason,
    }
  }
  if (NESTED_TOOL_FACADES.has(toolName)) {
    const nestedErr = checkNestedFacadeTools(toolName, args, catalog)
    if (nestedErr) {
      return {
        allowed: false,
        isLocalSearch: false,
        tool: found,
        errorCode: 'POLICY_BLOCKED',
        reason: nestedErr,
      }
    }
  }
  const sensitiveErr = checkSensitiveToolArgs(args, { cangStore, dataDir, homedirPath })
    || (typeof args === 'string' ? checkEmbeddedSensitivePaths(args, { cangStore, dataDir, homedirPath }) : null)
  if (sensitiveErr) {
    return {
      allowed: false,
      isLocalSearch: false,
      tool: found,
      errorCode: 'POLICY_BLOCKED',
      reason: sensitiveErr,
    }
  }
  return { allowed: true, isLocalSearch: false, tool: found, errorCode: null, reason: null }
}

export function summarizeHorosaTools(tools = []) {
  const list = Array.isArray(tools) ? tools : []
  const byCat = new Map()
  let readOnlyCount = 0
  let blockedCount = 0
  const readOnlyNames = new Set()

  for (const tool of list) {
    const name = normalizeName(tool)
    if (!name) continue
    const cat = classifyHorosaTool(tool)
    const policy = checkHorosaToolPolicy(tool)
    if (policy.readOnly) {
      readOnlyCount += 1
      readOnlyNames.add(name)
    } else {
      blockedCount += 1
    }
    if (!byCat.has(cat.key)) {
      byCat.set(cat.key, {
        key: cat.key,
        label: cat.label,
        count: 0,
        readOnlyCount: 0,
        blockedCount: 0,
        sampleNames: [],
      })
    }
    const bucket = byCat.get(cat.key)
    bucket.count += 1
    if (policy.readOnly) bucket.readOnlyCount += 1
    else bucket.blockedCount += 1
    if (bucket.sampleNames.length < 4) bucket.sampleNames.push(name)
  }

  const pinnedNames = HOROSA_PINNED_TOOL_NAMES.filter((name) => readOnlyNames.has(name))
  const categories = [...byCat.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
  return {
    totalCount: list.length,
    readOnlyCount,
    blockedCount,
    categories,
    pinnedNames,
  }
}

export function buildLocalSearchToolDef() {
  return {
    name: HOROSA_SEARCH_TOOL_NAME,
    description: '在本地实时发现的玄学底座只读技法目录中按关键词检索可用工具名与参数说明（不会访问外部文件或写库）。当你不确定有哪些八字、紫微、六爻、奇门、占星、合盘、推运、神数或典籍工具时先调用此工具。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '关键词，如 奇门、六爻、紫微、合盘、太阳弧、黄历、择日、神数' },
        category: { type: 'string', description: '可选领域键，如 cn / astro / predict / chart / shenshu / knowledge / facade' },
        limit: { type: 'integer', description: '最多返回条数（1-10，默认 6）' },
      },
      required: ['query'],
    },
  }
}

const KEYWORD_SYNONYMS = Object.freeze([
  ['黄历', ['huangli', 'tongshu', 'nongli', 'calendar']],
  ['宜忌', ['huangli', 'zeri', 'election']],
  ['择日', ['zeri', 'election', 'huanglizeri', 'qimenzeri']],
  ['农历', ['nongli', 'lunar', 'calendar', 'jieqi']],
  ['节气', ['jieqi', 'nongli']],
  ['八字', ['bazi', 'mingli', 'four']],
  ['紫微', ['ziwei']],
  ['六爻', ['sixyao', 'liuyao', 'gua']],
  ['奇门', ['qimen']],
  ['太乙', ['taiyi']],
  ['大六壬', ['liuren', 'liureng', 'zhengchuan', 'guice']],
  ['六壬', ['liuren', 'liureng']],
  ['小六壬', ['xiaoliuren']],
  ['梅花', ['meiyi', 'gua']],
  ['占星', ['astro', 'chart', 'hellen', 'india']],
  ['星盘', ['astro', 'chart']],
  ['合盘', ['relative', 'synastry']],
  ['关系', ['relative']],
  ['推运', ['predict', 'prog', 'solararc', 'profection', 'firdaria', 'zr', 'pd']],
  ['太阳弧', ['solararc']],
  ['太阳返照', ['solarreturn']],
  ['月亮返照', ['lunarreturn']],
  ['法达', ['firdaria']],
  ['小限', ['profection']],
  ['神数', ['shenshu', 'tieban', 'wangji', 'taixuan']],
  ['铁板', ['tieban']],
  ['合参', ['hecan']],
  ['典籍', ['knowledge', 'xuanshi']],
  ['知识', ['knowledge']],
  ['天象', ['sky_at', 'ephemeris']],
  ['地点', ['place_search']],
  ['塔罗', ['tarot']],
])

function tokenizeQuery(query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return []
  const tokens = new Set()
  for (const part of q.split(/[\s,，、;；。！？!?.:/\\|()（）]+/)) {
    if (part.length >= 2) tokens.add(part)
  }
  for (const [zh, aliases] of KEYWORD_SYNONYMS) {
    if (q.includes(zh)) {
      tokens.add(zh)
      for (const a of aliases) tokens.add(a)
    }
  }
  return [...tokens]
}

function scoreTool(tool, tokens, rawLower) {
  const name = normalizeName(tool).toLowerCase()
  const desc = String(tool?.description || '').toLowerCase()
  const cat = classifyHorosaTool(tool)
  let score = 0
  if (rawLower && name.includes(rawLower)) score += 10
  for (const tok of tokens) {
    if (name.includes(tok)) score += 6
    else if (desc.includes(tok)) score += 3
    else if (cat.key.includes(tok) || cat.label.toLowerCase().includes(tok)) score += 2
  }
  return score
}

export function searchHorosaCatalog(catalog = [], query = '', { category, limit = 6 } = {}) {
  const safeLimit = Math.max(1, Math.min(10, Number(limit) || 6))
  const rawLower = String(query || '').trim().toLowerCase()
  const tokens = tokenizeQuery(query)
  const catFilter = category ? String(category).trim().toLowerCase() : ''

  const candidates = (Array.isArray(catalog) ? catalog : [])
    .filter((t) => isHorosaToolReadOnly(t))
    .filter((t) => !catFilter || classifyHorosaTool(t).key === catFilter)
    .map((tool) => ({
      tool,
      score: scoreTool(tool, tokens, rawLower),
    }))

  const ranked = (tokens.length > 0 || rawLower)
    ? candidates.filter((x) => x.score > 0).sort((a, b) => b.score - a.score || normalizeName(a.tool).localeCompare(normalizeName(b.tool)))
    : candidates.sort((a, b) => normalizeName(a.tool).localeCompare(normalizeName(b.tool)))

  return ranked.slice(0, safeLimit).map(({ tool }) => {
    const cat = classifyHorosaTool(tool)
    const props = Object.keys(tool?.inputSchema?.properties || {}).slice(0, 12)
    return {
      name: normalizeName(tool),
      category: cat.key,
      categoryLabel: cat.label,
      description: String(tool?.description || '').slice(0, 160),
      params: props,
    }
  })
}

export function selectToolsForTurn({ catalog = [], query = '', extraToolNames = [] } = {}) {
  const readOnlyTools = (Array.isArray(catalog) ? catalog : []).filter((t) => isHorosaToolReadOnly(t))
  if (readOnlyTools.length === 0) return []
  const byName = new Map(readOnlyTools.map((t) => [normalizeName(t), t]))
  const chosen = []
  const added = new Set()

  const pushTool = (tool) => {
    const name = normalizeName(tool)
    if (!name || added.has(name)) return
    added.add(name)
    chosen.push(tool)
  }

  pushTool(buildLocalSearchToolDef())

  for (const name of HOROSA_PINNED_TOOL_NAMES) {
    const tool = byName.get(name)
    if (tool) pushTool(tool)
  }

  const extras = Array.isArray(extraToolNames) ? extraToolNames : []
  let extraCount = 0
  for (const name of extras) {
    if (extraCount >= MAX_EXTRA_DISCOVERED_TOOLS) break
    const tool = byName.get(normalizeName(name))
    if (tool && !added.has(normalizeName(tool))) {
      pushTool(tool)
      extraCount += 1
    }
  }

  const q = String(query || '').trim()
  if (q) {
    const tokens = tokenizeQuery(q)
    const qLower = q.toLowerCase()
    const scored = readOnlyTools
      .filter((t) => !added.has(normalizeName(t)))
      .map((t) => ({ tool: t, score: scoreTool(t, tokens, qLower) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_DYNAMIC_QUERY_TOOLS)
    for (const { tool } of scored) pushTool(tool)
  }

  return chosen
}

function truncateText(text, max = MAX_SUMMARY_CHARS) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  if (s.length <= max) return s
  return `${s.slice(0, Math.max(0, max - 1))}…`
}

function summarizeArgsSafe(args, blocked = false) {
  if (blocked) return '（参数命中安全隔离规则，已脱敏拦截）'
  if (!args || typeof args !== 'object') return '无参数'
  const parts = []
  for (const [k, v] of Object.entries(args)) {
    if (parts.length >= 6) break
    if (SENSITIVE_KEY_RE.test(k)) {
      parts.push(`${k}=***`)
      continue
    }
    if (typeof v === 'string') {
      if (SENSITIVE_TEXT_RE.test(v)) parts.push(`${k}=（已脱敏）`)
      else parts.push(`${k}=${truncateText(v, 48)}`)
    } else if (typeof v === 'number' || typeof v === 'boolean') {
      parts.push(`${k}=${v}`)
    } else if (Array.isArray(v)) {
      parts.push(`${k}=[${v.length}项]`)
    } else if (v && typeof v === 'object') {
      parts.push(`${k}={${Object.keys(v).slice(0, 3).join(',')}}`)
    }
  }
  return parts.length > 0 ? truncateText(parts.join(' · '), 200) : '无参数'
}

function extractKeyPointsFromData(data) {
  const points = []
  const visit = (obj, prefix = '') => {
    if (!obj || typeof obj !== 'object' || points.length >= MAX_KEY_POINTS) return
    if (typeof obj.export_snapshot?.export_text === 'string' && obj.export_snapshot.export_text.trim()) {
      const lines = obj.export_snapshot.export_text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
      for (const line of lines.slice(0, 3)) {
        if (points.length < MAX_KEY_POINTS) points.push(truncateText(line, 110))
      }
      return
    }
    for (const [k, v] of Object.entries(obj)) {
      if (points.length >= MAX_KEY_POINTS) break
      if (k === 'raw' || k === 'export_snapshot' || k === 'snapshot_text' || k === 'html') continue
      if (typeof v === 'string' && v.trim()) {
        points.push(truncateText(`${prefix}${k}: ${v}`, 110))
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        points.push(`${prefix}${k}: ${v}`)
      } else if (Array.isArray(v) && v.length > 0) {
        const scalars = v.filter((item) => typeof item === 'string' || typeof item === 'number').slice(0, 5)
        if (scalars.length > 0) points.push(truncateText(`${prefix}${k}: ${scalars.join('、')}`, 110))
      }
    }
  }
  visit(data)
  return points
}

export function extractHorosaClarificationGate(envelope) {
  if (!envelope || typeof envelope !== 'object') return null
  if (envelope.ok === false && envelope.error?.code === 'agent_guidance.required') {
    const prompt = envelope.error?.details?.agent_recovery?.prompt_to_user || envelope.error?.message
    return {
      code: 'CLARIFICATION_REQUIRED',
      message: String(prompt || '玄学底座需要补充口径或参数后才能继续排盘。').trim(),
      recoveryHint: '请根据底座提示补充缺失参数（如出生时刻、出生地经纬度或历法口径）后再重试。',
    }
  }
  return null
}

export function buildToolEvidenceCard({
  id,
  name,
  title,
  source,
  version = null,
  status,
  durationMs = 0,
  args = {},
  envelope = null,
  errorCode = null,
  errorMessage = null,
  recoveryHint = null,
  blockedReason = null,
  keyPoints = null,
  resultSummary = null,
}) {
  const toolName = normalizeName(name)
  const resolvedVersion = version || envelope?.version || null
  const resolvedSource = source || (resolvedVersion ? `horosa-skill v${String(resolvedVersion).replace(/^v/i, '')}` : 'horosa-skill')
  const resolvedTitle = title || (toolName === HOROSA_SEARCH_TOOL_NAME ? '技法目录检索' : `玄学底座 · ${toolName}`)
  const gate = extractHorosaClarificationGate(envelope)

  let finalStatus = status || 'done'
  let finalErrorCode = errorCode || null
  let finalResult = resultSummary || ''
  let finalHint = recoveryHint || null
  let finalPoints = Array.isArray(keyPoints) ? keyPoints.slice(0, MAX_KEY_POINTS) : []

  if (blockedReason) {
    finalStatus = 'rejected'
    finalErrorCode = finalErrorCode || 'POLICY_BLOCKED'
    finalResult = truncateText(blockedReason)
    finalHint = finalHint || '仅放行只读玄学技法，且拒绝接触藏库、凭据与 ~/.dsh 路径。'
  } else if (gate) {
    finalStatus = 'gate'
    finalErrorCode = gate.code
    finalResult = truncateText(gate.message)
    finalHint = finalHint || gate.recoveryHint
  } else if (errorMessage) {
    finalStatus = status || 'error'
    finalResult = truncateText(errorMessage)
  } else if (envelope && envelope.ok === false) {
    finalStatus = 'error'
    finalErrorCode = finalErrorCode || 'MCP_ERROR'
    finalResult = truncateText(envelope.error?.message || '底座返回了错误结果。')
    finalHint = finalHint || '请核对输入口径或稍后重试，本轮不会编造结果。'
  } else if (envelope && !finalResult) {
    const data = envelope.data && typeof envelope.data === 'object' ? envelope.data : envelope
    finalPoints = finalPoints.length > 0 ? finalPoints : extractKeyPointsFromData(data)
    finalResult = finalPoints.length > 0
      ? truncateText(finalPoints.join('；'))
      : '已完成只读调用并取得结构化结果。'
  }

  return {
    id: id || `tc-${Date.now()}`,
    name: toolName,
    title: resolvedTitle,
    source: resolvedSource,
    version: resolvedVersion ? String(resolvedVersion).replace(/^v/i, '') : undefined,
    status: finalStatus,
    durationMs: Math.max(0, Math.round(Number(durationMs) || 0)),
    paramsSummary: summarizeArgsSafe(args, finalStatus === 'rejected'),
    resultSummary: truncateText(finalResult || '（无摘要）'),
    ...(finalErrorCode ? { errorCode: finalErrorCode } : {}),
    ...(finalHint ? { recoveryHint: truncateText(finalHint, 220) } : {}),
    ...(finalPoints.length > 0 ? { keyPoints: finalPoints } : {}),
    createdAt: new Date().toISOString(),
  }
}

export function formatToolEvidenceForHistory(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return ''
  const bits = toolCalls.slice(0, 4).map((tc) => {
    const label = tc?.name || tc?.title || 'tool'
    const tag = tc?.status === 'done'
      ? '成功'
      : tc?.status === 'gate'
        ? '待澄清'
        : tc?.status === 'rejected'
          ? '已拦截'
          : '未就绪'
    const brief = truncateText(tc?.resultSummary || '', 56)
    return `${label}(${tag}${brief ? `：${brief}` : ''})`
  })
  return truncateText(`[技法依据：${bits.join('；')}]`, 280)
}
