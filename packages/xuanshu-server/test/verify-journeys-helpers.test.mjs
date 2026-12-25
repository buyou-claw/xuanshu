import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  assertNoSecrets,
  readHorosaMcpToken,
  redactText,
  redactValue,
} from '../../../.agents/skills/verify-xuanshu-v2/scripts/lib/redact.mjs'
import {
  resolveRealLlmConfig,
  validateRealLlmConfig,
} from '../../../.agents/skills/verify-xuanshu-v2/scripts/lib/real-llm-smoke.mjs'
import {
  MOCK_HOROSA_TOOLS,
  startMockHorosaMcp,
} from '../../../.agents/skills/verify-xuanshu-v2/scripts/lib/mock-mcp.mjs'

const tempDirs = []
const closers = []

function makeTempDir(prefix = 'xs-verify-helper-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (closers.length) {
    try { await closers.pop()() } catch { /* ignore */ }
  }
  while (tempDirs.length) {
    rmSync(tempDirs.pop(), { recursive: true, force: true })
  }
})

describe('verify-xuanshu-v2 · redact helpers (#108)', () => {
  it('redacts exact secrets, Bearer tokens, sk- keys, notify tokens, and sensitive key/value pairs', () => {
    const apiKey = 'sk-proj-RealSecretKey1234567890'
    const bearer = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.tokentoken'
    const mcpToken = 'mcpTok_AbCdEfGhIjKlMnOpQrStUvWx'
    const input = [
      `apiKey=${apiKey}`,
      `Authorization: Bearer ${bearer}`,
      `x-api-key: "custom-secret-val"`,
      `horosa-mcp.token=${mcpToken}`,
      `notify=nt-verify-abcdef1234567890`,
    ].join('\n')

    const clean = redactText(input, [apiKey, mcpToken])
    expect(clean).not.toContain(apiKey)
    expect(clean).not.toContain(bearer)
    expect(clean).not.toContain(mcpToken)
    expect(clean).not.toContain('custom-secret-val')
    expect(clean).not.toContain('nt-verify-abcdef1234567890')
    expect(clean).toContain('[REDACTED')
  })

  it('redacts nested objects/arrays and sensitive property names without mutating input or leaking on circular refs', () => {
    const secret = 'tok-super-secret-value-9988'
    const obj = {
      ok: true,
      apiKey: 'plain-key',
      nested: {
        authorization: 'Bearer abcdef123456789',
        note: `error while using ${secret}`,
      },
      items: [{ token: 'inline-token-xyz' }, `raw:${secret}`],
    }
    obj.self = obj

    const redacted = redactValue(obj, [secret])
    expect(redacted.ok).toBe(true)
    expect(redacted.apiKey).toBe('[REDACTED]')
    expect(redacted.nested.authorization).toBe('[REDACTED]')
    expect(redacted.nested.note).not.toContain(secret)
    expect(redacted.items[0].token).toBe('[REDACTED]')
    expect(redacted.items[1]).not.toContain(secret)
    expect(redacted.self).toBe('[Circular]')
    expect(obj.apiKey).toBe('plain-key')
  })

  it('assertNoSecrets throws without echoing the secret when leakage is detected', () => {
    const secret = 'sk-leak-check-998877665544'
    expect(() => assertNoSecrets({ msg: `leaked ${secret}` }, [secret], 'report.json')).toThrow(/report\.json/)
    try {
      assertNoSecrets({ msg: `leaked ${secret}` }, [secret], 'report.json')
    } catch (err) {
      expect(String(err)).not.toContain(secret)
    }
    expect(() => assertNoSecrets({ msg: 'clean Bearer [REDACTED]' }, [secret], 'report.json')).not.toThrow()
    expect(() => assertNoSecrets({ msg: 'Bearer realLeakTokenValue9988' }, [], 'logs')).toThrow(/logs/)
  })

  it('readHorosaMcpToken returns trimmed token from isolated dataDir or null when absent', () => {
    const dataDir = makeTempDir('xs-mcp-tok-')
    expect(readHorosaMcpToken(dataDir)).toBeNull()
    mkdirSync(join(dataDir, 'credentials'), { recursive: true })
    writeFileSync(join(dataDir, 'credentials', 'horosa-mcp.token'), '  tok-from-file-123456\n', 'utf8')
    expect(readHorosaMcpToken(dataDir)).toBe('tok-from-file-123456')
  })
})

