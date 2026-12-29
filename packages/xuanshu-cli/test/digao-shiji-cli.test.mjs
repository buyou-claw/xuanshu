import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCangStore, createPuStore, openXuanshuDb, refreshDigao } from '@xuanshu/core'
import { runCli, runCliInProcess } from './helpers/run-cli.mjs'

const tempDirs = []
function makeTempDir(prefix = 'xuanshu-cli-ds-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function envFor(home) {
  return {
    HOROSA_RUNTIME_ROOT: join(home, 'no-horosa-runtime'),
    XUANSHU_CACHE_DIR: join(home, 'no-horosa-cache'),
  }
}

describe('xuanshu-cli · digao 与 shiji 命令', () => {
  it('digao get 纯只读：空 home 不建库不启动 horosa，有底稿时准确返回派生内容并拦截藏库 --mount', async () => {
    const root = makeTempDir('xs-digao-')
    const home = join(root, 'home')
    const dataDir = join(home, 'xuanshu')
    const env = envFor(home)

    const empty = await runCli(['digao', 'get', '--home', home], { env })
    expect(empty.exitCode).toBe(0)
    expect(empty.json.ok).toBe(true)
    expect(empty.json.command).toBe('digao.get')
    expect(empty.json.data.updatedAt).toBeNull()
    expect(empty.json.data.rawMarkdown).toContain('# 底稿')
    expect(existsSync(home)).toBe(false)

    const cangFile = join(root, 'cang-secret.txt')
    writeFileSync(cangFile, 'secret', 'utf8')
    createCangStore(dataDir).register({ path: cangFile, name: '私密', tags: [] })

    const blockedMount = await runCliInProcess(['digao', 'get', '--mount', 'cang-abc', '--home', home], { env })
    expect(blockedMount.exitCode).toBe(2)
    expect(blockedMount.json.error.code).toBe('POLICY_BLOCKED')

    const blockedPathMount = await runCliInProcess(['digao', 'get', '--mount', cangFile, '--home', home], { env })
    expect(blockedPathMount.exitCode).toBe(2)
    expect(blockedPathMount.json.error.code).toBe('POLICY_BLOCKED')

    // 写入一份基础谱并派生底稿（useAi: false）
    const puStore = createPuStore(dataDir)
    puStore.save({ title: '方向', level: 'base', description: '长期主义', body: '# 方向\n\n长期主义' }, { confirmed: true })
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    await refreshDigao({ db: handle.db, dataDir, puStore, useAi: false })
    handle.close()

    const got = await runCliInProcess(['digao', 'get', '--home', home], { env })
    expect(got.exitCode).toBe(0)
    expect(got.json.data.updatedAt).toBeTruthy()
    expect(got.json.data.rawMarkdown).toContain('方向')
    expect(got.json.data.segments.length).toBeGreaterThan(0)
  })

  it('shiji list 只读不建库；shiji delete 两段式确认并保留墓碑语义（区别于 frozen）；shiji restore 显式恢复', async () => {
    const home = makeTempDir('xs-shiji-')
    const dataDir = join(home, 'xuanshu')
    const dbPath = join(dataDir, 'xuanshu.db')
    const env = envFor(home)

    // 空 home 上 shiji list 不建库
    const emptyList = await runCli(['shiji', 'list', '--home', home], { env })
    expect(emptyList.exitCode).toBe(0)
    expect(emptyList.json.ok).toBe(true)
    expect(emptyList.json.command).toBe('shiji.list')
    expect(emptyList.json.data.items).toEqual([])
    expect(existsSync(dbPath)).toBe(false)

    // 插入两条事记：一条活跃，一条已冻结（frozen_at 非空、deleted_at 为空）
    const handle = openXuanshuDb({ dbPath })
    const now = '2026-12-20T00:00:00.000Z'
    handle.db.prepare(`
      INSERT INTO shiji_entries
        (id, project_id, project_name, summary, first_seen_at, last_active_at, evidence_count, frozen_at, deleted_at, created_at, updated_at)
      VALUES
        ('sj-active', 'p1', '活跃项目', '正在推进', '2026-12-01', '2026-12-20', 4, NULL, NULL, ?, ?),
        ('sj-frozen', NULL, '冻结项目', '目录已移走但未删除', '2026-11-01', '2026-11-20', 2, '2026-12-01', NULL, ?, ?)
    `).run(now, now, now, now)
    handle.close()

    const listAll = await runCliInProcess(['shiji', 'list', '--home', home], { env })
    expect(listAll.exitCode).toBe(0)
    expect(listAll.json.data.items.map((e) => e.id).sort()).toEqual(['sj-active', 'sj-frozen'])
    const frozenItem = listAll.json.data.items.find((e) => e.id === 'sj-frozen')
    expect(frozenItem.frozen).toBe(true)
    expect(frozenItem.deleted).toBe(false)

    // 删除不存在的 id
    const missing = await runCliInProcess(['shiji', 'delete', '--id', 'sj-nope', '--home', home], { env })
    expect(missing.exitCode).toBe(2)
    expect(missing.json.error.code).toBe('NOT_FOUND')

    // 两段式删除预览：零修改
    const delPreview = await runCliInProcess(['shiji', 'delete', '--id', 'sj-active', '--home', home], { env })
    expect(delPreview.exitCode).toBe(0)
    expect(delPreview.json.data.applied).toBe(false)
    expect(delPreview.json.confirmation.required).toBe(true)
    expect(delPreview.json.confirmation.action).toBe('shiji.delete')
    expect(delPreview.json.confirmation.targetId).toBe('sj-active')
    expect(delPreview.json.confirmation.preview.tombstone).toBe(true)
    const token = delPreview.json.confirmation.token

    // 参数/目标不匹配拒绝
    const mismatch = await runCliInProcess(
      ['shiji', 'delete', '--id', 'sj-frozen', '--confirm', token, '--home', home],
      { env },
    )
    expect(mismatch.exitCode).toBe(2)
    expect(mismatch.json.error.code).toBe('CONFIRM_MISMATCH')

    // 预览后依然活跃
    const stillActive = await runCliInProcess(['shiji', 'list', '--home', home], { env })
    expect(stillActive.json.data.items.map((e) => e.id)).toContain('sj-active')

    // 携带匹配凭证执行软删（写入墓碑）
    const deleted = await runCliInProcess(
      ['shiji', 'delete', '--id', 'sj-active', '--confirm', token, '--home', home],
      { env },
    )
    expect(deleted.exitCode).toBe(0)
    expect(deleted.json.data.applied).toBe(true)
    expect(deleted.json.data.tombstone).toBe(true)
    expect(deleted.json.data.entry.deleted).toBe(true)
    expect(deleted.json.data.entry.frozen).toBe(false)

    // 重放拒绝
    const replay = await runCliInProcess(
      ['shiji', 'delete', '--id', 'sj-active', '--confirm', token, '--home', home],
      { env },
    )
    expect(replay.exitCode).toBe(2)
    expect(['ALREADY_DELETED', 'CONFIRM_REPLAYED']).toContain(replay.json.error.code)

    // 默认 list 隐藏已删墓碑；--include-deleted 显示
    const withoutDeleted = await runCliInProcess(['shiji', 'list', '--home', home], { env })
    expect(withoutDeleted.json.data.items.map((e) => e.id)).toEqual(['sj-frozen'])

    const withDeleted = await runCliInProcess(['shiji', 'list', '--include-deleted', '--home', home], { env })
    expect(withDeleted.json.data.items.map((e) => e.id).sort()).toEqual(['sj-active', 'sj-frozen'])

    // 显式 restore 清除墓碑
    const restored = await runCliInProcess(['shiji', 'restore', '--id', 'sj-active', '--home', home], { env })
    expect(restored.exitCode).toBe(0)
    expect(restored.json.data.restored).toBe(true)
    expect(restored.json.data.entry.deleted).toBe(false)

    const afterRestore = await runCliInProcess(['shiji', 'list', '--home', home], { env })
    expect(afterRestore.json.data.items.map((e) => e.id).sort()).toEqual(['sj-active', 'sj-frozen'])

    // 恢复后再次重放已消费的旧 delete token，必须严格返回 CONFIRM_REPLAYED
    const replayAfterRestore = await runCliInProcess(
      ['shiji', 'delete', '--id', 'sj-active', '--confirm', token, '--home', home],
      { env },
    )
    expect(replayAfterRestore.exitCode).toBe(2)
    expect(replayAfterRestore.json.error.code).toBe('CONFIRM_REPLAYED')
  })
})
