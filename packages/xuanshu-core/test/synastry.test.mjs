import http from 'node:http'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BAZI_PROFILES_SCHEMA,
  BAZI_SNAPSHOT_SCHEMA,
  buildSynastryComparison,
  formatSynastryContextMarkdown,
  readBaziProfile,
  SYNASTRY_SCHEMA,
  writeBaziSnapshot,
} from '../src/index.mjs'

const cleanups = []
afterEach(async () => {
  while (cleanups.length) {
    try {
      await cleanups.pop()()
    } catch { /* ignore */ }
  }
})

function makeDataDir() {
  const dir = mkdtempSync(join(tmpdir(), 'xs-synastry-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeProfileFile(dataDir, snap) {
  const profDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profDir, { recursive: true })
  writeFileSync(join(profDir, `${snap.profile.id}.json`), `${JSON.stringify(snap, null, 2)}\n`, 'utf8')
}

function writeIndex(dataDir, activeId, profiles) {
  const profDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profDir, { recursive: true })
  writeFileSync(
    join(profDir, 'index.json'),
    `${JSON.stringify({ schema: BAZI_PROFILES_SCHEMA, activeId, profiles }, null, 2)}\n`,
    'utf8',
  )
}

function snapshotDirDigest(dir) {
  if (!existsSync(dir)) return {}
  const out = {}
  const walk = (cur) => {
    for (const entry of readdirSync(cur).sort()) {
      const full = join(cur, entry)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else out[relative(dir, full).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(full)).digest('hex')
    }
  }
  walk(dir)
  return out
}

function makeRichSnapshot({
  id,
  label,
  relation,
  gender = '男',
  date = '1994-05-18',
  time = '09:40',
  place = '浙江 · 杭州',
  longitude = 120.1551,
  latitude = 30.2741,
  zone = 'Asia/Shanghai',
  timeAlg = 0,
  trueSolar = '1994-05-18 09:44:13',
  pillars = { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
  version = '0.57.0',
  elements,
  dayun,
  pattern = '食神格',
  lunar = '一九九四年四月初八',
}) {
  return {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id, label, relation },
    birth: { date, time, gender, place, longitude, latitude, zone, timeAlg },
    pillars,
    pattern,
    dayMasterDesc: `${pillars ? `日主${pillars.day[0]}` : ''}`,
    basis: {
      clock: time,
      trueSolar: trueSolar || undefined,
      timeAlgLabel: timeAlg === 1 ? '钟表时（直接时间，不做校正）' : '真太阳时（经度 + 均时差校正）',
    },
    horosa: { ready: Boolean(pillars), version },
    detail: pillars
      ? {
          meta: { lunar, tiaohou: '癸，丁，庚' },
          elements: elements || {
            items: [
              { element: '木', pct: 20, label: '20%' },
              { element: '火', pct: 30, label: '30%' },
              { element: '土', pct: 35, label: '35%' },
              { element: '金', pct: 10, label: '10%' },
              { element: '水', pct: 5, label: '5%' },
            ],
            strongest: '土',
            weakest: '水',
            strengthLine: `日主${pillars.day[0]}：中和偏弱`,
          },
          dayun: dayun || {
            startInfo: '起运说明',
            steps: [
              {
                order: '第4步',
                startYear: 2022,
                endYear: 2031,
                startAge: 29,
                gz: '癸酉',
                years: [{ year: 2026, age: 33, gz: '丙午', xiaoyun: '庚子' }],
              },
            ],
          },
        }
      : undefined,
  }
}

