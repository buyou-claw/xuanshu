import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDesktopNotifyServer } from '../../xuanshu-desktop/src/notify-server.mjs'
import { openXuanshuDb } from '../src/db.mjs'
import { resolveNotifyChannel, sendDesktopNotification } from '../src/notify.mjs'
import { generateTouchEntry, updateSchedule } from '../src/touch.mjs'

const cleanups = []
afterEach(async () => {
  while (cleanups.length) {
    try { await cleanups.pop()() } catch { /* ignore */ }
  }
})

describe('desktop notification delivery', () => {
  it('拒绝非回环 notifyUrl，未配置时返回 off 通道', async () => {
    expect(resolveNotifyChannel({})).toBe('off')
    expect(resolveNotifyChannel({ enableOsNotify: true })).toBe('os-native')
    expect(resolveNotifyChannel({ notifyUrl: 'http://127.0.0.1:4999', notifyToken: 'tok' })).toBe('desktop-loopback')

    const nonLoopback = await sendDesktopNotification({
      title: '测试',
      notifyUrl: 'http://example.com:8080/v1/notify',
      notifyToken: 'tok',
    })
    expect(nonLoopback.delivered).toBe(false)
    expect(nonLoopback.reason).toMatch(/非回环/)

    const off = await sendDesktopNotification({ title: '测试' })
    expect(off.delivered).toBe(false)
    expect(off.channel).toBe('off')
  })

  it('端到端联通 xuanshu-desktop 回环 Bearer 端点与日课触达投递状态', async () => {
    const received = []
    const notifySrv = createDesktopNotifyServer({
      token: 'v2-tok-secret',
      showNotification: (payload, { onClick }) => {
        received.push(payload)
        onClick()
        return { shown: true }
      },
      onNavigateToday: (payload) => received.push({ clickedRoute: payload.targetRoute }),
    })
    const { url } = await notifySrv.listen()
    cleanups.push(() => notifySrv.close())

    // 错误令牌被拒
    const bad = await sendDesktopNotification({
      title: '早间日课',
      notifyUrl: url,
      notifyToken: 'wrong-token',
    })
    expect(bad.delivered).toBe(false)
    expect(bad.reason).toBe('unauthorized')

    // 正确令牌与日课触达集成
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-notify-'))
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    updateSchedule(handle.db, 'sch-rikke', { notifyEnabled: true, aiEnabled: false })
    const entry = await generateTouchEntry({
      db: handle.db,
      dataDir,
      horosaPort: 59996,
      kind: 'rikke',
      targetDate: '2026-12-24',
      aiEnabled: false,
      notify: { notifyUrl: url, notifyToken: 'v2-tok-secret' },
    })

    expect(entry.deliveryStatus).toBe('delivered')
    expect(received[0]).toMatchObject({ title: expect.stringContaining('早间日课'), targetRoute: '/' })
    expect(received[1]).toEqual({ clickedRoute: '/' })
  })
})
