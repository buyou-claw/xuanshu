import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  isUnsafeBrowserPort,
  listenAvoidingUnsafePorts,
  MAX_EPHEMERAL_PORT_RETRIES,
  UNSAFE_BROWSER_PORTS,
} from '../src/index.mjs'

function makeFakeServer(ports, { failOnAttempt } = {}) {
  const server = new EventEmitter()
  let index = 0
  let currentPort = 0
  server.calls = []
  server.closes = 0
  server.listen = (port, host, cb) => {
    const attempt = server.calls.length
    server.calls.push({ port, host })
    if (failOnAttempt === attempt) {
      queueMicrotask(() => server.emit('error', Object.assign(new Error('EADDRINUSE'), { code: 'EADDRINUSE' })))
      return server
    }
    currentPort = port === 0 ? (ports[index++] ?? 0) : port
    queueMicrotask(() => cb?.())
    return server
  }
  server.address = () => ({ port: currentPort })
  server.close = (cb) => {
    server.closes += 1
    queueMicrotask(() => cb?.())
    return server
  }
  return server
}

describe('xuanshu-core · net unsafe browser port guard', () => {
  it('准确识别 WHATWG Fetch 禁用端口与正常端口', () => {
    expect(UNSAFE_BROWSER_PORTS).toBeInstanceOf(Set)
    expect(MAX_EPHEMERAL_PORT_RETRIES).toBe(16)
    for (const bad of [1, 22, 53, 6000, 6566, 6665, 6667, 6669, 6697, 10080]) {
      expect(isUnsafeBrowserPort(bad)).toBe(true)
      expect(isUnsafeBrowserPort(String(bad))).toBe(true)
    }
    for (const ok of [0, 80, 443, 4318, 8765, 48123]) {
      expect(isUnsafeBrowserPort(ok)).toBe(false)
    }
  })

  it('port === 0 时自动关闭并重试绕过浏览器禁用端口', async () => {
    const server = makeFakeServer([6000, 6667, 48123])
    await listenAvoidingUnsafePorts(server, 0, '127.0.0.1')
    expect(server.calls).toEqual([
      { port: 0, host: '127.0.0.1' },
      { port: 0, host: '127.0.0.1' },
      { port: 0, host: '127.0.0.1' },
    ])
    expect(server.closes).toBe(2)
    expect(server.address().port).toBe(48123)
  })

  it('连续分配到禁用端口达到上限后抛错并清理每次试探句柄', async () => {
    const server = makeFakeServer(Array(MAX_EPHEMERAL_PORT_RETRIES + 2).fill(6665))
    await expect(listenAvoidingUnsafePorts(server, 0, '127.0.0.1')).rejects.toThrow(
      `连续 ${MAX_EPHEMERAL_PORT_RETRIES} 次分配到浏览器禁用端口`,
    )
    expect(server.calls).toHaveLength(MAX_EPHEMERAL_PORT_RETRIES)
    expect(server.closes).toBe(MAX_EPHEMERAL_PORT_RETRIES)
  })

  it('显式指定端口时不重试，直接绑定一次', async () => {
    const server = makeFakeServer([48123])
    await listenAvoidingUnsafePorts(server, 6000, '127.0.0.1')
    expect(server.calls).toEqual([{ port: 6000, host: '127.0.0.1' }])
    expect(server.closes).toBe(0)
    expect(server.address().port).toBe(6000)
  })

  it('监听触发 error 事件时立即 reject 且成功监听后无残留监听器', async () => {
    const failing = makeFakeServer([48123], { failOnAttempt: 0 })
    await expect(listenAvoidingUnsafePorts(failing, 0, '127.0.0.1')).rejects.toThrow(/EADDRINUSE/)

    const ok = makeFakeServer([48123])
    await listenAvoidingUnsafePorts(ok, 0, '127.0.0.1')
    expect(ok.listenerCount('error')).toBe(0)
  })
})