async function startMockHorosaMcp(handler) {
  const calls = []
  const srv = http.createServer(async (req, res) => {
    if (req.method === 'GET') {
      res.writeHead(405, { allow: 'POST' })
      res.end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const rpc = JSON.parse(raw || '{}')
    if (rpc.method === 'initialize') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'mcp-session-id': 'mock-mcp-sess-1',
      })
      res.end(JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: { serverInfo: { name: 'horosa-skill', version: '0.57.0' } } }))
      return
    }
    if (rpc.method === 'notifications/initialized') {
      res.writeHead(202)
      res.end()
      return
    }
    if (rpc.method === 'tools/call') {
      calls.push(rpc.params)
      const envelope = handler(rpc.params)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({
        jsonrpc: '2.0',
        id: rpc.id,
        result: { content: [{ type: 'text', text: JSON.stringify(envelope) }] },
      }))
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => srv.close(resolve)))
  return { port: srv.address().port, calls }
}

describe('xuanshu-core · 多人命盘合盘对照（synastry）', () => {
  it('readBaziProfile 校验 PROFILE_ID_RE 与路径边界，且不改写 snapshot.json / index.json', () => {
    const dataDir = makeDataDir()
    writeBaziSnapshot(dataDir, makeRichSnapshot({ id: 'self', label: '本人', relation: '本人' }))
    const before = snapshotDirDigest(dataDir)

    expect(() => readBaziProfile(dataDir, '../evil')).toThrow(/无效/)
    expect(() => readBaziProfile(dataDir, 'self/../../secret')).toThrow(/无效/)

    const readSelf = readBaziProfile(dataDir, 'self')
    expect(readSelf.state).toBe('ready')
    expect(readSelf.snapshot.pillars.day).toBe('甲辰')

    const readMissing = readBaziProfile(dataDir, 'partner')
    expect(readMissing.state).toBe('empty')

    // 严禁自动迁移写文件
    expect(snapshotDirDigest(dataDir)).toEqual(before)
  })

  it('至少需要 2 份不同档案，缺盘或未出盘时明确拦截并返回 missing（绝不返回残缺合盘）', async () => {
    const dataDir = makeDataDir()
    const selfSnap = makeRichSnapshot({ id: 'self', label: '本人', relation: '本人' })
    const incompleteSnap = makeRichSnapshot({
      id: 'partner',
      label: '伴侣',
      relation: '伴侣',
      pillars: null,
      trueSolar: null,
    })
    writeProfileFile(dataDir, selfSnap)
    writeProfileFile(dataDir, incompleteSnap)
    writeIndex(dataDir, 'self', [
      { id: 'self', label: '本人', relation: '本人', updatedAt: selfSnap.generatedAt },
      { id: 'partner', label: '伴侣', relation: '伴侣', updatedAt: incompleteSnap.generatedAt },
      { id: 'ghost', label: '合作方', relation: '同事', updatedAt: incompleteSnap.generatedAt },
    ])

    const tooFew = await buildSynastryComparison(dataDir, ['self'], { useHorosa: false })
    expect(tooFew.ok).toBe(false)
    expect(tooFew.error).toBe('INSUFFICIENT_PROFILES')

    const dup = await buildSynastryComparison(dataDir, ['self', 'self'], { useHorosa: false })
    expect(dup.ok).toBe(false)
    expect(dup.error).toBe('INSUFFICIENT_PROFILES')

    const incomplete = await buildSynastryComparison(dataDir, ['self', 'partner', 'ghost'], { useHorosa: false })
    expect(incomplete.ok).toBe(false)
    expect(incomplete.error).toBe('INCOMPLETE_PROFILES')
    expect(incomplete.missing).toHaveLength(2)
    expect(incomplete.missing.map((m) => m.id)).toEqual(['partner', 'ghost'])
    expect(incomplete.missing[0]).toMatchObject({ id: 'partner', label: '伴侣', relation: '伴侣' })
    expect(incomplete.missing[0].reason).toContain('四柱')
    expect(incomplete.missing[1]).toMatchObject({ id: 'ghost', label: '合作方', relation: '同事' })
    expect(incomplete.synastry).toBeUndefined()
  })

  it('双人/三人确定性合盘对照识别口径差异（真太阳时/钟表时、时区/夏令时）且零写入原始档案与底稿', async () => {
    const dataDir = makeDataDir()
    const selfSnap = makeRichSnapshot({
      id: 'self',
      label: '本人',
      relation: '本人',
      date: '1994-05-18',
      time: '09:40',
      place: '浙江 · 杭州',
      longitude: 120.1551,
      latitude: 30.2741,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
      trueSolar: '1994-05-18 09:44:13',
      pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
    })
    const partnerSnap = makeRichSnapshot({
      id: 'partner',
      label: '伴侣',
      relation: '伴侣',
      gender: '女',
      date: '1996-07-12',
      time: '14:20',
      place: '美国 · 纽约',
      longitude: -74.006,
      latitude: 40.7128,
      zone: 'America/New_York',
      timeAlg: 1,
      trueSolar: null,
      pillars: { year: '丙子', month: '乙未', day: '己酉', hour: '辛未' },
      elements: null,
      version: '0.40.1',
    })
    delete partnerSnap.detail
    const colleagueSnap = makeRichSnapshot({
      id: 'colleague',
      label: '合伙人',
      relation: '同事',
      date: '1988-07-01',
      time: '10:00',
      place: '北京',
      longitude: 116.4074,
      latitude: 39.9042,
      zone: 'Asia/Shanghai',
      timeAlg: 0,
      trueSolar: '1988-07-01 08:48:00',
      pillars: { year: '戊辰', month: '戊午', day: '庚子', hour: '辛巳' },
    })

    writeBaziSnapshot(dataDir, selfSnap)
    writeProfileFile(dataDir, selfSnap)
    writeProfileFile(dataDir, partnerSnap)
    writeProfileFile(dataDir, colleagueSnap)
    writeIndex(dataDir, 'self', [
      { id: 'self', label: '本人', relation: '本人', updatedAt: selfSnap.generatedAt },
      { id: 'partner', label: '伴侣', relation: '伴侣', updatedAt: partnerSnap.generatedAt },
      { id: 'colleague', label: '合伙人', relation: '同事', updatedAt: colleagueSnap.generatedAt },
    ])
    mkdirSync(join(dataDir, 'digao'), { recursive: true })
    writeFileSync(join(dataDir, 'digao', 'current.md'), '# 底稿\n保持不变', 'utf8')
    const puDir = join(dataDir, 'pus', 'work')
    mkdirSync(puDir, { recursive: true })
    writeFileSync(join(puDir, 'manifest.md'), '# 工作谱\n保持不变', 'utf8')

    const beforeDigest = snapshotDirDigest(dataDir)

    const res = await buildSynastryComparison(dataDir, ['self', 'partner', 'colleague'], {
      useHorosa: true,
      horosaPort: 59991,
      nowYear: 2026,
    })

    expect(res.ok).toBe(true)
    const syn = res.synastry
    expect(syn.schema).toBe(SYNASTRY_SCHEMA)
    expect(syn.basis).toBe('snapshot-deterministic')
    expect(syn.fallbackReason).toContain('双人')
    expect(syn.participants).toHaveLength(3)

    // 校验关系、口径与夏令时差异检测
    expect(syn.participants[0].birth.dstActive).toBe(false)
    expect(syn.participants[1].birth.dstActive).toBe(true)
    expect(syn.participants[1].birth.utcOffset).toBe('-04:00')
    expect(syn.participants[1].elements.source).toBe('pillars-count')
    expect(syn.participants[2].birth.utcOffset).toBe('+09:00')
    expect(syn.participants[2].birth.dstActive).toBe(true)

    const diffKinds = syn.basisDifferences.map((d) => d.kind)
    expect(diffKinds).toContain('timeAlg')
    expect(diffKinds).toContain('timezone')
    expect(diffKinds).toContain('dst')
    expect(diffKinds).toContain('trueSolar')

    // 日主五行生克：甲木 -> 己土（木克土，财星）；庚金 -> 甲木（金克木，官杀）
    expect(syn.dayMasterRelations).toHaveLength(3)
    const selfVsPartner = syn.dayMasterRelations.find((r) => r.fromId === 'self' && r.toId === 'partner')
    expect(selfVsPartner.relation).toContain('克')
    expect(selfVsPartner.fromDayMaster).toContain('甲')
    expect(selfVsPartner.toDayMaster).toContain('己')

    // 当前大运/流年
    expect(syn.participants[0].dayun.currentStep.gz).toBe('癸酉')
    expect(syn.participants[0].dayun.currentYear.gz).toBe('丙午')

    // Markdown 上下文摘要完整
    const md = formatSynastryContextMarkdown(syn)
    expect(md).toContain('本人')
    expect(md).toContain('伴侣')
    expect(md).toContain('合伙人')
    expect(md).toContain('snapshot-deterministic')
    expect(md).toContain('夏令时')

    // 严禁改写任何原始命盘、谱、_base/manifest.md 与底稿
    expect(snapshotDirDigest(dataDir)).toEqual(beforeDigest)
  })

  it('双人优先调用 horosa_astro_relative（inner/outer），失败时诚实回退 snapshot-deterministic', async () => {
    const dataDir = makeDataDir()
    const a = makeRichSnapshot({ id: 'self', label: '本人', relation: '本人' })
    const b = makeRichSnapshot({
      id: 'partner',
      label: '伴侣',
      relation: '伴侣',
      gender: '女',
      date: '1996-08-12',
      time: '14:20',
      place: '上海',
      longitude: 121.4737,
      latitude: 31.2304,
      pillars: { year: '丙子', month: '丙申', day: '庚午', hour: '癸未' },
    })
    writeProfileFile(dataDir, a)
    writeProfileFile(dataDir, b)
    writeIndex(dataDir, 'self', [
      { id: 'self', label: '本人', relation: '本人', updatedAt: a.generatedAt },
      { id: 'partner', label: '伴侣', relation: '伴侣', updatedAt: b.generatedAt },
    ])

    const okMock = await startMockHorosaMcp((params) => {
      expect(params.name).toBe('horosa_astro_relative')
      expect(params.arguments.inner).toMatchObject({ date: '1994-05-18', time: '09:40:00', zone: '+08:00', name: '本人', gender: '1' })
      expect(params.arguments.outer).toMatchObject({ date: '1996-08-12', time: '14:20:00', zone: '+08:00', name: '伴侣', gender: '0' })
      return {
        ok: true,
        tool: 'relative',
        version: '0.57.0',
        data: { summary: '双人关系盘已计算：日月和谐相位 2 处。' },
      }
    })

    const resOk = await buildSynastryComparison(dataDir, ['self', 'partner'], { horosaPort: okMock.port, useHorosa: true, nowYear: 2026 })
    expect(resOk.ok).toBe(true)
    expect(okMock.calls).toHaveLength(1)
    expect(resOk.synastry.basis).toBe('horosa-relative')
    expect(resOk.synastry.engine.version).toBe('0.57.0')
    expect(resOk.synastry.horosaRelative.summary).toContain('日月和谐相位')
    expect(resOk.synastry.fallbackReason).toBeNull()

    const failMock = await startMockHorosaMcp(() => ({
      ok: false,
      error: { code: 'tool_error', message: '瑞士星历暂不可用' },
    }))
    const resFail = await buildSynastryComparison(dataDir, ['self', 'partner'], { horosaPort: failMock.port, useHorosa: true, nowYear: 2026 })
    expect(resFail.ok).toBe(true)
    expect(resFail.synastry.basis).toBe('snapshot-deterministic')
    expect(resFail.synastry.fallbackReason).toContain('瑞士星历暂不可用')
    expect(resFail.synastry.horosaRelative).toBeNull()
  })
})
