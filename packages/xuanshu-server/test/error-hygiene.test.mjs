import assert from 'node:assert/strict'
import http from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, afterEach } from 'vitest'
import { findUserErrorLeaks, sanitizePublicError } from '../src/error-hygiene.mjs'
import { createXuanshuServer } from '../src/server.mjs'

describe('xuanshu-server anti-false-green error hygiene', () => {
  const cleanups = []

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      try { await fn() } catch { /* ignore */ }
    }
  })

  it('sanitizes all 8 vendor/env/secret/socket/path leak classes while keeping Chinese validation messages', () => {
    const samples = [
      'OpenCode Go network failure: ECONNRESET',
      'DeepSeek upstream error 502',
      'Missing DEEPSEEK_API_KEY / OPENCODE_GO_API_KEY',
      'Invalid bearer token sk-secret1234567890',
      'ENOENT: open C:\\horosa\\current\\engine.py',
      'SyntaxError: Unexpected token b in JSON at position 0',
      'TypeError: fetch failed',
      'Traceback: File "E:\\ai_project\\XuanShu\\x.py"',
    ]
    for (const raw of samples) {
      assert.ok(findUserErrorLeaks(raw).length > 0, `detector missed: ${raw}`)
      const safe = sanitizePublicError(raw, '请求失败，请稍后重试。')
      assert.deepEqual(findUserErrorLeaks(safe), [], `still leaked: ${safe}`)
    }
    assert.equal(sanitizePublicError('确认口令不匹配，请核对后重试。'), '确认口令不匹配，请核对后重试。')
  })

  it('sanitizes global bad JSON errors and consult SSE upstream ECONNRESET / vendor error leaks', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'xs-err-hyg-'))
    cleanups.push(() => rmSync(scratch, { recursive: true, force: true }))

    // Start a faulty mock LLM server that immediately drops connection (ECONNRESET)
    const faultLlm = http.createServer((req, res) => {
      if (req.url?.includes('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'mock-m' }] }))
        return
      }
      req.socket.destroy()
    })
    await new Promise((r) => faultLlm.listen(0, '127.0.0.1', r))
    const llmPort = faultLlm.address().port
    cleanups.push(() => new Promise((r) => faultLlm.close(r)))

    const srv = await createXuanshuServer({
      dataDir: scratch,
      port: 0,
      host: '127.0.0.1',
      autoStartHorosa: false,
    })
    cleanups.push(() => srv.close())

    // 1) Malformed JSON -> global catch must not leak SyntaxError / Unexpected token
    const badJsonRes = await fetch(`${srv.url}/api/pu`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not-json',
    })
    assert.equal(badJsonRes.status, 400)
    const badJsonBody = await badJsonRes.json()
    assert.equal(badJsonBody.ok, false)
    assert.deepEqual(findUserErrorLeaks(badJsonBody.message), [], `bad JSON leaked: ${badJsonBody.message}`)

    // 2) Configure faulting provider -> consult SSE must return sanitized Chinese error, 0 ECONNRESET/fetch failed
    const pRes = await fetch(`${srv.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: '故障测试通道',
        protocol: 'OpenAI 兼容',
        baseUrl: `http://127.0.0.1:${llmPort}/v1`,
        model: 'mock-m',
        apiKey: 'sk-localtestkey123456',
        isDefault: true,
      }),
    })
    assert.equal(pRes.status, 200)

    const sRes = await fetch(`${srv.url}/api/consult/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '故障测试会话' }),
    })
    const { session } = await sRes.json()

    const msgRes = await fetch(`${srv.url}/api/consult/sessions/${session.id}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '测试断网提示脱敏' }),
    })
    const sseText = await msgRes.text()
    assert.ok(sseText.includes('event: error'), `expected SSE error event, got: ${sseText.slice(0, 200)}`)
    assert.deepEqual(findUserErrorLeaks(sseText), [], `SSE error leaked internal details: ${sseText}`)
  })
})
