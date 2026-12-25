/**
 * T02 · AI 模型提供商管理、隔离凭据区与流式 LLM 客户端。
 *
 * 安全不变式：
 *   - API 密钥写入独立 `<dataDir>/credentials/providers.json`（mode 0600），绝不入 SQLite、绝不进备份；
 *   - 任何对外 API 返回只含 `keyConfigured` 与脱敏 `keyMask`，永不回显明文。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'

export const BUILTIN_PROVIDER_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'builtin-deepseek',
    name: 'DeepSeek',
    protocol: 'OpenAI 兼容',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    presetModels: Object.freeze(['deepseek-chat', 'deepseek-reasoner']),
    description: '高性价比中文对话与深度推理模型',
    keyHint: 'sk-...（DeepSeek API Key）',
  }),
  Object.freeze({
    id: 'builtin-openai',
    name: 'OpenAI',
    protocol: 'OpenAI 兼容',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1',
    presetModels: Object.freeze(['gpt-4.1', 'gpt-4.1-mini', 'gpt-4o']),
    description: '官方 OpenAI 接口',
    keyHint: 'sk-...（OpenAI API Key）',
  }),
  Object.freeze({
    id: 'builtin-opencode-go',
    name: 'OpenCode Go',
    protocol: 'OpenAI 兼容',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    model: 'deepseek-v4.1-flash',
    presetModels: Object.freeze([
      'deepseek-v4.1-flash',
      'deepseek-v4-pro',
      'glm-5.3',
      'kimi-k3.1-pro',
      'kimi-k3.2-flash',
      'minimax-m4',
      'step-5',
    ]),
    description: 'OpenCode Go 订阅网关（OpenAI 兼容对话模型）',
    keyHint: 'OpenCode Go API Key',
  }),
])

const BUILTIN_TEMPLATE_MAP = new Map(BUILTIN_PROVIDER_TEMPLATES.map((t) => [t.id, t]))

export function isProviderReady(provider) {
  return Boolean(provider && provider.enabled && (provider.keyConfigured || provider.protocol === '本地服务'))
}

export function ensureBuiltinProviders(db) {
  const now = new Date().toISOString()
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO providers (id, name, kind, base_url, model, is_default, enabled, credential_ref, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?, ?)
  `)
  for (const tpl of BUILTIN_PROVIDER_TEMPLATES) {
    stmt.run(tpl.id, tpl.name, tpl.protocol, tpl.baseUrl, tpl.model, tpl.id, now, now)
  }
}

export function credentialsDir(dataDir) {
  return join(dataDir, 'credentials')
}

export function credentialsFile(dataDir) {
  return join(credentialsDir(dataDir), 'providers.json')
}

function readSecrets(dataDir) {
  const file = credentialsFile(dataDir)
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

function writeSecrets(dataDir, secrets) {
  writeFileAtomic(credentialsFile(dataDir), `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 })
}

export function maskSecret(secret) {
  if (typeof secret !== 'string' || secret.trim() === '') return undefined
  const s = secret.trim()
  if (s.length <= 6) return '••••'
  return `${s.slice(0, 3)}••••${s.slice(-4)}`
}

function toPublicProvider(row, secrets) {
  const secret = secrets[row.credential_ref || row.id]
  const tpl = BUILTIN_TEMPLATE_MAP.get(row.id)
  return {
    id: row.id,
    name: row.name,
    protocol: row.kind,
    baseUrl: row.base_url,
    model: row.model,
    isDefault: row.is_default === 1,
    enabled: row.enabled === 1,
    builtin: Boolean(tpl),
    presetModels: tpl ? [...tpl.presetModels] : [],
    description: tpl?.description,
    keyHint: tpl?.keyHint,
    keyConfigured: Boolean(secret && String(secret).trim() !== ''),
    keyMask: maskSecret(secret),
    lastProbe: row.last_probe_at
      ? {
          ok: row.last_probe_ok === 1,
          detail: row.last_probe_detail || '',
          at: row.last_probe_at,
        }
      : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function listProviders(db, dataDir) {
  const secrets = readSecrets(dataDir)
  const rows = db
    .prepare('SELECT * FROM providers ORDER BY is_default DESC, rowid ASC')
    .all()
  return rows.map((row) => toPublicProvider(row, secrets))
}

export function getDefaultProviderWithSecret(db, dataDir, preferredId) {
  const secrets = readSecrets(dataDir)
  if (preferredId) {
    const row = db.prepare('SELECT * FROM providers WHERE id = ? AND enabled = 1').get(preferredId)
    if (!row) return null
    return {
      ...toPublicProvider(row, secrets),
      apiKey: secrets[row.credential_ref || row.id] || '',
    }
  }
  const rows = db.prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY is_default DESC, rowid ASC').all()
  for (const row of rows) {
    const pub = toPublicProvider(row, secrets)
    if (isProviderReady(pub)) {
      return {
        ...pub,
        apiKey: secrets[row.credential_ref || row.id] || '',
      }
    }
  }
  return null
}

export function saveProvider(db, dataDir, input) {
  if (!input || typeof input !== 'object') throw new Error('提供商配置无效')
  const existing = input.id ? db.prepare('SELECT * FROM providers WHERE id = ?').get(input.id) : null
  const name = String(input.name ?? existing?.name ?? '').trim()
  const protocol = String(input.protocol ?? existing?.kind ?? 'OpenAI 兼容').trim()
  const baseUrl = String(input.baseUrl ?? existing?.base_url ?? '').trim().replace(/\/+$/, '')
  const model = String(input.model ?? existing?.model ?? '').trim()
  if (!name || !baseUrl || !model) {
    throw new Error('请填写名称、接口地址与模型名')
  }
  let parsedUrl
  try {
    parsedUrl = new URL(baseUrl)
  } catch {
    throw new Error('接口地址格式无效，请以 http:// 或 https:// 开头')
  }
  if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
    throw new Error('接口地址仅支持 http:// 或 https:// 协议')
  }

  const now = new Date().toISOString()
  const id = existing ? existing.id : (input.id || `prov-${randomUUID().slice(0, 8)}`)
  const credRef = existing?.credential_ref || id
  const enabled = input.enabled !== undefined ? (input.enabled ? 1 : 0) : (existing?.enabled ?? 1)

  const secrets = readSecrets(dataDir)
  let secretsChanged = false
  if (input.clearKey === true) {
    if (credRef in secrets) {
      delete secrets[credRef]
      secretsChanged = true
    }
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim() !== '') {
    secrets[credRef] = input.apiKey.trim()
    secretsChanged = true
  }
  if (secretsChanged) writeSecrets(dataDir, secrets)

  const hasSecret = Boolean(secrets[credRef] && String(secrets[credRef]).trim() !== '')
  const willBeReady = enabled === 1 && (hasSecret || protocol === '本地服务')

  const otherReadyDefault = db
    .prepare('SELECT * FROM providers WHERE is_default = 1 AND enabled = 1 AND id != ? LIMIT 1')
    .get(id)
  const hasReadyDefault = otherReadyDefault
    ? isProviderReady(toPublicProvider(otherReadyDefault, secrets))
    : false

  let isDefault = existing?.is_default ?? 0
  if (input.isDefault === true) {
    isDefault = 1
  } else if (input.clearKey === true && !willBeReady) {
    isDefault = 0
  } else if (willBeReady && !hasReadyDefault) {
    isDefault = 1
  }

  if (isDefault === 1) {
    db.prepare('UPDATE providers SET is_default = 0').run()
  }

  if (existing) {
    db.prepare(`
      UPDATE providers
      SET name = ?, kind = ?, base_url = ?, model = ?, is_default = ?, enabled = ?, updated_at = ?
      WHERE id = ?
    `).run(name, protocol, baseUrl, model, isDefault, enabled, now, id)
  } else {
    db.prepare(`
      INSERT INTO providers (id, name, kind, base_url, model, is_default, enabled, credential_ref, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, protocol, baseUrl, model, isDefault, enabled, credRef, now, now)
  }

  const row = db.prepare('SELECT * FROM providers WHERE id = ?').get(id)
  return toPublicProvider(row, secrets)
}

export function setDefaultProvider(db, dataDir, id) {
  const existing = db.prepare('SELECT * FROM providers WHERE id = ?').get(id)
  if (!existing) throw new Error('未找到指定的模型提供商')
  const pub = toPublicProvider(existing, readSecrets(dataDir))
  if (!pub.keyConfigured && pub.protocol !== '本地服务') {
    throw new Error('请先填写 API 密钥后再设为默认模型')
  }
  db.prepare('UPDATE providers SET is_default = 0').run()
  db.prepare('UPDATE providers SET is_default = 1, enabled = 1, updated_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    id,
  )
  return toPublicProvider(db.prepare('SELECT * FROM providers WHERE id = ?').get(id), readSecrets(dataDir))
}

export function deleteProvider(db, dataDir, id) {
  if (BUILTIN_TEMPLATE_MAP.has(id)) {
    throw new Error('内置模板不可删除，如需停用可清空密钥或关闭启用')
  }
  const existing = db.prepare('SELECT * FROM providers WHERE id = ?').get(id)
  if (!existing) return { removed: false }
  db.prepare('DELETE FROM providers WHERE id = ?').run(id)
  const secrets = readSecrets(dataDir)
  delete secrets[existing.credential_ref || id]
  writeSecrets(dataDir, secrets)
  if (existing.is_default === 1) {
    const next = db.prepare('SELECT * FROM providers WHERE enabled = 1 ORDER BY rowid ASC').all()
      .find((row) => isProviderReady(toPublicProvider(row, secrets)))
    if (next) db.prepare('UPDATE providers SET is_default = 1 WHERE id = ?').run(next.id)
  }
  return { removed: true }
}

function endpointForChat(provider) {
  if (provider.protocol === 'Anthropic 原生') {
    return `${provider.baseUrl}/v1/messages`
  }
  return provider.baseUrl.endsWith('/chat/completions')
    ? provider.baseUrl
    : `${provider.baseUrl}/chat/completions`
}

function isOpenCodeGoEndpoint(provider) {
  if (!provider) return false
  if (provider.id === 'builtin-opencode-go') return true
  try {
    const parsed = new URL(provider.baseUrl)
    return parsed.hostname === 'opencode.ai' && parsed.pathname.includes('/go')
  } catch {
    return false
  }
}

function buildHeaders(provider, sessionId) {
  const extra = isOpenCodeGoEndpoint(provider)
    ? {
        'x-opencode-session': sessionId || `xuanshu-${randomUUID()}`,
        'user-agent': 'xuanshu-app/2.0',
      }
    : {}
  if (provider.protocol === 'Anthropic 原生') {
    return {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      ...extra,
      ...(provider.apiKey ? { 'x-api-key': provider.apiKey } : {}),
    }
  }
  return {
    'content-type': 'application/json',
    ...extra,
    ...(provider.apiKey ? { authorization: `Bearer ${provider.apiKey}` } : {}),
  }
}

function safeParseToolArgs(rawArgs) {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return { args: rawArgs, rawArgs: JSON.stringify(rawArgs) }
  }
  const text = typeof rawArgs === 'string' ? rawArgs.trim() : ''
  if (!text) return { args: {}, rawArgs: '{}' }
  try {
    const parsed = JSON.parse(text)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { args: parsed, rawArgs: text }
    }
    return { args: { value: parsed }, rawArgs: text }
  } catch {
    return { args: {}, rawArgs: text, parseError: '工具参数不是有效 JSON' }
  }
}

function normalizeToolsForOpenAi(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return []
  return tools.map((t) => {
    if (t?.type === 'function' && t?.function?.name) return t
    return {
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.inputSchema || t.parameters || { type: 'object', properties: {} },
      },
    }
  })
}

function normalizeToolsForAnthropic(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return []
  return tools.map((t) => {
    const fn = t?.type === 'function' ? t.function : t
    return {
      name: fn.name,
      description: fn.description || '',
      input_schema: fn.inputSchema || fn.parameters || fn.input_schema || { type: 'object', properties: {} },
    }
  })
}

function formatMessagesForOpenAi(messages) {
  return messages.map((m) => {
    if (m.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: m.toolCallId || m.tool_call_id || '',
        ...(m.name ? { name: m.name } : {}),
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      }
    }
    if (m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.rawArgs === 'string' ? tc.rawArgs : JSON.stringify(tc.args ?? {}),
          },
        })),
      }
    }
    return m
  })
}

function formatMessagesForAnthropic(messages) {
  const out = []
  for (const m of messages) {
    if (m.role === 'system') continue
    if (m.role === 'tool') {
      const block = {
        type: 'tool_result',
        tool_use_id: m.toolCallId || m.tool_call_id || '',
        content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      }
      const prev = out[out.length - 1]
      if (prev && prev.role === 'user' && Array.isArray(prev.content) && prev.content.some((b) => b?.type === 'tool_result')) {
        prev.content.push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
      continue
    }
    if (m.role === 'assistant' && Array.isArray(m.toolCalls) && m.toolCalls.length > 0) {
      const blocks = []
      if (m.content) blocks.push({ type: 'text', text: m.content })
      for (const tc of m.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.args && typeof tc.args === 'object' ? tc.args : safeParseToolArgs(tc.rawArgs).args,
        })
      }
      out.push({ role: 'assistant', content: blocks })
      continue
    }
    out.push({ role: m.role, content: m.content })
  }
  return out
}

function normalizeAnthropicToolChoice(toolChoice) {
  if (toolChoice === undefined) return { type: 'auto' }
  if (toolChoice === null) return undefined
  if (typeof toolChoice === 'string') {
    if (toolChoice === 'auto') return { type: 'auto' }
    if (toolChoice === 'none') return { type: 'none' }
    if (toolChoice === 'required') return { type: 'any' }
    return { type: 'tool', name: toolChoice }
  }
  return toolChoice
}

/**
 * 统一非流式/流式聊天请求（兼容 OpenAI 协议、本地 Ollama 与 Anthropic 原生）。
 */
