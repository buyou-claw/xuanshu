import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import {
  bootstrapSingleInstance,
  buildServerInvocation,
  createDesktopNotifyServer,
  createDesktopSupervisor,
  parseServerReadyUrl,
} from '../src/index.mjs'

function makeFakeChild(pid = 1001) {
  const child = new EventEmitter()
  child.pid = pid
  child.stdout = new EventEmitter()
  child.stderr = new EventEmitter()
  child.kills = []
  child.exited = false
  child.kill = (sig) => {
    child.kills.push(sig)
    return true
  }
  return child
}

function makeFakeTimers() {
  let seq = 1
  const map = new Map()
  return {
    setTimeout(fn, ms) {
      const id = seq++
      map.set(id, { fn, ms })
      return id
    },
    clearTimeout(id) {
      map.delete(id)
    },
    runNext() {
      const entry = map.entries().next().value
      if (!entry) return false
      map.delete(entry[0])
      entry[1].fn()
      return true
    },
    pending: () => [...map.values()],
  }
}

describe('xuanshu-desktop ready-url & invocation', () => {
  it('只认 xuanshu-server 的回环 http 就绪行', () => {
    expect(parseServerReadyUrl('[xuanshu-server] 已就绪：http://127.0.0.1:4318 | home=E:\\x')).toBe('http://127.0.0.1:4318')
    expect(parseServerReadyUrl('[xuanshu-server] 已就绪：http://localhost:4399 | home=/tmp')).toBe('http://localhost:4399')
    expect(parseServerReadyUrl('[xuanshu-server] 已就绪：http://0.0.0.0:4318 | home=/tmp')).toBeNull()
    expect(parseServerReadyUrl('dsh web: http://127.0.0.1:19388')).toBeNull()
  })

  it('构建命令绝不包含 dsh 且拒绝非回环 host，并透传回环通知令牌环境变量', () => {
    const inv = buildServerInvocation({ serverEntry: 'packages/xuanshu-server/src/cli.mjs', home: 'E:\\home', port: 4322 })
    expect(inv.args.join(' ')).not.toMatch(/\bdsh\b/i)
    expect(inv.args).toContain('4322')
    expect(() => buildServerInvocation({ serverEntry: 'cli.mjs', home: 'E:\\home', host: '0.0.0.0' })).toThrow(/回环/)

    let capturedEnv = null
    const sup = createDesktopSupervisor({
      spawn: (_cmd, _args, opts) => {
        capturedEnv = opts.env
        return makeFakeChild(4001)
      },
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\home',
      notifyUrl: 'http://127.0.0.1:49999',
      notifyToken: 'desk-tok',
    })
    sup.start()
    expect(capturedEnv.XUANSHU_NOTIFY_URL).toBe('http://127.0.0.1:49999')
    expect(capturedEnv.XUANSHU_NOTIFY_TOKEN).toBe('desk-tok')
  })
})

