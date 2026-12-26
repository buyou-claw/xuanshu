import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildHorosaBaziArgs,
  castOrSaveBazi,
  deleteBaziProfile,
  listBaziProfiles,
  readBaziProfile,
  readBaziProfilesMeta,
  readBaziSnapshot,
  switchActiveBaziProfile,
  writeBaziSnapshot,
  BAZI_SNAPSHOT_SCHEMA,
} from '../src/bazi.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) {
    try { cleanups.pop()() } catch { /* ignore */ }
  }
})

function makeDataDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xs-bazi-prof-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

describe('multi-person bazi profiles', () => {
  it('自动迁移旧 snapshot.json 为本人档案，并支持新增/切换/删除与底座同步', async () => {
    const dataDir = makeDataDir()
    writeBaziSnapshot(dataDir, {
      schema: BAZI_SNAPSHOT_SCHEMA,
      generatedAt: '2026-12-20T00:00:00.000Z',
      birth: { date: '1994-05-18', time: '09:40', gender: '男', place: '浙江 · 杭州', longitude: 120.1551, latitude: 30.2741, zone: 'Asia/Shanghai', timeAlg: 0 },
      pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
      basis: { clock: '09:40', trueSolar: '1994-05-18 09:44:13', timeAlgLabel: '真太阳时（经度 + 均时差校正）' },
      horosa: { ready: true, version: '0.57.0' },
    })

    // 迁移后默认本人激活
    const initial = listBaziProfiles(dataDir)
    expect(initial.activeId).toBe('self')
    expect(initial.profiles).toHaveLength(1)
    expect(initial.profiles[0]).toMatchObject({ id: 'self', label: '本人', relation: '本人', active: true, dayPillar: '甲辰' })

    // 新增第二份命盘（无 horosa 回落仅存出生信息，但自动激活）
    const added = await castOrSaveBazi(
      dataDir,
      {
        isNew: true,
        label: '伴侣',
        relation: '伴侣',
        date: '1996-08-12',
        time: '14:20',
        gender: '女',
        place: '上海',
        longitude: 121.4737,
        latitude: 31.2304,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
      },
      { horosaPort: 59997, autoStart: false },
    )
    expect(added.ok).toBe(true)
    expect(added.profiles).toHaveLength(2)
    expect(added.snapshot.profile.label).toBe('伴侣')
    expect(added.activeId).toBe(added.snapshot.profile.id)

    // snapshot.json 与 _base/manifest.md 已同步到伴侣
    expect(readBaziSnapshot(dataDir).snapshot.birth.date).toBe('1996-08-12')
    expect(readFileSync(join(dataDir, 'pus', '_base', 'manifest.md'), 'utf8')).toContain('伴侣')

    // 切回本人，snapshot 与 _base 同步切回
    const switched = switchActiveBaziProfile(dataDir, 'self')
    expect(switched.activeId).toBe('self')
    expect(readBaziSnapshot(dataDir).snapshot.pillars.day).toBe('甲辰')
    expect(readFileSync(join(dataDir, 'pus', '_base', 'manifest.md'), 'utf8')).toContain('甲辰')

    // 拒绝非法路径穿越 id
    expect(() => switchActiveBaziProfile(dataDir, '../evil')).toThrow(/无效/)
    expect(() => deleteBaziProfile(dataDir, '../evil')).toThrow(/无效/)

    // 删除本人 -> 自动切到伴侣
    const afterDelSelf = deleteBaziProfile(dataDir, 'self')
    expect(afterDelSelf.profiles).toHaveLength(1)
    expect(afterDelSelf.activeId).toBe(added.snapshot.profile.id)
    expect(readBaziSnapshot(dataDir).snapshot.profile.label).toBe('伴侣')

    // 删除最后一份 -> 回到空态且清空 snapshot.json 与 _base/manifest.md
    const afterDelAll = deleteBaziProfile(dataDir, added.snapshot.profile.id)
    expect(afterDelAll.profiles).toHaveLength(0)
    expect(afterDelAll.activeId).toBeNull()
    expect(readBaziSnapshot(dataDir).state).toBe('empty')
    expect(existsSync(join(dataDir, 'pus', '_base', 'manifest.md'))).toBe(false)
  })

  it('setActive: false 与 promoteFallback: false 守住主视角隔离，且支持透传 clarificationNotes', async () => {
    const dataDir = makeDataDir()

    // 尚无 self 时以 setActive: false 建他人档案，不得占用 activeId 或写入 snapshot/_base
    const firstOther = await castOrSaveBazi(
      dataDir,
      {
        profileId: 'zhangsan',
        label: '张三',
        relation: '朋友',
        date: '1996-08-12',
        time: '14:20',
        gender: '女',
        place: '上海',
        longitude: 121.4737,
        latitude: 31.2304,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
        setActive: false,
      },
      { horosaPort: 59997, autoStart: false },
    )
    expect(firstOther.ok).toBe(true)
    expect(readBaziProfilesMeta(dataDir).activeId).toBeNull()
    expect(readBaziSnapshot(dataDir).state).toBe('empty')
    expect(existsSync(join(dataDir, 'pus', '_base', 'manifest.md'))).toBe(false)

    // 建 self 并激活，随后更新他人档案不得覆盖 activeId/snapshot/_base
    const selfRes = await castOrSaveBazi(
      dataDir,
      {
        profileId: 'self',
        label: '本人',
        relation: '本人',
        date: '1994-05-18',
        time: '09:40',
        gender: '男',
        place: '浙江 · 杭州',
        longitude: 120.1551,
        latitude: 30.2741,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
        setActive: true,
      },
      { horosaPort: 59997, autoStart: false },
    )
    expect(selfRes.activeId).toBe('self')
    expect(readBaziSnapshot(dataDir).snapshot.profile.id).toBe('self')

    await castOrSaveBazi(
      dataDir,
      {
        profileId: 'zhangsan',
        label: '张三',
        relation: '朋友',
        date: '1996-08-13',
        time: '15:00',
        gender: '女',
        place: '上海',
        longitude: 121.4737,
        latitude: 31.2304,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
        setActive: false,
      },
      { horosaPort: 59997, autoStart: false },
    )
    expect(readBaziProfilesMeta(dataDir).activeId).toBe('self')
    expect(readBaziSnapshot(dataDir).snapshot.profile.id).toBe('self')
    expect(readBaziProfile(dataDir, 'zhangsan').snapshot.birth.date).toBe('1996-08-13')

    // promoteFallback: false 删除 self 时不得把他人提升为 activeId 或写入 _base
    const afterDel = deleteBaziProfile(dataDir, 'self', { promoteFallback: false })
    expect(afterDel.activeId).toBeNull()
    expect(readBaziSnapshot(dataDir).state).toBe('empty')
    expect(existsSync(join(dataDir, 'pus', '_base', 'manifest.md'))).toBe(false)
    expect(readBaziProfile(dataDir, 'zhangsan').state).toBe('ready')

    // clarificationNotes 透传
    const args = buildHorosaBaziArgs({
      date: '1994-05-18',
      time: '09:40',
      zone: 'Asia/Shanghai',
      latitude: 30.2741,
      longitude: 120.1551,
      gender: '男',
      clarificationNotes: '用户已口头确认使用真太阳时',
    })
    expect(args.clarification_notes).toBe('用户已口头确认使用真太阳时')
  })

  it('promoteFallback: false 删除当前激活的非 self 档案时，若 self 仍存在则恢复 activeId=self 并同步 snapshot/_base', async () => {
    const dataDir = makeDataDir()
    await castOrSaveBazi(
      dataDir,
      {
        profileId: 'self',
        label: '本人',
        relation: '本人',
        date: '1994-05-18',
        time: '09:40',
        gender: '男',
        place: '浙江 · 杭州',
        longitude: 120.1551,
        latitude: 30.2741,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
        setActive: true,
      },
      { horosaPort: 59997, autoStart: false },
    )
    await castOrSaveBazi(
      dataDir,
      {
        profileId: 'partner',
        label: '伴侣',
        relation: '伴侣',
        date: '1996-08-12',
        time: '14:20',
        gender: '女',
        place: '上海',
        longitude: 121.4737,
        latitude: 31.2304,
        zone: 'Asia/Shanghai',
        timeAlg: 0,
        setActive: true,
      },
      { horosaPort: 59997, autoStart: false },
    )
    expect(readBaziProfilesMeta(dataDir).activeId).toBe('partner')

    const afterDelPartner = deleteBaziProfile(dataDir, 'partner', { promoteFallback: false })
    expect(afterDelPartner.activeId).toBe('self')
    expect(readBaziProfilesMeta(dataDir).activeId).toBe('self')
    expect(readBaziSnapshot(dataDir).snapshot.profile.id).toBe('self')
    expect(readBaziSnapshot(dataDir).snapshot.birth.date).toBe('1994-05-18')
    expect(readFileSync(join(dataDir, 'pus', '_base', 'manifest.md'), 'utf8')).toContain('1994-05-18')
  })
})
