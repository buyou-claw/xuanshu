import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openXuanshuDb } from '../src/db.mjs'
import { buildTurnContext } from '../src/consult.mjs'
import { createCangStore } from '../src/cang.mjs'
import { createRecipeStore } from '../src/recipes.mjs'
import { backupDataDir, getDataOverview } from '../src/data.mjs'
import { createPuStore } from '../src/pu.mjs'
import { listShiji, refreshDigao } from '../src/shiji-digao.mjs'
import {
  addSuijiEntry,
  deleteSuijiEntry,
  getSuijiEntry,
  listSuijiEntries,
  SuijiError,
} from '../src/suiji.mjs'

const tempDirs = []
function makeTempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xuanshu-suiji-'))
  tempDirs.push(dir)
  return dir
}

function localToday() {
  const d = new Date()
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('xuanshu-core · 随记（suiji）增删查、主视角隔离与备份覆盖', () => {
  it('默认归属 self、校验输入并去重 tags，严格按 profileId 隔离', () => {
    const handle = openXuanshuDb({ dbPath: ':memory:' })
    try {
      const a = addSuijiEntry(handle.db, {
        content: '  昨晚睡得不太稳，凌晨三点醒了一次  ',
        tags: ['睡眠', '状态', '睡眠', '  '],
      })
      expect(a.id).toMatch(/^suiji-/)
      expect(a.profileId).toBe('self')
      expect(a.entryDate).toBe(localToday())
      expect(a.content).toBe('昨晚睡得不太稳，凌晨三点醒了一次')
      expect(a.tags).toEqual(['睡眠', '状态'])
      expect(a.source).toBe('agent')
      expect(a.deleted).toBe(false)
      expect(a.deletedAt).toBeUndefined()

      const b = addSuijiEntry(handle.db, {
        content: '伴侣今天换了新项目组',
        entryDate: '2026-12-20',
        tags: ['工作'],
        profileId: 'partner',
      })
      expect(b.profileId).toBe('partner')

      const selfList = listSuijiEntries(handle.db)
      expect(selfList.map((item) => item.id)).toEqual([a.id])

      const partnerList = listSuijiEntries(handle.db, { profileId: 'partner' })
      expect(partnerList.map((item) => item.id)).toEqual([b.id])

      expect(getSuijiEntry(handle.db, b.id)?.content).toBe('伴侣今天换了新项目组')
      expect(getSuijiEntry(handle.db, 'suiji-missing')).toBeNull()

      // 输入校验
      expect(() => addSuijiEntry(handle.db, { content: '   ' })).toThrow(SuijiError)
      expect(() => addSuijiEntry(handle.db, { content: 'x', entryDate: '2026-02-30' })).toThrow(SuijiError)
      expect(() => addSuijiEntry(handle.db, { content: 'x', entryDate: '2026/12/20' })).toThrow(SuijiError)
      expect(() => addSuijiEntry(handle.db, { content: 'x', profileId: '../escape' })).toThrow(SuijiError)
      expect(() => addSuijiEntry(handle.db, { content: 'x', profileId: 'a/b' })).toThrow(SuijiError)
      expect(() => addSuijiEntry(handle.db, { content: 'x', tags: '睡眠' })).toThrow(SuijiError)
      expect(() => listSuijiEntries(handle.db, { profileId: '../other' })).toThrow(SuijiError)
      expect(() => listSuijiEntries(handle.db, { fromDate: 'bad' })).toThrow(SuijiError)
      expect(() => listSuijiEntries(handle.db, { limit: 0 })).toThrow(SuijiError)
    } finally {
      handle.close()
    }
  })

  it('支持日期区间、精确 tag、关键词搜索（转义 LIKE 通配符）与软删语义', () => {
    const handle = openXuanshuDb({ dbPath: ':memory:' })
    try {
      const e1 = addSuijiEntry(handle.db, {
        content: '完成 100% 核心整理_复盘',
        entryDate: '2026-12-01',
        tags: ['工作', '复盘'],
      })
      const e2 = addSuijiEntry(handle.db, {
        content: '晚上散步半小时，脑子清爽很多',
        entryDate: '2026-12-10',
        tags: ['散步', '状态'],
      })
      const e3 = addSuijiEntry(handle.db, {
        content: '复盘周报并整理下周计划',
        entryDate: '2026-12-20',
        tags: ['工作'],
      })
      // 他人同名标签绝不混入
      addSuijiEntry(handle.db, {
        content: '他人的 100% 核心整理_复盘',
        entryDate: '2026-12-10',
        tags: ['工作'],
        profileId: 'friend_1',
      })

      expect(listSuijiEntries(handle.db, { fromDate: '2026-12-05', toDate: '2026-12-15' }).map((x) => x.id)).toEqual([e2.id])
      expect(listSuijiEntries(handle.db, { tag: '工作' }).map((x) => x.id)).toEqual([e3.id, e1.id])
      expect(listSuijiEntries(handle.db, { query: '100%' }).map((x) => x.id)).toEqual([e1.id])
      expect(listSuijiEntries(handle.db, { query: '整理_复盘' }).map((x) => x.id)).toEqual([e1.id])
      expect(listSuijiEntries(handle.db, { query: '散步', limit: 1 }).map((x) => x.id)).toEqual([e2.id])
      expect(listSuijiEntries(handle.db, { limit: 2 }).map((x) => x.id)).toEqual([e3.id, e2.id])

      // 软删语义
      const delRes = deleteSuijiEntry(handle.db, e2.id, { now: new Date('2026-12-26T04:00:00.000Z') })
      expect(delRes.deleted).toBe(true)
      expect(delRes.entry.deleted).toBe(true)
      expect(delRes.entry.deletedAt).toBe('2026-12-26T04:00:00.000Z')
      expect(delRes.entry.updatedAt).toBe('2026-12-26T04:00:00.000Z')

      expect(listSuijiEntries(handle.db).map((x) => x.id)).toEqual([e3.id, e1.id])
      expect(listSuijiEntries(handle.db, { includeDeleted: true }).map((x) => x.id)).toEqual([e3.id, e2.id, e1.id])
      expect(getSuijiEntry(handle.db, e2.id)?.deleted).toBe(true)

      expect(() => deleteSuijiEntry(handle.db, 'suiji-not-exists')).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }))
      expect(() => deleteSuijiEntry(handle.db, e2.id)).toThrow(expect.objectContaining({ code: 'ALREADY_DELETED' }))
    } finally {
      handle.close()
    }
  })

  it('与事记、谱、底稿彻底隔离，且纳入数据概览与 SHA256 备份', async () => {
    const root = makeTempDir()
    const dataDir = join(root, 'xuanshu')
    const backupTarget = join(root, 'backups')
    const dbPath = join(dataDir, 'xuanshu.db')
    const handle = openXuanshuDb({ dbPath })

    const kept = addSuijiEntry(handle.db, {
      content: '一条绝不能混入底稿或事记的随记',
      entryDate: '2026-12-25',
      tags: ['日常'],
    })
    const removed = addSuijiEntry(handle.db, {
      content: '已删除随记不计入活跃数量',
      entryDate: '2026-12-24',
    })
    deleteSuijiEntry(handle.db, removed.id)

    expect(listShiji(handle.db)).toEqual([])
    const puStore = createPuStore(dataDir)
    expect(puStore.list()).toEqual([])
    const digao = await refreshDigao({ db: handle.db, dataDir, puStore, useAi: false })
    expect(digao.rawMarkdown).not.toContain('绝不能混入底稿或事记的随记')
    handle.close()

    const overview = getDataOverview(dataDir)
    expect(overview.categories).toHaveLength(8)
    expect(overview.suijiCount).toBe(1)

    const backup = backupDataDir({ dataDir, targetDir: backupTarget })
    const sums = readFileSync(backup.shaFile, 'utf8').trim().split('\n')
    const dbSumLine = sums.find((line) => line.endsWith('  xuanshu.db'))
    expect(dbSumLine).toBeTruthy()
    const [expectedHash] = dbSumLine.split('  ')
    const backupDbPath = join(backup.backupRoot, 'xuanshu.db')
    const actualHash = createHash('sha256').update(readFileSync(backupDbPath)).digest('hex')
    expect(actualHash).toBe(expectedHash)

    const restored = openXuanshuDb({ dbPath: backupDbPath })
    try {
      expect(listSuijiEntries(restored.db).map((item) => item.id)).toEqual([kept.id])
      expect(listSuijiEntries(restored.db, { includeDeleted: true }).map((item) => item.id).sort()).toEqual(
        [kept.id, removed.id].sort(),
      )
    } finally {
      restored.close()
    }
  })

  it('buildTurnContext 显式传入 suijiBudgetChars=0 时严格保留 0 且不注入任何随记', () => {
    const root = makeTempDir()
    const dataDir = join(root, 'xuanshu')
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    try {
      const e = addSuijiEntry(handle.db, {
        content: '预算为零时绝不能出现的随记',
        entryDate: '2026-12-26',
        profileId: 'self',
      })
      const built = buildTurnContext({
        db: handle.db,
        dataDir,
        puStore: createPuStore(dataDir),
        recipeStore: createRecipeStore(dataDir),
        cangStore: createCangStore(dataDir),
        suijiEntries: [e],
        suijiBudgetChars: 0,
      })
      expect(built.suiji.budgetChars).toBe(0)
      expect(built.suiji.included).toBe(false)
      expect(built.suiji.count).toBe(0)
      expect(built.suiji.truncated).toBe(true)
      expect(built.systemPrompt).not.toContain('预算为零时绝不能出现的随记')
    } finally {
      handle.close()
    }
  })
})
