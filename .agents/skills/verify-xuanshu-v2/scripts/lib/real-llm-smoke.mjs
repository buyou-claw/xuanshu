import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { assertNoSecrets, redactText } from './redact.mjs'

export const ALLOWED_LLM_PROTOCOLS = Object.freeze([
  'OpenAI 兼容',
  'Anthropic 原生',
  '本地服务',
])

function readFlagValue(args, name) {
  const idx = args.indexOf(name)
  if (idx === -1) return undefined
  const val = args[idx + 1]
  if (!val || val.startsWith('--')) {
    throw new Error(`参数 ${name} 缺少配置文件路径`)
  }
  return val
}

function isInsideDsh(targetPath, homedirPath = homedir()) {
  const resolvedTarget = resolve(targetPath)
  const dshRoot = resolve(homedirPath, '.dsh')
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = relative(fold(dshRoot), fold(resolvedTarget))
  if (rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))) {
    return true
  }
  return /(?:^|[\\/])\.dsh(?:[\\/]|$)/i.test(resolvedTarget)
}

export function validateRealLlmConfig(raw, sourceLabel = 'config') {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`真 LLM 配置无效（${sourceLabel}）：必须是 JSON 对象`)
  }
  const issues = []
  const protocol = typeof raw.protocol === 'string' && raw.protocol.trim()
    ? raw.protocol.trim()
    : 'OpenAI 兼容'
  if (!ALLOWED_LLM_PROTOCOLS.includes(protocol)) {
    issues.push(`protocol 必须是 ${ALLOWED_LLM_PROTOCOLS.join(' / ')} 之一`)
  }

  const rawBaseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  let baseUrl = ''
  if (!rawBaseUrl) {
    issues.push('baseUrl（或 XUANSHU_REAL_LLM_BASE_URL）缺失')
  } else {
    try {
      const parsed = new URL(rawBaseUrl)
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        issues.push('baseUrl 必须以 http:// 或 https:// 开头')
      } else {
        baseUrl = rawBaseUrl.replace(/\/+$/, '')
      }
    } catch {
      issues.push('baseUrl 不是合法 URL')
    }
  }

  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!model) {
    issues.push('model（或 XUANSHU_REAL_LLM_MODEL）缺失')
  }

  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''
  if (protocol !== '本地服务' && !apiKey) {
    issues.push('apiKey（或 XUANSHU_REAL_LLM_API_KEY）缺失')
  }

  if (issues.length > 0) {
    throw new Error(`真 LLM 配置校验失败（${sourceLabel}）：${issues.join('；')}。已中止运行（绝不静默回退到 mock）。`)
  }

  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 48)
    : '隔离真 LLM 冒烟'

  return { name, protocol, baseUrl, model, apiKey, source: sourceLabel }
}

export function resolveRealLlmConfig({ args = [], env = process.env, homedirPath = homedir() } = {}) {
  const cliPath = readFlagValue(args, '--llm-config')
  const envPath = typeof env.XUANSHU_REAL_LLM_CONFIG === 'string' ? env.XUANSHU_REAL_LLM_CONFIG.trim() : ''
  const configPath = cliPath || envPath

  if (configPath) {
    const resolvedPath = resolve(configPath)
    if (isInsideDsh(resolvedPath, homedirPath)) {
      throw new Error('拒绝读取 ~/.dsh 或其子目录下的真 LLM 配置文件（隔离红线）。')
    }
    if (!existsSync(resolvedPath)) {
      throw new Error(`指定的真 LLM 配置文件不存在：${resolvedPath}`)
    }
    let parsed
    try {
      parsed = JSON.parse(readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, ''))
    } catch (err) {
      throw new Error(`真 LLM 配置文件不是有效 JSON（${resolvedPath}）：${err instanceof Error ? err.message : String(err)}`)
    }
    return validateRealLlmConfig(parsed, resolvedPath)
  }

  const rawEnv = {
    name: env.XUANSHU_REAL_LLM_NAME,
    protocol: env.XUANSHU_REAL_LLM_PROTOCOL,
    baseUrl: env.XUANSHU_REAL_LLM_BASE_URL,
    model: env.XUANSHU_REAL_LLM_MODEL,
    apiKey: env.XUANSHU_REAL_LLM_API_KEY,
  }
  const hasAnyEnv = Boolean(rawEnv.baseUrl || rawEnv.model || rawEnv.apiKey)
  if (!hasAnyEnv) {
    throw new Error(
      '启用了 --with-real-llm，但未提供隔离测试配置。请传入 --llm-config <path>，或设置 XUANSHU_REAL_LLM_CONFIG / XUANSHU_REAL_LLM_BASE_URL + XUANSHU_REAL_LLM_MODEL + XUANSHU_REAL_LLM_API_KEY（可选 XUANSHU_REAL_LLM_PROTOCOL）。严禁读取 ~/.dsh。',
    )
  }
  return validateRealLlmConfig(rawEnv, 'env:XUANSHU_REAL_LLM_*')
}