export async function callProviderChat({
  provider,
  systemPrompt = '',
  messages = [],
  stream = false,
  onDelta,
  onReasoning,
  signal,
  timeoutMs = 90_000,
  jsonMode = false,
  maxTokens = 8192,
  sessionId,
  tools,
  toolChoice,
}) {
  if (!provider) throw new Error('尚未配置可用的 AI 模型')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs)
  const onOuterAbort = () => controller.abort(signal.reason || new Error('已取消'))
  if (signal) {
    if (signal.aborted) onOuterAbort()
    else signal.addEventListener('abort', onOuterAbort, { once: true })
  }

  try {
    const url = endpointForChat(provider)
    const isAnthropic = provider.protocol === 'Anthropic 原生'
    const hasTools = Array.isArray(tools) && tools.length > 0
    const openAiTools = hasTools && !isAnthropic ? normalizeToolsForOpenAi(tools) : []
    const anthropicTools = hasTools && isAnthropic ? normalizeToolsForAnthropic(tools) : []
    const anthropicChoice = hasTools && isAnthropic ? normalizeAnthropicToolChoice(toolChoice) : undefined
    const body = isAnthropic
      ? {
          model: provider.model,
          max_tokens: maxTokens,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: formatMessagesForAnthropic(messages),
          stream,
          ...(anthropicTools.length > 0 ? { tools: anthropicTools } : {}),
          ...(anthropicChoice !== undefined ? { tool_choice: anthropicChoice } : {}),
        }
      : {
          model: provider.model,
          messages: [
            ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
            ...formatMessagesForOpenAi(messages),
          ],
          stream,
          max_tokens: maxTokens,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          ...(openAiTools.length > 0 ? { tools: openAiTools } : {}),
          ...(openAiTools.length > 0 && toolChoice !== null
            ? { tool_choice: toolChoice !== undefined ? toolChoice : 'auto' }
            : {}),
        }

    const res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(provider, sessionId),
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    if (!res.ok) {
      const errText = (await res.text().catch(() => '')).slice(0, 300)
      throw new Error(`HTTP ${res.status}${errText ? `：${errText}` : ''}`)
    }

    const ct = res.headers.get('content-type') || ''
    if (!stream || !ct.includes('text/event-stream')) {
      const data = await res.json()
      const text = isAnthropic
        ? (data?.content || []).filter((b) => b?.type !== 'tool_use').map((b) => b?.text || '').join('')
        : (data?.choices?.[0]?.message?.content ?? '')
      const reasoningText = isAnthropic
        ? (data?.content || []).map((b) => b?.thinking || '').join('')
        : (data?.choices?.[0]?.message?.reasoning_content ?? data?.choices?.[0]?.message?.reasoning ?? '')
      const toolCalls = isAnthropic
        ? (data?.content || [])
            .filter((b) => b?.type === 'tool_use' && b?.name)
            .map((b, idx) => {
              const parsed = safeParseToolArgs(b.input ?? {})
              return { id: b.id || `toolu_${idx}`, name: b.name, ...parsed }
            })
        : (data?.choices?.[0]?.message?.tool_calls || [])
            .filter((tc) => tc?.function?.name)
            .map((tc, idx) => {
              const parsed = safeParseToolArgs(tc.function.arguments ?? '{}')
              return { id: tc.id || `call_${idx}`, name: tc.function.name, ...parsed }
            })
      const rawFinishReason = isAnthropic
        ? (data?.stop_reason ?? null)
        : (data?.choices?.[0]?.finish_reason ?? null)
      const finishReason = rawFinishReason === 'max_tokens' ? 'length' : rawFinishReason
      if (onReasoning && reasoningText) onReasoning(reasoningText)
      if (onDelta && text) onDelta(text)
      return { text, reasoningText, toolCalls, finishReason, raw: data }
    }

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let full = ''
    let reasoningText = ''
    let finishReason = null
    const openAiToolAcc = new Map()
    const anthropicToolAcc = new Map()

    const consumeLine = (line) => {
      if (!line.startsWith('data:')) return
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') return
      let parsed
      try {
        parsed = JSON.parse(payload)
      } catch {
        return
      }
      if (parsed?.error) {
        const errMsg = typeof parsed.error === 'string'
          ? parsed.error
          : (parsed.error?.message || JSON.stringify(parsed.error))
        throw new Error(errMsg)
      }
      if (isAnthropic && parsed?.type === 'content_block_start' && parsed?.content_block?.type === 'tool_use') {
        const idx = parsed.index ?? anthropicToolAcc.size
        const initialInput = parsed.content_block.input
        anthropicToolAcc.set(idx, {
          id: parsed.content_block.id || `toolu_${idx}`,
          name: parsed.content_block.name || '',
          initialInput: initialInput && typeof initialInput === 'object' ? initialInput : null,
          partialJson: '',
        })
      }
      if (isAnthropic && parsed?.type === 'content_block_delta' && parsed?.delta?.type === 'input_json_delta') {
        const entry = anthropicToolAcc.get(parsed.index ?? 0)
        if (entry && typeof parsed.delta.partial_json === 'string') {
          entry.partialJson += parsed.delta.partial_json
        }
      }
      const reasoningDelta = isAnthropic
        ? (parsed?.delta?.thinking ?? '')
        : (parsed?.choices?.[0]?.delta?.reasoning_content ?? parsed?.choices?.[0]?.delta?.reasoning ?? '')
      if (reasoningDelta) {
        reasoningText += reasoningDelta
        if (onReasoning) onReasoning(reasoningDelta)
      }
      const delta = isAnthropic
        ? parsed?.delta?.text ?? ''
        : parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content ?? ''
      if (delta) {
        full += delta
        if (onDelta) onDelta(delta)
      }
      if (!isAnthropic) {
        const deltaCalls = parsed?.choices?.[0]?.delta?.tool_calls
        if (Array.isArray(deltaCalls)) {
          for (const dc of deltaCalls) {
            const idx = dc?.index ?? 0
            if (!openAiToolAcc.has(idx)) {
              openAiToolAcc.set(idx, { id: '', name: '', arguments: '' })
            }
            const entry = openAiToolAcc.get(idx)
            if (dc.id) entry.id += dc.id
            if (dc.function?.name) entry.name += dc.function.name
            if (typeof dc.function?.arguments === 'string') entry.arguments += dc.function.arguments
          }
        }
      }
      const fr = isAnthropic
        ? (parsed?.delta?.stop_reason ?? parsed?.stop_reason)
        : parsed?.choices?.[0]?.finish_reason
      if (fr) finishReason = fr === 'max_tokens' ? 'length' : fr
    }

    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        consumeLine(line)
      }
    }
    buffer += decoder.decode()
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        consumeLine(line)
      }
    }

    const toolCalls = isAnthropic
      ? [...anthropicToolAcc.entries()]
          .sort((a, b) => a[0] - b[0])
          .filter(([, entry]) => entry.name)
          .map(([idx, entry]) => {
            const source = entry.partialJson.trim() ? entry.partialJson : (entry.initialInput ?? {})
            return { id: entry.id || `toolu_${idx}`, name: entry.name, ...safeParseToolArgs(source) }
          })
      : [...openAiToolAcc.entries()]
          .sort((a, b) => a[0] - b[0])
          .filter(([, entry]) => entry.name)
          .map(([idx, entry]) => ({ id: entry.id || `call_${idx}`, name: entry.name, ...safeParseToolArgs(entry.arguments) }))

    return { text: full, reasoningText, toolCalls, finishReason }
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onOuterAbort)
  }
}

