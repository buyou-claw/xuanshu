import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openXuanshuDb } from '@xuanshu/core'
import { runCli, runCliInProcess } from './helpers/run-cli.mjs'

const tempDirs = []
function makeTempDir(prefix = 'xuanshu-cli-suiji-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function envFor(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-horosa-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-horosa-cache'),
  }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('xuanshu-cli · suiji 命令集', () => {
  it('空 home 下 list/search 纯只读不建库；add 免确认直写且绝不拉起 horosa，严格按主视角隔离', async () => {
    const home = makeTempDir('xs-suiji-add-')
    const dataDir = join(home, 'xuanshu')
    const dbPath = join(dataDir, 'xuanshu.db')
    const env = envFor(home)

    const emptyList = await runCli(['suiji', 'list', '--home', home], { env })
    expect(emptyList.exitCode).toBe(0)
    expect(emptyList.json.ok).toBe(true)
    expect(emptyList.json.command).toBe('suiji.list')
    expect(emptyList.json.responseStyle).toBe('receipt')
    expect(emptyList.json.data.items).toEqual([])
    expect(existsSync(dbPath)).toBe(false)

    const emptySearch = await runCliInProcess(['suiji', 'search', '--query', '睡眠', '--home', home], { env })
    expect(emptySearch.exitCode).toBe(0)
    expect(emptySearch.json.data.items).toEqual([])
    expect(existsSync(dbPath)).toBe(false)

    // 藏库 --mount 拦截
    const blocked = await runCliInProcess(['suiji', 'list', '--mount', 'cang-private', '--home', home], { env })
    expect(blocked.exitCode).toBe(2)
    expect(blocked.json.error.code).toBe('POLICY_BLOCKED')

    // Tier 1 直写 self
    const addSelf = await runCli(
      ['suiji', 'add', '--content', '今天下午复盘节奏很稳', '--date', '2026-12-20', '--tags', '工作,复盘,工作', '--home', home],
      { env },
    )
    expect(addSelf.exitCode).toBe(0)
    expect(addSelf.json.ok).toBe(true)
    expect(addSelf.json.command).toBe('suiji.add')
    expect(addSelf.json.responseStyle).toBe('receipt')
    expect(addSelf.json.confirmation).toBeNull()
    expect(addSelf.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(addSelf.json.data.entry.tags).toEqual(['工作', '复盘'])
    const selfId = addSelf.json.data.entry.id

    // 未启动 horosa、未生成任何 horosa 租约目录/文件
    expect(existsSync(join(dataDir, 'horosa'))).toBe(false)
    expect(existsSync(join(dataDir, 'horosa-lease.json'))).toBe(false)

    // 显式记到 partner，当次结束后无状态自动回到 self
    const addPartner = await runCliInProcess(
      ['suiji', 'add', '--content', '伴侣今天去复诊一切顺利', '--date', '2026-12-20', '--tags', '复盘', '--profile', 'partner', '--home', home],
      { env },
    )
    expect(addPartner.exitCode).toBe(0)
    expect(addPartner.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'partner' })
    expect(addPartner.json.data.entry.profileId).toBe('partner')
    const partnerId = addPartner.json.data.entry.id

    // 默认 list 与 search 均只返回 self，绝不泄漏 partner
    const listSelf = await runCliInProcess(['suiji', 'list', '--home', home], { env })
    expect(listSelf.exitCode).toBe(0)
    expect(listSelf.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'self' })
    expect(listSelf.json.data.items.map((x) => x.id)).toEqual([selfId])

    const searchSelf = await runCliInProcess(
      ['suiji', 'search', '--query', '复', '--from', '2026-12-19', '--to', '2026-12-21', '--tag', '复盘', '--home', home],
      { env },
    )
    expect(searchSelf.exitCode).toBe(0)
    expect(searchSelf.json.data.items.map((x) => x.id)).toEqual([selfId])

    const listPartner = await runCliInProcess(['suiji', 'list', '--profile', 'partner', '--home', home], { env })
    expect(listPartner.exitCode).toBe(0)
    expect(listPartner.json.perspective).toEqual({ id: 'self', autoReset: true, targetId: 'partner' })
    expect(listPartner.json.data.items.map((x) => x.id)).toEqual([partnerId])

    // 参数校验
    const badDate = await runCliInProcess(['suiji', 'add', '--content', 'bad', '--date', '2026-02-30', '--home', home], { env })
    expect(badDate.exitCode).toBe(2)
    const badProfile = await runCliInProcess(['suiji', 'add', '--content', 'bad', '--profile', '../escape', '--home', home], { env })
    expect(badProfile.exitCode).toBe(2)
    const missingQuery = await runCliInProcess(['suiji', 'search', '--home', home], { env })
    expect(missingQuery.exitCode).toBe(2)
    expect(missingQuery.json.error.code).toBe('INVALID_ARGS')
  })

  it('suiji delete 强制两段式确认：无 token 零写入，mismatch/expired/replay 一律 exit 2', async () => {
    const home = makeTempDir('xs-suiji-del-')
    const dbPath = join(home, 'xuanshu', 'xuanshu.db')
    const env = envFor(home)

    const a = await runCliInProcess(['suiji', 'add', '--content', '待删随记 A', '--date', '2026-12-22', '--home', home], { env })
    const b = await runCliInProcess(['suiji', 'add', '--content', '保留随记 B', '--date', '2026-12-23', '--home', home], { env })
    const idA = a.json.data.entry.id
    const idB = b.json.data.entry.id

    const missing = await runCliInProcess(['suiji', 'delete', '--id', 'suiji-nope', '--home', home], { env })
    expect(missing.exitCode).toBe(2)
    expect(missing.json.error.code).toBe('NOT_FOUND')

    // 预览阶段零写入
    const preview = await runCliInProcess(['suiji', 'delete', '--id', idA, '--home', home], { env })
    expect(preview.exitCode).toBe(0)
    expect(preview.json.data.applied).toBe(false)
    expect(preview.json.confirmation.required).toBe(true)
    expect(preview.json.confirmation.action).toBe('suiji.delete')
    expect(preview.json.confirmation.targetId).toBe(idA)
    const token = preview.json.confirmation.token

    const stillThere = await runCliInProcess(['suiji', 'list', '--home', home], { env })
    expect(stillThere.json.data.items.map((x) => x.id).sort()).toEqual([idA, idB].sort())

    // 目标不匹配拒绝
    const mismatch = await runCliInProcess(['suiji', 'delete', '--id', idB, '--confirm', token, '--home', home], { env })
    expect(mismatch.exitCode).toBe(2)
    expect(mismatch.json.error.code).toBe('CONFIRM_MISMATCH')

    // 过期凭证拒绝
    const expiredPreview = await runCliInProcess(['suiji', 'delete', '--id', idB, '--home', home], { env })
    const expiredToken = expiredPreview.json.confirmation.token
    const handle = openXuanshuDb({ dbPath })
    handle.db.prepare('UPDATE agent_confirm_tokens SET expires_at = ? WHERE token = ?')
      .run('2020-01-01T00:00:00.000Z', expiredToken)
    handle.close()

    const expiredRes = await runCliInProcess(['suiji', 'delete', '--id', idB, '--confirm', expiredToken, '--home', home], { env })
    expect(expiredRes.exitCode).toBe(2)
    expect(expiredRes.json.error.code).toBe('CONFIRM_EXPIRED')

    // 有效凭证软删
    const deleted = await runCliInProcess(['suiji', 'delete', '--id', idA, '--confirm', token, '--home', home], { env })
    expect(deleted.exitCode).toBe(0)
    expect(deleted.json.data.applied).toBe(true)
    expect(deleted.json.data.deleted).toBe(true)
    expect(deleted.json.data.entry.deleted).toBe(true)

    // 重放拒绝（必须返回 CONFIRM_REPLAYED）
    const replay = await runCliInProcess(['suiji', 'delete', '--id', idA, '--confirm', token, '--home', home], { env })
    expect(replay.exitCode).toBe(2)
    expect(replay.json.error.code).toBe('CONFIRM_REPLAYED')

    // 默认 list 隐藏已删；--include-deleted 可见
    const activeOnly = await runCliInProcess(['suiji', 'list', '--home', home], { env })
    expect(activeOnly.json.data.items.map((x) => x.id)).toEqual([idB])

    const withDeleted = await runCliInProcess(['suiji', 'list', '--include-deleted', '--home', home], { env })
    expect(withDeleted.json.data.items.map((x) => x.id).sort()).toEqual([idA, idB].sort())
  })
})