describe('verify-xuanshu-v2 · real-LLM config validation (#108)', () => {
  it('fails loudly with missing field details when no config or env credentials are provided', () => {
    expect(() => resolveRealLlmConfig({ args: ['--with-real-llm'], env: {} })).toThrow(/XUANSHU_REAL_LLM/)
    expect(() => resolveRealLlmConfig({ args: ['--with-real-llm'], env: { XUANSHU_REAL_LLM_BASE_URL: 'https://example.com/v1' } }))
      .toThrow(/apiKey|XUANSHU_REAL_LLM_API_KEY/)
  })

  it('rejects config paths pointing inside ~/.dsh without reading them', () => {
    const fakeHome = makeTempDir('xs-fake-home-')
    const dshConfig = join(fakeHome, '.dsh', 'providers.json')
    mkdirSync(join(fakeHome, '.dsh'), { recursive: true })
    writeFileSync(dshConfig, JSON.stringify({ apiKey: 'sk-never-read' }), 'utf8')

    expect(() => resolveRealLlmConfig({
      args: ['--with-real-llm', '--llm-config', dshConfig],
      env: {},
      homedirPath: fakeHome,
    })).toThrow(/\.dsh/)
  })

  it('rejects invalid JSON, unsupported protocol, invalid baseUrl, and missing apiKey without echoing secret values', () => {
    const dir = makeTempDir('xs-llm-cfg-')
    const badJsonPath = join(dir, 'bad.json')
    writeFileSync(badJsonPath, '{broken', 'utf8')
    expect(() => resolveRealLlmConfig({ args: ['--with-real-llm', '--llm-config', badJsonPath], env: {} }))
      .toThrow(/JSON/)

    expect(() => validateRealLlmConfig({
      protocol: 'UnknownProto',
      baseUrl: 'https://example.com/v1',
      model: 'm1',
      apiKey: 'sk-should-not-echo-12345',
    }, 'test')).toThrow(/protocol/)

    try {
      validateRealLlmConfig({
        protocol: 'OpenAI 兼容',
        baseUrl: 'ftp://invalid.local/v1',
        model: 'm1',
        apiKey: 'sk-should-not-echo-12345',
      }, 'test')
    } catch (err) {
      expect(String(err)).toMatch(/baseUrl/)
      expect(String(err)).not.toContain('sk-should-not-echo-12345')
    }

    expect(() => validateRealLlmConfig({
      protocol: 'OpenAI 兼容',
      baseUrl: 'https://example.com/v1',
      model: 'm1',
      apiKey: '',
    }, 'test')).toThrow(/apiKey/)
  })

  it('accepts valid JSON config file and valid env config (allowing empty apiKey for 本地服务)', () => {
    const dir = makeTempDir('xs-llm-ok-')
    const cfgPath = join(dir, 'llm.json')
    writeFileSync(cfgPath, JSON.stringify({
      name: 'CI Isolated LLM',
      protocol: 'Anthropic 原生',
      baseUrl: 'http://127.0.0.1:9999/',
      model: 'claude-test',
      apiKey: 'sk-ant-isolated-123456',
    }), 'utf8')
    const fromFile = resolveRealLlmConfig({ args: ['--with-real-llm', '--llm-config', cfgPath], env: {} })
    expect(fromFile).toMatchObject({
      name: 'CI Isolated LLM',
      protocol: 'Anthropic 原生',
      baseUrl: 'http://127.0.0.1:9999',
      model: 'claude-test',
      apiKey: 'sk-ant-isolated-123456',
    })

    const fromEnv = resolveRealLlmConfig({
      args: ['--with-real-llm'],
      env: {
        XUANSHU_REAL_LLM_BASE_URL: 'http://127.0.0.1:11434/v1',
        XUANSHU_REAL_LLM_MODEL: 'qwen2.5:14b',
        XUANSHU_REAL_LLM_PROTOCOL: '本地服务',
      },
    })
    expect(fromEnv.protocol).toBe('本地服务')
    expect(fromEnv.apiKey).toBe('')
  })
})

describe('verify-xuanshu-v2 · mock MCP helper (#108)', () => {
  it('responds to probe, initialize, tools/list, and tools/call for bazi/huangli/relative/qimen', async () => {
    const mcp = await startMockHorosaMcp()
    closers.push(() => mcp.close())

    const probeRes = await fetch(`${mcp.url}/mcp`)
    expect(probeRes.status).toBe(405)
    expect(probeRes.headers.get('allow')).toContain('POST')

    const initRes = await fetch(`${mcp.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    })
    expect(initRes.status).toBe(200)
    const sessionId = initRes.headers.get('mcp-session-id')
    expect(sessionId).toBeTruthy()

    const listRes = await fetch(`${mcp.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    })
    const listJson = await listRes.json()
    expect(listJson.result.tools).toHaveLength(MOCK_HOROSA_TOOLS.length)

    const baziRes = await fetch(`${mcp.url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'horosa_cn_bazi_birth', arguments: { date: '1998-11-23', time: '14:25:00' } },
      }),
    })
    const baziEnv = JSON.parse((await baziRes.json()).result.content[0].text)
    expect(baziEnv.ok).toBe(true)
    expect(baziEnv.data.bazi.fourColumns.day.ganzi).toBe('甲午')
    expect(mcp.called.some((c) => c.name === 'horosa_cn_bazi_birth')).toBe(true)
  })
})
