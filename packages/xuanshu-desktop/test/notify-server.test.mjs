import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

let fakePorts = []
let createdServers = []

vi.mock('node:http', () => ({
  createServer: () => {
    const server = new EventEmitter()
    let index = 0
    let currentPort = 0
    server.calls = []
    server.closes = 0
    server.listen = (port, host, cb) => {
      server.calls.push({ port, host })
      currentPort = port === 0 ? (fakePorts[index++] ?? 0) : port
      queueMicrotask(() => cb?.())
      return server
    }
    server.address = () => ({ port: currentPort })
    server.closeAllConnections = () => {}
    server.close = (cb) => {
      server.closes += 1
      queueMicrotask(() => cb?.())
      return server
    }
    createdServers.push(server)
    return server
  },
}))

const { createDesktopNotifyServer } = await import('../src/notify-server.mjs')

beforeEach(() => {
  fakePorts = []
  createdServers = []
})

describe('notify-server unsafe browser port avoidance', () => {
  it('port: 0 随机绑定时复用 listenAvoidingUnsafePorts 跳过禁用端口', async () => {
    fakePorts = [6000, 6667, 48123]
    const notify = createDesktopNotifyServer({
      token: 'secret-tok',
      showNotification: () => ({ shown: true }),
    })
    const info = await notify.listen()
    expect(info).toEqual({ url: 'http://127.0.0.1:48123', port: 48123 })
    expect(createdServers).toHaveLength(1)
    expect(createdServers[0].calls).toEqual([
      { port: 0, host: '127.0.0.1' },
      { port: 0, host: '127.0.0.1' },
      { port: 0, host: '127.0.0.1' },
    ])
    expect(createdServers[0].closes).toBe(2)
    await notify.close()
  })

  it('连续命中禁用端口时拒绝返回禁用地址并抛错', async () => {
    fakePorts = Array(20).fill(10080)
    const notify = createDesktopNotifyServer({
      token: 'secret-tok',
      showNotification: () => ({ shown: true }),
    })
    await expect(notify.listen()).rejects.toThrow(/浏览器禁用端口/)
    await notify.close()
  })
})