describe('xuanshu-desktop supervisor state machine', () => {
  it('处理分片 stdout 就绪、崩溃退避重拉与达到上限后失败', () => {
    const children = []
    const states = []
    const timers = makeFakeTimers()
    const sup = createDesktopSupervisor({
      spawn: () => {
        const c = makeFakeChild(2000 + children.length)
        children.push(c)
        return c
      },
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers,
      restart: { baseMs: 100, maxMs: 500, maxAttempts: 3 },
      onState: (s) => states.push({ ...s }),
    })

    sup.start()
    children[0].stdout.emit('data', '[xuanshu-server] 已就绪：http://127.0.')
    children[0].stdout.emit('data', '0.1:4318 | schema=v2\n')
    expect(sup.getState()).toMatchObject({ phase: 'ready', url: 'http://127.0.0.1:4318', attempt: 0 })

    // 第 1 次崩溃 -> 100ms 退避
    children[0].emit('exit', 1, null)
    expect(sup.getState()).toMatchObject({ phase: 'restarting', attempt: 1, nextRetryMs: 100 })
    timers.runNext()
    expect(sup.getState().phase).toBe('starting')

    // 第 2 次崩溃 -> 200ms 退避
    children[1].emit('exit', 1, null)
    expect(sup.getState()).toMatchObject({ phase: 'restarting', attempt: 2, nextRetryMs: 200 })
    timers.runNext()

    // 第 3 次崩溃 -> failed，不再重试
    children[2].emit('exit', 1, null)
    expect(sup.getState().phase).toBe('failed')
    expect(timers.pending()).toHaveLength(0)
  })

  it('stop() 先发 SIGTERM 不触发重拉，超时才升级 SIGKILL（非 win32）', async () => {
    const child = makeFakeChild(3001)
    const timers = makeFakeTimers()
    const sup = createDesktopSupervisor({
      spawn: () => child,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers,
      platform: 'linux',
      stopTimeoutMs: 250,
    })

    sup.start()
    const stopping = sup.stop()
    expect(child.kills).toEqual(['SIGTERM'])
    // 模拟超时未退出 -> SIGKILL
    timers.runNext()
    expect(child.kills).toEqual(['SIGTERM', 'SIGKILL'])
    child.emit('exit', null, 'SIGKILL')
    const outcome = await stopping
    expect(outcome).toEqual({ stopped: true, forced: true })
    expect(sup.getState().phase).toBe('stopped')
    expect(timers.pending()).toHaveLength(0)
  })

  it('stop() 期间子进程触发 error 也能正常 resolve 不挂死', async () => {
    const child = makeFakeChild(3002)
    const timers = makeFakeTimers()
    const sup = createDesktopSupervisor({
      spawn: () => child,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers,
      stopTimeoutMs: 250,
    })
    sup.start()
    const stopping = sup.stop()
    child.emit('error', new Error('mock spawn failure'))
    expect(await stopping).toEqual({ stopped: true, forced: false })
    expect(sup.getState().phase).toBe('stopped')
  })

  it('非 win32 下 stop() 超时强杀时先调用 killTree 清理整棵进程树，已退出子进程不再误杀 PID', async () => {
    const child = makeFakeChild(3003)
    const timers = makeFakeTimers()
    const killedPids = []
    const sup = createDesktopSupervisor({
      spawn: () => child,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers,
      platform: 'linux',
      stopTimeoutMs: 200,
      killTree: (pid) => killedPids.push(pid),
    })
    sup.start()
    const stopping = sup.stop()
    expect(killedPids).toEqual([])
    timers.runNext()
    expect(killedPids).toEqual([3003])
    expect(child.kills).toEqual(['SIGTERM', 'SIGKILL'])
    child.emit('exit', null, 'SIGKILL')
    expect(await stopping).toEqual({ stopped: true, forced: true })

    // 已经具备 numeric exitCode 的子进程不应再执行 killTree
    const exitedChild = makeFakeChild(3004)
    exitedChild.exitCode = 0
    const timers2 = makeFakeTimers()
    const killedPids2 = []
    const sup2 = createDesktopSupervisor({
      spawn: () => exitedChild,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers: timers2,
      platform: 'linux',
      stopTimeoutMs: 200,
      killTree: (pid) => killedPids2.push(pid),
    })
    sup2.start()
    const stopping2 = sup2.stop()
    timers2.runNext()
    expect(killedPids2).toEqual([])
    exitedChild.emit('exit', 0, null)
    await stopping2
  })

  it('win32 下 stop() 即使子进程立刻退出，也必须已先触发 killTree(child.pid) 整树回收', async () => {
    const child = makeFakeChild(3005)
    child.kill = (sig) => {
      child.kills.push(sig)
      child.exitCode = 0
      child.emit('exit', 0, null)
      return true
    }
    const timers = makeFakeTimers()
    const killedPids = []
    const sup = createDesktopSupervisor({
      spawn: () => child,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers,
      platform: 'win32',
      stopTimeoutMs: 200,
      killTree: (pid) => killedPids.push(pid),
    })
    sup.start()
    const outcome = await sup.stop()
    expect(killedPids).toEqual([3005])
    expect(outcome).toEqual({ stopped: true, forced: false })
    expect(sup.getState().phase).toBe('stopped')
    expect(timers.pending()).toHaveLength(0)

    const exitedChild = makeFakeChild(3006)
    exitedChild.exitCode = 0
    const killedPids2 = []
    const sup2 = createDesktopSupervisor({
      spawn: () => exitedChild,
      serverEntry: 'packages/xuanshu-server/src/cli.mjs',
      home: 'E:\\qa-home',
      timers: makeFakeTimers(),
      platform: 'win32',
      stopTimeoutMs: 200,
      killTree: (pid) => killedPids2.push(pid),
    })
    sup2.start()
    const stopping2 = sup2.stop()
    expect(killedPids2).toEqual([])
    exitedChild.emit('exit', 0, null)
    await stopping2
  })
})

describe('xuanshu-desktop single-instance & notify-server', () => {
  it('单实例锁：第二实例立即 quit 且不启动服务，第一实例收到 second-instance 唤出窗口', () => {
    const handlers = {}
    let started = 0
    let focused = 0
    let quit = 0
    const app1 = {
      requestSingleInstanceLock: () => true,
      on: (ev, fn) => { handlers[ev] = fn },
      quit: () => { quit++ },
    }
    expect(bootstrapSingleInstance({ app: app1, start: () => started++, showExisting: () => focused++ })).toEqual({ first: true, started: true })
    handlers['second-instance']()
    expect(started).toBe(1)
    expect(focused).toBe(1)
    expect(quit).toBe(0)

    const app2 = { requestSingleInstanceLock: () => false, on: () => {}, quit: () => { quit++ } }
    expect(bootstrapSingleInstance({ app: app2, start: () => started++, showExisting: () => focused++ })).toEqual({ first: false, started: false })
    expect(started).toBe(1)
    expect(quit).toBe(1)
  })

  it('回环通知端点：Bearer 鉴权 + 点击回调默认导航今日（/）', async () => {
    let clicked = null
    const notify = createDesktopNotifyServer({
      token: 'secret-tok-123',
      showNotification: (payload, { onClick }) => {
        onClick()
        return { shown: true }
      },
      onNavigateToday: (payload) => { clicked = payload },
    })
    const { url } = await notify.listen()
    try {
      const unauth = await fetch(`${url}/v1/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '测试' }),
      })
      expect(unauth.status).toBe(401)

      const ok = await fetch(`${url}/v1/notify`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer secret-tok-123' },
        body: JSON.stringify({ title: '早间日课', body: '已就绪' }),
      })
      expect(ok.status).toBe(200)
      expect(await ok.json()).toEqual({ ok: true, delivered: true })
      expect(clicked).toMatchObject({ title: '早间日课', targetRoute: '/' })
    } finally {
      await notify.close()
    }
  })
})