/**
 * 真实最小连通探测，并将结果写回 providers 表（不含明文密钥）。
 */
export async function probeProvider(db, dataDir, id, { timeoutMs = 12_000 } = {}) {
  const provider = getDefaultProviderWithSecret(db, dataDir, id)
  if (!provider) throw new Error('未找到或未启用该模型提供商')
  if (!provider.keyConfigured && provider.protocol !== '本地服务') {
    throw new Error('请先填写 API 密钥后再探测')
  }
  const startedAt = Date.now()
  let ok = false
  let detail = ''
  try {
    const res = await callProviderChat({
      provider,
      messages: [{ role: 'user', content: '回复 ok' }],
      stream: false,
      timeoutMs,
      maxTokens: 128,
      sessionId: `xuanshu-probe-${provider.id}`,
    })
    const latencyMs = Date.now() - startedAt
    const hasSignal = Boolean((res.text && res.text.trim()) || (res.reasoningText && res.reasoningText.trim()))
    ok = hasSignal
    detail = hasSignal
      ? `连通正常 · 耗时 ${latencyMs}ms · 响应已收到`
      : `接口返回 200 但未包含有效内容（${latencyMs}ms）`
  } catch (error) {
    const latencyMs = Date.now() - startedAt
    ok = false
    detail = `探测失败（${latencyMs}ms）：${error instanceof Error ? error.message : String(error)}`
  }

  const now = new Date().toISOString()
  db.prepare(
    'UPDATE providers SET last_probe_at = ?, last_probe_ok = ?, last_probe_detail = ?, updated_at = ? WHERE id = ?',
  ).run(now, ok ? 1 : 0, detail, now, id)

  return {
    provider: toPublicProvider(db.prepare('SELECT * FROM providers WHERE id = ?').get(id), readSecrets(dataDir)),
    ok,
    detail,
    latencyMs: Date.now() - startedAt,
  }
}

/**
 * 结构化 JSON 输出尝试，失败时优雅降级返回 fallback。
 */
export async function completeJsonOrFallback({
  provider,
  systemPrompt,
  prompt,
  validate,
  timeoutMs = 20_000,
  sessionId,
  signal,
}) {
  try {
    const res = await callProviderChat({
      provider,
      systemPrompt,
      messages: [{ role: 'user', content: prompt }],
      jsonMode: provider?.protocol !== 'Anthropic 原生',
      stream: false,
      timeoutMs,
      sessionId,
      signal,
    })
    const trimmed = res.text.trim()
    const match = trimmed.match(/\{[\s\S]*\}/)
    if (!match) return { ok: false, mode: 'fallback', reason: '模型未返回 JSON 结构' }
    const parsed = JSON.parse(match[0])
    if (validate && !validate(parsed)) {
      return { ok: false, mode: 'fallback', reason: 'JSON 字段校验未通过' }
    }
    return { ok: true, mode: 'structured', data: parsed }
  } catch (error) {
    return {
      ok: false,
      mode: 'fallback',
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}
