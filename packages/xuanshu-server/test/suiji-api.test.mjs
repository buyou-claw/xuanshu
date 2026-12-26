import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSuijiEntries, openXuanshuDb } from '@xuanshu/core'
import { runCli, runCliInProcess } from '../../xuanshu-cli/test/helpers/run-cli.mjs'
import { createXuanshuServer } from '../src/server.mjs'

const tempDirs = []
const servers = []

function makeTempDir(prefix = 'xuanshu-suiji-api-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const srv of servers.splice(0)) {
    await srv.close()
  }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('xuanshu-server · GET /api/suiji 只读共享单真源', () => {
  it('CLI 刚写入的随记立即可通过 GET /api/suiji 读取，严格隔离他人档案且不影响事记/谱/底稿', async () => {
    const root = makeTempDir()
    const home = join(root, 'home')
    const backupTarget = join(root, 'backups')
    const srv = await createXuanshuServer({ home, port: 0, dev: true })
    servers.push(srv)

    const env = {
      HOROSA_RUNTIME_ROOT: join(home, 'no-horosa-runtime'),
      XUANSHU_CACHE_DIR: join(home, 'no-horosa-cache'),
    }

    const initialRes = await fetch(`${srv.url}/api/suiji`)
    expect(initialRes.status).toBe(200)
    expect(await initialRes.json()).toEqual({ ok: true, profileId: 'self', entries: [] })

    const addSelf = await runCli(
      ['suiji', 'add', '--content', '晚间散步与复盘思路清晰', '--date', '2026-12-20', '--tags', '工作,复盘', '--home', home],
      { env },
    )
    expect(addSelf.exitCode).toBe(0)
    const selfId = addSelf.json.data.entry.id

    const addOld = await runCliInProcess(
      ['suiji', 'add', '--content', '月初记录', '--date', '2026-12-01', '--tags', '日常', '--home', home],
      { env },
    )
    expect(addOld.exitCode).toBe(0)

    const addPartner = await runCliInProcess(
      ['suiji', 'add', '--content', '他人私密随记复盘', '--date', '2026-12-20', '--tags', '复盘', '--profile', 'partner', '--home', home],
      { env },
    )
    expect(addPartner.exitCode).toBe(0)
    const partnerId = addPartner.json.data.entry.id

    // 默认 self 只读列表绝不泄漏 partner
    const selfRes = await fetch(`${srv.url}/api/suiji`)
    expect(selfRes.status).toBe(200)
    const selfBody = await selfRes.json()
    expect(selfBody.ok).toBe(true)
    expect(selfBody.profileId).toBe('self')
    expect(selfBody.entries.map((e) => e.id)).toEqual([selfId, addOld.json.data.entry.id])

    // 查询参数过滤
    const filteredRes = await fetch(
      `${srv.url}/api/suiji?from=2026-12-10&to=2026-12-25&tag=${encodeURIComponent('复盘')}&q=${encodeURIComponent('散步')}&limit=5`,
    )
    expect(filteredRes.status).toBe(200)
    const filteredBody = await filteredRes.json()
    expect(filteredBody.entries.map((e) => e.id)).toEqual([selfId])

    // 显式指定他人档案
    const partnerRes = await fetch(`${srv.url}/api/suiji?profileId=partner`)
    expect(partnerRes.status).toBe(200)
    const partnerBody = await partnerRes.json()
    expect(partnerBody.profileId).toBe('partner')
    expect(partnerBody.entries.map((e) => e.id)).toEqual([partnerId])

    // 非法参数返回 400
    const badProfile = await fetch(`${srv.url}/api/suiji?profileId=${encodeURIComponent('../etc')}`)
    expect(badProfile.status).toBe(400)
    const badDate = await fetch(`${srv.url}/api/suiji?from=bad-date`)
    expect(badDate.status).toBe(400)

    // 与事记 / 谱 / 底稿互不混杂
    const shijiBody = await (await fetch(`${srv.url}/api/shiji`)).json()
    expect(shijiBody.entries).toEqual([])
    const puBody = await (await fetch(`${srv.url}/api/pu`)).json()
    expect(puBody.pus).toEqual([])
    const digaoBody = await (await fetch(`${srv.url}/api/digao`)).json()
    expect(digaoBody.rawMarkdown).not.toContain('晚间散步与复盘思路清晰')

    // 备份经 WAL checkpoint 后涵盖随记且 SHA256 一致
    const backupRes = await fetch(`${srv.url}/api/data/backup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetDir: backupTarget }),
    })
    expect(backupRes.status).toBe(200)
    const backup = await backupRes.json()
    const sums = readFileSync(backup.shaFile, 'utf8').trim().split('\n')
    const dbLine = sums.find((line) => line.endsWith('  xuanshu.db'))
    expect(dbLine).toBeTruthy()
    const [expectedHash] = dbLine.split('  ')
    const backupDbPath = join(backup.backupRoot, 'xuanshu.db')
    expect(createHash('sha256').update(readFileSync(backupDbPath)).digest('hex')).toBe(expectedHash)

    const restored = openXuanshuDb({ dbPath: backupDbPath })
    try {
      expect(listSuijiEntries(restored.db, { profileId: 'self' }).map((e) => e.id)).toEqual([
        selfId,
        addOld.json.data.entry.id,
      ])
      expect(listSuijiEntries(restored.db, { profileId: 'partner' }).map((e) => e.id)).toEqual([partnerId])
    } finally {
      restored.close()
    }
  })
})
