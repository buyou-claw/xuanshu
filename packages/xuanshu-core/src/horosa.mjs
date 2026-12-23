/**
 * T03 · 玄学底座（horosa-skill v0.57.0 目标）回环四态探针与 MCP 工具调用。
 *
 * 纪律（ADR-0008 / ADR-0018）：
 *   - 只连本机回环（127.0.0.1 / localhost / ::1）；
 *   - 四态词表：free / horosa-ready / occupied-foreign / probe-failed；
 *   - 底座未启动或故障时绝不抛错拖垮应用。
 */
import http from 'node:http'
import net from 'node:net'
import { HOROSA_PORT } from './constants.mjs'

export const HOROSA_TARGET_VERSION = 'v0.57.0'
export const HOROSA_REFERENCE_SPEC = 'Horosa-Windows v3.17.0'
export const HOROSA_MCP_PATH = '/mcp'
export const HOROSA_BAZI_TOOL = 'horosa_cn_bazi_birth'
export const HOROSA_HUANGLI_TOOL = 'horosa_cn_huangli'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1'])

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host ?? '').trim().toLowerCase())
}

function isPortListening(host, port, timeoutMs = 600) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port })
    const done = (busy) => {
      try { socket.destroy() } catch { /* ignore */ }
      resolve(busy)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })
}

function probeHttp(host, port, path, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false
    const req = http.request(
      { host, port, path, method: 'GET', agent: false, headers: { accept: 'application/json, text/event-stream' } },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => { if (body.length < 2048) body += chunk })
        res.on('end', () => {
          if (settled) return
          settled = true
          resolve({ status: res.statusCode, headers: res.headers, body })
        })
        res.on('error', () => { if (!settled) { settled = true; resolve({ error: 'read-error' }) } })
      },
    )
    req.setTimeout(timeoutMs, () => {
      try { req.destroy() } catch { /* ignore */ }
      if (!settled) { settled = true; resolve({ error: 'ETIMEDOUT' }) }
    })
    req.on('error', (err) => {
      if (!settled) { settled = true; resolve({ error: err.code || err.message }) }
    })
    req.end()
  })
}

export async function checkHorosaEndpoint({ host = '127.0.0.1', port = HOROSA_PORT, path = HOROSA_MCP_PATH } = {}) {
  const url = `http://${host}:${port}${path}`
  if (!isLoopbackHost(host)) {
    return {
      ok: false,
      verdict: 'probe-failed',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      detail: `拒绝非回环地址（${host}），玄学底座仅允许本机回环访问。`,
    }
  }
  const resp = await probeHttp(host, port, path)
  if (resp.error) {
    if (resp.error === 'ECONNREFUSED') {
      return {
        ok: true,
        verdict: 'free',
        url,
        targetVersion: HOROSA_TARGET_VERSION,
        referenceSpec: HOROSA_REFERENCE_SPEC,
        detail: '本机 8765 端口空闲，底座服务尚未启动。',
      }
    }
    const busy = await isPortListening(host, port)
    return {
      ok: false,
      verdict: busy ? 'probe-failed' : 'free',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      detail: busy ? '端口已监听但未返回可判定响应。' : '本机底座端口当前空闲。',
    }
  }
  const hasMcpHeader = Boolean(resp.headers?.['mcp-session-id'])
  const allowPost = resp.status === 405 && /post/i.test(String(resp.headers?.allow || ''))
  const looksJsonRpc = /"jsonrpc"|"result"|"error"/.test(resp.body || '')
  if (hasMcpHeader || allowPost || looksJsonRpc) {
    return {
      ok: true,
      verdict: 'horosa-ready',
      url,
      targetVersion: HOROSA_TARGET_VERSION,
      referenceSpec: HOROSA_REFERENCE_SPEC,
      detail: '玄学底座已就绪（回环 MCP 服务正常响应）。',
    }
  }
  return {
    ok: false,
    verdict: 'occupied-foreign',
    url,
    targetVersion: HOROSA_TARGET_VERSION,
    referenceSpec: HOROSA_REFERENCE_SPEC,
    detail: `端口 ${port} 已被其他服务占用（HTTP ${resp.status}）。`,
  }
}

function parseSseOrJson(text) {
  const lines = String(text || '').split(/\r?\n/)
  for (const line of lines) {
    if (!line.startsWith('data:')) continue
    const raw = line.slice(5).trim()
    if (!raw) continue
    try { return JSON.parse(raw) } catch { /* continue */ }
  }
  try { return JSON.parse(text) } catch { return null }
}

export async function callHorosaMcpTool({ name, args = {}, host = '127.0.0.1', port = HOROSA_PORT, path = HOROSA_MCP_PATH, timeoutMs = 15_000 }) {
  if (!isLoopbackHost(host)) return { ok: false, error: 'NON_LOOPBACK_FORBIDDEN', detail: '仅允许本机回环调用。' }
  const url = `http://${host}:${port}${path}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const initRes = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'xuanshu-v2', version: '2.0.0' } },
      }),
      signal: ctrl.signal,
    })
    if (!initRes.ok) return { ok: false, error: `HTTP_${initRes.status}`, detail: '底座握手失败。' }
    const sessionId = initRes.headers.get('mcp-session-id')
    if (!sessionId) return { ok: false, error: 'NO_SESSION_ID', detail: '底座未返回会话标识。' }
    await initRes.text().catch(() => {})

    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'mcp-session-id': sessionId },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }),
      signal: ctrl.signal,
    }).catch(() => {})

    const callRes = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': sessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
      signal: ctrl.signal,
    })
    const rawText = await callRes.text()
    const rpc = parseSseOrJson(rawText)
    const contentText = rpc?.result?.content?.find((c) => c.type === 'text')?.text
    const envelope = contentText ? JSON.parse(contentText) : (rpc?.result?.structuredContent ?? rpc?.result ?? null)
    if (!envelope) return { ok: false, error: 'INVALID_ENVELOPE', detail: '底座未返回有效结果信封。' }
    return { ok: true, envelope }
  } catch (error) {
    return { ok: false, error: 'UNAVAILABLE', detail: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}