function parseSseReasoningChars(rawSse) {
  let maxChars = 0
  let event = 'message'
  for (const line of String(rawSse || '').split(/\r?\n/)) {
    if (line === '') {
      event = 'message'
    } else if (line.startsWith('event:')) {
      event = line.slice(6).trim()
    } else if (line.startsWith('data:') && event === 'reasoning') {
      try {
        const obj = JSON.parse(line.slice(5).trim())
        if (typeof obj?.chars === 'number' && obj.chars > maxChars) maxChars = obj.chars
      } catch { /* ignore */ }
    }
  }
  return maxChars
}

/**
 * 跑通最小真 LLM 闭环：流式回答 + 推理态明示 + 至少一次技法调用或结构化输出/判官。
 */
export async function runRealLlmSmoke({
  page,
  srvUrl,
  llmConfig,
  capture,
  record,
  secrets = [],
}) {
  if (llmConfig.apiKey) secrets.push(llmConfig.apiKey)

  await page.goto(srvUrl, { waitUntil: 'networkidle' })
  await page.waitForTimeout(300)

  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '添加自定义' }).click()
  const modal = page.getByRole('dialog').last()
  await modal.getByPlaceholder('如：本机 Ollama').fill(llmConfig.name)
  await modal.locator('select').first().selectOption(llmConfig.protocol)
  await modal.locator('input').nth(1).fill(llmConfig.baseUrl)
  await modal.locator('input').nth(2).fill(llmConfig.model)
  if (llmConfig.apiKey) {
    await modal.locator('input[type="password"]').fill(llmConfig.apiKey)
  }
  await modal.getByRole('button', { name: '保存', exact: true }).click()
  await page.waitForTimeout(500)

  const settingsBody = (await page.textContent('body')) || ''
  assert.ok(settingsBody.includes(llmConfig.name), 'real LLM provider saved and visible')
  if (llmConfig.apiKey) {
    assert.ok(!settingsBody.includes(llmConfig.apiKey), 'real LLM plaintext API key never echoed in UI')
  }
  const provApiText = await (await fetch(`${srvUrl}/api/providers`)).text()
  assertNoSecrets(provApiText, secrets, '/api/providers')
  await capture(page, 'real-llm-01-settings')

  await page.getByRole('button', { name: '问事', exact: true }).click()
  await page.waitForTimeout(250)
  await page.getByRole('button', { name: '新问事', exact: true }).click()
  await page.waitForTimeout(250)

  const ssePromise = page.waitForResponse(
    (r) => r.url().includes('/api/consult/sessions/') && r.url().endsWith('/chat') && r.request().method() === 'POST',
    { timeout: 30_000 },
  )
  const composer = page.getByPlaceholder(/继续追问/)
  await composer.fill('请先调用黄历工具查询 2026-12-25 的宜忌，再用两句话给出务实建议。')
  await page.getByRole('button', { name: '发送' }).click()

  const sseRes = await ssePromise
  assert.equal(sseRes.status(), 200, 'real LLM /chat SSE returned HTTP 200')
  let sseTimer
  const sseText = await Promise.race([
    sseRes.text(),
    new Promise((_, reject) => {
      sseTimer = setTimeout(() => reject(new Error('real LLM SSE stream exceeded 120s timeout')), 120_000)
    }),
  ]).finally(() => clearTimeout(sseTimer))
  const reasoningChars = parseSseReasoningChars(sseText)
  const reasoningObserved = reasoningChars > 0
  const reasoningNote = reasoningObserved
    ? `模型返回了推理分流（约 ${reasoningChars} 字）`
    : '明示：该模型本次未返回推理分流（reasoning_content / thinking 为空）'

  const sessionIdMatch = /\/api\/consult\/sessions\/([^/]+)\/chat/.exec(sseRes.url())
  const sessionId = sessionIdMatch ? decodeURIComponent(sessionIdMatch[1]) : ''
  assert.ok(sessionId, 'captured consult session id from /chat URL')

  // 等待前端完成渲染与回读
  await page.waitForTimeout(600)
  const sessJson = await (await fetch(`${srvUrl}/api/consult/sessions/${encodeURIComponent(sessionId)}`)).json()
  assert.equal(sessJson.ok, true, 'session detail readable after real LLM turn')
  const asstMsg = [...(sessJson.session?.messages || [])].reverse().find((m) => m.role === 'assistant')
  assert.ok(asstMsg && asstMsg.status !== 'error' && String(asstMsg.content || '').trim().length > 0, 'real LLM returned non-empty streamed assistant reply')

  const toolCalls = Array.isArray(asstMsg.toolCalls) ? asstMsg.toolCalls : []
  const toolCallObserved = toolCalls.length > 0
  await capture(page, 'real-llm-02-chat')

  let structuredOutputObserved = false
  let judgeObserved = false

  if (!toolCallObserved) {
    // 回退验证 1：通过界面触发谱结构化 JSON 预览（不落盘）
    await page.getByRole('button', { name: '档案', exact: true }).click()
    await page.getByRole('tab', { name: '谱' }).click()
    await page.getByRole('button', { name: '创建新谱' }).first().click()
    await page.getByPlaceholder('例如：家庭协作边界').fill('真模型结构化验证')
    await page.getByPlaceholder(/把你的想法/).fill('先收口确定事项，重大承诺尽量书面确认。')
    const previewResPromise = page.waitForResponse(
      (r) => r.url().includes('/api/pu/generate-preview') && r.request().method() === 'POST',
      { timeout: 60_000 },
    )
    await page.getByRole('button', { name: '生成结构化预览' }).click()
    const previewRes = await previewResPromise
    const previewJson = await previewRes.json().catch(() => null)
    structuredOutputObserved = Boolean(previewRes.ok() && previewJson?.ok && previewJson?.aiUsed === true)
    await page.getByRole('dialog').last().getByRole('button', { name: '关闭弹窗' }).click().catch(() => {})

    // 回退验证 2：若结构化预览未命中 aiUsed，则再走一次 2 路合参判官
    if (!structuredOutputObserved) {
      await page.getByRole('button', { name: '问事', exact: true }).click()
      await page.getByRole('button', { name: '多 AI 合参（输出层）' }).click()
      await page.getByRole('button', { name: '2路' }).click()
      await page.getByPlaceholder(/输入问题，将同时交由/).fill('用一句话总结本周工作重心。')
      const bestOfPromise = page.waitForResponse(
        (r) => r.url().includes('/bestof') && r.request().method() === 'POST',
        { timeout: 90_000 },
      )
      await page.getByRole('button', { name: '发起 2 路多 AI 合参' }).click()
      await page.getByRole('button', { name: '确认发起多 AI 合参' }).click()
      const bestOfRes = await bestOfPromise
      const bestOfJson = await bestOfRes.json().catch(() => null)
      judgeObserved = Boolean(
        bestOfRes.ok() &&
        bestOfJson?.ok &&
        bestOfJson?.judgeMode &&
        Array.isArray(bestOfJson?.candidates) &&
        bestOfJson.candidates.some((c) => c.status === 'done'),
      )
      await page.waitForTimeout(400)
      await capture(page, 'real-llm-03-bestof')
    }
  }

  assert.ok(
    toolCallObserved || structuredOutputObserved || judgeObserved,
    'real LLM smoke requires at least one horosa tool call, structured JSON output, or Best-of-N judge result',
  )

  const summary = {
    protocol: llmConfig.protocol,
    model: llmConfig.model,
    streamingOk: true,
    replyPreview: redactText(String(asstMsg.content || '').replace(/\s+/g, ' ').trim().slice(0, 120), secrets),
    reasoningObserved,
    reasoningChars,
    reasoningNote,
    toolCallObserved,
    toolCallCount: toolCalls.length,
    structuredOutputObserved,
    judgeObserved,
  }
  record(
    'real-llm-smoke',
    true,
    `protocol=${summary.protocol}, model=${summary.model}, reasoning=${reasoningObserved ? `${reasoningChars}c` : 'none(explicit)'}, toolCalls=${toolCalls.length}, structured=${structuredOutputObserved}, judge=${judgeObserved}`,
  )
  return summary
}
