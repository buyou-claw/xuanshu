import { describe, expect, it } from 'vitest'
import {
  buildHorosaBaziArgs,
  parseHorosaBaziEnvelope,
  parseHorosaBaziExport,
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
    expect(args.time).toBe('09:40:00')
    expect(args.zone).toBe('+08:00')
    expect(args.lat).toBe('30n16')
    expect(args.lon).toBe('120e09')
    expect(args.gender).toBe('1')
    expect(args.agent_confirmed_settings).toBe(true)
    expect(args.clarification_notes).toBeTruthy()
    expect(args.timeAlg).toBe(0)

    const clockArgs = buildHorosaBaziArgs({
      date: '1994-05-18',
      time: '11:05',
      zone: 'Asia/Shanghai',
      latitude: 30.5728,
      longitude: 104.0668,
      gender: '男',
      timeAlg: 1,
    })
    expect(clockArgs.timeAlg).toBe(1)
    expect(clockArgs.time).toBe('11:05:00')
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
    expect(parsed.pillarMeta.year).toMatchObject({
      hiddenStems: '戊才、辛官、丁伤',
      tenGod: '比·才',
      nayin: '山头火',
      nayinPhase: '墓',
      xingyun: '养',
      zizuo: '养',
      kongwang: '申酉',
    })
    expect(parsed.pattern).toBe('食神格')
    expect(parsed.dayMasterDesc).toContain('身弱')
    expect(parsed.trueSolar).toBe('1994-05-18 09:44:13')
  })

  it('完整解析 v0.57.0 11 段导出文本中的大运、流年、五行力量、神煞与卦释', () => {
    const sample = [
      '[起盘信息]',
      '命造：乾造',
      '农历：一九九四年四月初八',
      '生肖：狗（岁首=立春）',
      '钟表时间：1994-05-18 09:40:00　真太阳时：1994-05-18 09:44:13',
      '立夏后第13天； 调候：癸，丁，庚',
      '[四柱与三元]',
      '| 柱 | 干支 | 藏干 | 十神 | 纳音 | 纳音长生 | 星运 | 自坐 | 空亡 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 年柱 | 甲戌 | 戊才、辛官、丁伤 | 比·才 | 山头火 | 墓 | 养 | 养 | 申酉 |',
      '| 月柱 | 己巳 | 丙食、庚杀、戊才 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |',
      '| 日柱 | 甲辰 | 戊才、乙劫、癸印 | 日元·才 | 覆灯火 | 冠带 | 衰 | 衰 | 寅卯 |',
      '| 时柱 | 己巳 | 丙食、庚杀、戊才 | 财·食 | 大林木 | 病 | 病 | 临官 | 戌亥 |',
      '胎元：庚申，干十神:杀，支十神:杀',
      '[神煞（四柱与三元）]',
      '年柱：整柱=国印贵人；天干=无；地支=无；太岁=无',
      '月柱：整柱=文昌贵人、亡神；天干=无；地支=无；太岁=无',
      '[五行力量]',
      '| 五行 | 占比 |',
      '| --- | --- |',
      '| 木 | 20.7% |',
      '| 土 | 37.8% |',
      '最旺：土　最弱：水',
      '日主木：身弱（同党印比 23.1% · 异党 76.9%）',
      '三维分列：失令(休)·得地(1根)·得势(1透)',
      '· 得令：月令休（-10）',
      '[格局·用神]',
      '格局：食神格（月令食·本气暗藏）',
      '成败：成格——相神土透干(己)得力。',
      '| 流派 | 喜用 | 忌 | 备注 |',
      '| --- | --- | --- | --- |',
      '| 扶抑派·身弱 | 水·木 | 火·土·金 | 身弱宜生扶 |',
      '[干支合冲]',
      '支冲：辰（日） 戌（年）→辰戌冲',
      '[卦释]',
      '年柱 甲戌:本卦 乾为天 · 互卦 乾为天 · 旁通 坤为地',
      '[大运]',
      '起运：出生后6年3个月10天起运',
      '| 步序 | 起运年 | 干支 |',
      '| --- | --- | --- |',
      '| 第3步 | 2020 | 壬申 |',
      '小运（逐年，与流年并列）：',
      '| 年份 | 虚岁 | 小运 | 流年 |',
      '| --- | --- | --- | --- |',
      '| 2026 | 33 | 壬寅 | 丙午 |',
      '[流年行运概略]',
      '| 板块 | 起始年 | 起始年龄 | 大运 | 流年 |',
      '| --- | --- | --- | --- | --- |',
      '| 板块3 | 2020 | 27岁 | 壬申 | 2020-庚子 2026-丙午 |',
    ].join('\n')
    const detail = parseHorosaBaziExport(sample)
    expect(detail?.meta.lunar).toBe('一九九四年四月初八')
    expect(detail?.elements.items).toHaveLength(2)
    expect(detail?.geju.schools[0].name).toBe('扶抑派·身弱')
    expect(detail?.shensha.byPillar.month.map((x) => x.name)).toEqual(['文昌贵人', '亡神'])
    expect(detail?.guashi[0].ben).toBe('乾为天')
    expect(detail?.dayun.steps[0].gz).toBe('壬申')
    expect(detail?.dayun.steps[0].years.find((y) => y.year === 2026)).toEqual({
      year: 2026,
      age: 33,
      gz: '丙午',
      xiaoyun: '壬寅',
    })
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
