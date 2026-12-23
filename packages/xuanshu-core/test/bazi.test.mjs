import { describe, expect, it } from 'vitest'
import {
  buildHorosaBaziArgs,
  parseHorosaBaziEnvelope,
  toHorosaLat,
  toHorosaLon,
  toUtcOffset,
} from '../src/index.mjs'

describe('xuanshu-core · 八字排盘契约转换与信封解析', () => {
  it('按 horosa 契约转换经纬度、UTC 偏移与确认闸字段', () => {
    expect(toHorosaLat(30.2741)).toBe('30n16')
    expect(toHorosaLon(120.1551)).toBe('120e09')
    expect(toUtcOffset('Asia/Shanghai', '1994-05-18', '09:40')).toBe('+08:00')

    const args = buildHorosaBaziArgs({
      date: '1994-05-18',
      time: '09:40',
      zone: 'Asia/Shanghai',
      latitude: 30.2741,
      longitude: 120.1551,
      gender: '男',
      timeAlg: 0,
    })
    expect(args.zone).toBe('+08:00')
    expect(args.lat).toBe('30n16')
    expect(args.lon).toBe('120e09')
    expect(args.gender).toBe('1')
    expect(args.agent_confirmed_settings).toBe(true)
    expect(args.clarification_notes).toBeTruthy()
    expect(args.timeAlg).toBeUndefined()
  })

  it('从真实 fourColumns.{year,month,day,time}.ganzi 形状解析四柱与真太阳时', () => {
    const parsed = parseHorosaBaziEnvelope({
      ok: true,
      tool: 'bazi_birth',
      version: '0.40.1',
      data: {
        snapshot_text: '直接时间：1994-05-18 09:40:00　真太阳时：1994-05-18 09:44:22',
        bazi: {
          fourColumns: {
            year: { ganzi: '甲戌', nayin: '山头火' },
            month: { ganzi: '己巳', nayin: '大林木' },
            day: { ganzi: '癸酉', nayin: '剑锋金' },
            time: { ganzi: '丁巳', nayin: '沙中土' },
          },
        },
      },
    })
    expect(parsed.ok).toBe(true)
    expect(parsed.version).toBe('0.40.1')
    expect(parsed.pillars).toEqual({ year: '甲戌', month: '己巳', day: '癸酉', hour: '丁巳' })
    expect(parsed.pillarMeta.year.nayin).toBe('山头火')
    expect(parsed.trueSolar).toBe('1994-05-18 09:44:22')
  })

  it('从 v0.57.0 export_snapshot.export_text 解析四柱、藏干、十神、纳音、格局与真太阳时', () => {
    const parsed = parseHorosaBaziEnvelope({
      ok: true,
      tool: 'bazi_birth',
      version: '0.57.0',
      data: {
        export_snapshot: {
          export_text: [
            '钟表时间：1994-05-18 09:40:00　真太阳时：1994-05-18 09:44:13',
            '| 柱 | 干支 | 藏干 | 十神 | 纳音 | 纳音长生 | 星运 | 自坐 | 空亡 |',
            '| 年柱 | 甲戌 | 戊才、辛官、丁伤 | 比·才 | 山头火 | 墓 | 养 | 养 | 申酉 |',
            '| 月柱 | 己巳 | 丙食、庚杀、戊才 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |',
            '| 日柱 | 甲辰 | 戊才、乙劫、癸印 | 日元·才 | 覆灯火 | 冠带 | 衰 | 衰 | 寅卯 |',
            '| 时柱 | 己巳 | 丙食、庚杀、戊才 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |',
            '日主木：身弱（同党印比 23.1% · 异党 76.9%）',
            '格局：食神格（月令食·本气暗藏）',
          ].join('\n'),
        },
      },
    })
    expect(parsed.ok).toBe(true)
    expect(parsed.version).toBe('0.57.0')
    expect(parsed.pillars).toEqual({ year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' })
    expect(parsed.pillarMeta.year).toEqual({
      hiddenStems: '戊才、辛官、丁伤',
      tenGod: '比·才',
      nayin: '山头火',
    })
    expect(parsed.pattern).toBe('食神格')
    expect(parsed.dayMasterDesc).toContain('身弱')
    expect(parsed.trueSolar).toBe('1994-05-18 09:44:13')
  })

  it('识别澄清闸拦截，不误报成有效四柱', () => {
    const gated = parseHorosaBaziEnvelope({
      ok: false,
      error: {
        code: 'agent_guidance.required',
        message: '需要确认口径',
        details: { agent_recovery: { prompt_to_user: '请先确认是否使用真太阳时' } },
      },
    })
    expect(gated.ok).toBe(false)
    expect(gated.phase).toBe('gate')
    expect(gated.message).toBe('请先确认是否使用真太阳时')
  })
})
