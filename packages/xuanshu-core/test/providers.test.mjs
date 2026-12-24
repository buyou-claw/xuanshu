import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  BUILTIN_PROVIDER_TEMPLATES,
  callProviderChat,
  credentialsFile,
  deleteProvider,
  ensureBuiltinProviders,
  getDefaultProviderWithSecret,
  listProviders,
  openXuanshuDb,
  probeProvider,
  saveProvider,
  setDefaultProvider,
} from '../src/index.mjs'

const tempDirs = []

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'xuanshu-prov-'))
  tempDirs.push(dir)
  const dbHandle = openXuanshuDb({ dbPath: join(dir, 'xuanshu.db') })
  return { dir, db: dbHandle.db, close: () => dbHandle.close() }
}

afterEach(() => {
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('内置 AI 模型模板（DeepSeek / OpenAI / OpenCode Go）', () => {
  it('幂等预置 3 个内置模板，且未填密钥时不会被选作可用默认模型', async () => {
    const env = makeEnv()
    try {
      ensureBuiltinProviders(env.db)
      ensureBuiltinProviders(env.db)

      const list = listProviders(env.db, env.dir)
      expect(list.map((p) => p.name)).toEqual(['DeepSeek', 'OpenAI', 'OpenCode Go'])
      expect(list.every((p) => p.builtin && !p.keyConfigured && !p.isDefault)).toBe(true)
      expect(list.find((p) => p.id === 'builtin-opencode-go')?.baseUrl).toBe(
        'https://opencode.ai/inference/go/openai/v1',
      )
      expect(list.find((p) => p.id === 'builtin-deepseek')?.presetModels).toContain('deepseek-chat')
      expect(list.find((p) => p.id === 'builtin-openai')?.presetModels).toContain('gpt-4.1')
      expect(BUILTIN_PROVIDER_TEMPLATES).toHaveLength(3)

      expect(getDefaultProviderWithSecret(env.db, env.dir)).toBeNull()
      await expect(probeProvider(env.db, env.dir, 'builtin-deepseek')).rejects.toThrow('API 密钥')
      expect(() => setDefaultProvider(env.db, env.dir, 'builtin-openai')).toThrow('API 密钥')
    } finally {
      env.close()
    }
  })

  it('向内置模板填入密钥后自动设为默认、隔离落盘且切换模型不丢密钥', () => {
    const env = makeEnv()
    try {
      ensureBuiltinProviders(env.db)

      const updated = saveProvider(env.db, env.dir, {
        id: 'builtin-opencode-go',
        apiKey: 'ocg-secret-value-4321',
      })
      expect(updated.keyConfigured).toBe(true)
      expect(updated.isDefault).toBe(true)
      expect(JSON.stringify(updated)).not.toContain('ocg-secret-value-4321')

      // 切换模型时不传 apiKey，应保留原密钥
      const switched = saveProvider(env.db, env.dir, {
        id: 'builtin-opencode-go',
        model: 'glm-5.3',
      })
      expect(switched.model).toBe('glm-5.3')
      expect(switched.keyConfigured).toBe(true)
      expect(getDefaultProviderWithSecret(env.db, env.dir)?.apiKey).toBe('ocg-secret-value-4321')

      const rawSecrets = readFileSync(credentialsFile(env.dir), 'utf8')
      expect(rawSecrets).toContain('ocg-secret-value-4321')

      // 清空密钥后保留模板，但取消可用默认态
      const cleared = saveProvider(env.db, env.dir, {
        id: 'builtin-opencode-go',
        clearKey: true,
      })
      expect(cleared.keyConfigured).toBe(false)
      expect(cleared.isDefault).toBe(false)
      expect(getDefaultProviderWithSecret(env.db, env.dir)).toBeNull()

      // 内置模板不可删除，自定义提供商可正常删除
      expect(() => deleteProvider(env.db, env.dir, 'builtin-deepseek')).toThrow('内置模板不可删除')
      const custom = saveProvider(env.db, env.dir, {
        name: '本地 Ollama',
        protocol: '本地服务',
        baseUrl: 'http://127.0.0.1:11434/v1',
        model: 'qwen2.5:14b',
      })
      expect(custom.isDefault).toBe(true)
      expect(getDefaultProviderWithSecret(env.db, env.dir)?.id).toBe(custom.id)
      expect(deleteProvider(env.db, env.dir, custom.id)).toEqual({ removed: true })
    } finally {
      env.close()
    }
  })

  it('向 OpenCode Go 发请求时附带 x-opencode-session 与 User-Agent，其他提供商不附带', async () => {
    const captured = []
    const origFetch = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      captured.push({ url: String(url), headers: init?.headers || {} })
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    try {
      await callProviderChat({
        provider: {
          id: 'builtin-opencode-go',
          protocol: 'OpenAI 兼容',
          baseUrl: 'https://opencode.ai/inference/go/openai/v1',
          model: 'deepseek-v4.1-flash',
          apiKey: 'oc_sk_dummy',
        },
        messages: [{ role: 'user', content: 'hi' }],
        sessionId: 'sess-abc-123',
      })
      await callProviderChat({
        provider: {
          id: 'builtin-deepseek',
          protocol: 'OpenAI 兼容',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
          apiKey: 'sk-dummy',
        },
        messages: [{ role: 'user', content: 'hi' }],
        sessionId: 'sess-abc-123',
      })
      expect(captured[0].headers['x-opencode-session']).toBe('sess-abc-123')
      expect(captured[0].headers['user-agent']).toBe('xuanshu-app/2.0')
      expect(captured[1].headers['x-opencode-session']).toBeUndefined()
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('流式聊天默认 max_tokens>=8192，正确提取 reasoning_content 与 finish_reason', async () => {
    let sentBody = null
    const origFetch = globalThis.fetch
    globalThis.fetch = async (_url, init) => {
      sentBody = JSON.parse(String(init?.body || '{}'))
      const sse = [
        'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"先看日主甲木"}}]}\n\n',
        'data: {"choices":[{"delta":{"reasoning_content":"，再看丙午流年"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"今年宜稳中求进"},"finish_reason":"length"}]}\n\n',
        'data: [DONE]\n\n',
      ].join('')
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sse))
          controller.close()
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      })
    }
    try {
      const reasoningChunks = []
      const deltas = []
      const res = await callProviderChat({
        provider: {
          id: 'builtin-opencode-go',
          protocol: 'OpenAI 兼容',
          baseUrl: 'https://opencode.ai/inference/go/openai/v1',
          model: 'deepseek-v4.1-flash',
          apiKey: 'oc_sk_dummy',
        },
        messages: [{ role: 'user', content: '分析 2026 运势' }],
        stream: true,
        onReasoning: (c) => reasoningChunks.push(c),
        onDelta: (c) => deltas.push(c),
      })
      expect(sentBody.max_tokens).toBeGreaterThanOrEqual(8192)
      expect(reasoningChunks.join('')).toBe('先看日主甲木，再看丙午流年')
      expect(deltas.join('')).toBe('今年宜稳中求进')
      expect(res.text).toBe('今年宜稳中求进')
      expect(res.reasoningText).toBe('先看日主甲木，再看丙午流年')
      expect(res.finishReason).toBe('length')
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('思考耗尽输出上限且无正文时返回空 text 与 finishReason=length', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = async () => {
      const sse = [
        'data: {"choices":[{"delta":{"role":"assistant","reasoning_content":"长推理…"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
        'data: [DONE]\n\n',
      ].join('')
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sse))
          controller.close()
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      })
    }
    try {
      const res = await callProviderChat({
        provider: {
          id: 'builtin-opencode-go',
          protocol: 'OpenAI 兼容',
          baseUrl: 'https://opencode.ai/inference/go/openai/v1',
          model: 'deepseek-v4.1-flash',
          apiKey: 'oc_sk_dummy',
        },
        messages: [{ role: 'user', content: '分析 2026 运势' }],
        stream: true,
      })
      expect(res.text).toBe('')
      expect(res.reasoningText).toBe('长推理…')
      expect(res.finishReason).toBe('length')
    } finally {
      globalThis.fetch = origFetch
    }
  })

  it('Anthropic max_tokens 映射为 length，无换行结尾 SSE 也能完整解析', async () => {
    const origFetch = globalThis.fetch
    globalThis.fetch = async () => {
      const sse = 'data: {"delta":{"text":"尾部内容","stop_reason":"max_tokens"}}'
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(sse))
          controller.close()
        },
      })
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      })
    }
    try {
      const res = await callProviderChat({
        provider: {
          id: 'custom-anthropic',
          protocol: 'Anthropic 原生',
          baseUrl: 'https://api.anthropic.com',
          model: 'claude-sonnet-4',
          apiKey: 'sk-ant-dummy',
        },
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
      })
      expect(res.text).toBe('尾部内容')
      expect(res.finishReason).toBe('length')
    } finally {
      globalThis.fetch = origFetch
    }
  })
})
