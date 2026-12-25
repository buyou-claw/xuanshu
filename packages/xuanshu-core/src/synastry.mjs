/**
 * v2.1 T05 · 多人命盘合盘对照与自足快照（严格只读，绝不改写任何原始命盘/谱/日课/晚省/底稿）。
 *
 * 纪律：
 *   - 至少选择 2 份不同且四柱完整的命盘档案；任何一份缺失或未出盘立即返回 INCOMPLETE_PROFILES；
 *   - 双人优先只读尝试调用本地底座 horosa_astro_relative（inner / outer）；
 *   - 底座不可用、超 2 人或调用失败时诚实回退到基于已保存快照的确定性对照，绝不伪造底座结果；
 *   - 生成的 synastry 对象完全自足，不含任何凭据，删去非本人档案后仍 100% 完整可读。
 */
import { randomUUID } from 'node:crypto'
import {
  PROFILE_ID_RE,
  TIME_ALG_LABELS,
  readBaziProfile,
  readBaziProfilesMeta,
  toHorosaLat,
  toHorosaLon,
  toUtcOffset,
} from './bazi.mjs'
import { callHorosaMcpTool, checkHorosaEndpoint } from './horosa.mjs'

export const SYNASTRY_SCHEMA = 'xuanshu/synastry@1'
const HOROSA_RELATIVE_TOOL = 'horosa_astro_relative'

const ELEMENTS = ['木', '火', '土', '金', '水']
const STEM_INFO = {
  甲: { element: '木', polarity: '阳' },
  乙: { element: '木', polarity: '阴' },
  丙: { element: '火', polarity: '阳' },
  丁: { element: '火', polarity: '阴' },
  戊: { element: '土', polarity: '阳' },
  己: { element: '土', polarity: '阴' },
  庚: { element: '金', polarity: '阳' },
  辛: { element: '金', polarity: '阴' },
  壬: { element: '水', polarity: '阳' },
  癸: { element: '水', polarity: '阴' },
}
const BRANCH_ELEMENT = {
  子: '水', 丑: '土', 寅: '木', 卯: '木', 辰: '土', 巳: '火',
  午: '火', 未: '土', 申: '金', 酉: '金', 戌: '土', 亥: '水',
}
const GENERATES = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' }
const CONTROLS = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' }

const BRANCH_COMBINE_PAIRS = new Set([
  '子丑', '丑子', '寅亥', '亥寅', '卯戌', '戌卯',
  '辰酉', '酉辰', '巳申', '申巳', '午未', '未午',
])
const BRANCH_CLASH_PAIRS = new Set([
  '子午', '午子', '丑未', '未丑', '寅申', '申寅',
  '卯酉', '酉卯', '辰戌', '戌辰', '巳亥', '亥巳',
])

function hasCompletePillars(snapshot) {
  const p = snapshot?.pillars
  return Boolean(p?.year && p?.month && p?.day && p?.hour)
}

function offsetToMinutes(offset) {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(String(offset || '').trim())
  if (!m) return null
  const sign = m[1] === '-' ? -1 : 1
  return sign * (Number(m[2]) * 60 + Number(m[3]))
}

function detectDst(zone, dateStr, timeStr, snapshotDstApplied) {
  const utcOffset = toUtcOffset(zone, dateStr, timeStr)
  const rawZone = String(zone || 'Asia/Shanghai').trim().split(' ')[0]
  if (snapshotDstApplied === true) {
    return { utcOffset, dstActive: true, dstNote: `档案已标记夏令时（${utcOffset}）` }
  }
  if (/^[+-]\d{2}:\d{2}$/.test(rawZone)) {
    return { utcOffset, dstActive: false, dstNote: `固定偏移 ${utcOffset}（未记录夏令时标记）` }
  }
  const year = Number(String(dateStr || '').slice(0, 4)) || 2000
  const birthMin = offsetToMinutes(utcOffset)
  const janMin = offsetToMinutes(toUtcOffset(rawZone, `${year}-01-15`, '12:00'))
  const julMin = offsetToMinutes(toUtcOffset(rawZone, `${year}-07-15`, '12:00'))
  if (birthMin !== null && janMin !== null && julMin !== null) {
    const stdMin = Math.min(janMin, julMin)
    if (birthMin > stdMin) {
      return { utcOffset, dstActive: true, dstNote: `处于夏令时（${utcOffset}，较标准时快 ${birthMin - stdMin} 分钟）` }
    }
    if (janMin !== julMin) {
      return { utcOffset, dstActive: false, dstNote: `处于标准时（${utcOffset}，该时区当年实行夏令时）` }
    }
  }
  return { utcOffset, dstActive: false, dstNote: `标准时（${utcOffset}）` }
}

function computeElements(snapshot) {
  const detailItems = snapshot?.detail?.elements?.items
  if (Array.isArray(detailItems) && detailItems.length > 0) {
    const cleaned = ELEMENTS.map((el) => {
      const found = detailItems.find((item) => item?.element === el)
      const pct = Number(found?.pct) || 0
      return { element: el, pct: Number(pct.toFixed(1)), label: found?.label || `${pct}%` }
    })
    const total = cleaned.reduce((sum, x) => sum + x.pct, 0)
    if (total > 0) {
      const sorted = [...cleaned].sort((a, b) => b.pct - a.pct)
      return {
        source: 'detail',
        items: cleaned,
        strongest: snapshot.detail.elements.strongest || sorted[0].element,
        weakest: snapshot.detail.elements.weakest || sorted[sorted.length - 1].element,
      }
    }
  }

  const counts = { 木: 0, 火: 0, 土: 0, 金: 0, 水: 0 }
  const p = snapshot.pillars
  for (const key of ['year', 'month', 'day', 'hour']) {
    const gz = String(p?.[key] || '')
    const stemEl = STEM_INFO[gz[0]]?.element
    const branchEl = BRANCH_ELEMENT[gz[1]]
    if (stemEl) counts[stemEl] += 1
    if (branchEl) counts[branchEl] += 1
  }
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0) || 1
  const items = ELEMENTS.map((el) => {
    const pct = Number(((counts[el] / total) * 100).toFixed(1))
    return { element: el, pct, label: `${pct}%（${counts[el]}/8）` }
  })
  const sorted = [...items].sort((a, b) => b.pct - a.pct)
  return {
    source: 'pillars-count',
    items,
    strongest: sorted[0].element,
    weakest: sorted[sorted.length - 1].element,
  }
}

function describeDayMasterRelation(a, b) {
  const infoA = STEM_INFO[a.dayMaster.stem]
  const infoB = STEM_INFO[b.dayMaster.stem]
  if (!infoA || !infoB) {
    return { relation: '待确认', summary: `${a.label}与${b.label}日主信息不完整。` }
  }
  const samePolarity = infoA.polarity === infoB.polarity
  if (infoA.element === infoB.element) {
    const kind = samePolarity ? '比肩（同气同性）' : '劫财（同气异性）'
    return {
      relation: `比和 · ${kind}`,
      summary: `${a.label}（${a.dayMaster.stem}${infoA.element}）与${b.label}（${b.dayMaster.stem}${infoB.element}）同属${infoA.element}，易共鸣也宜划清各自边界。`,
    }
  }
  if (GENERATES[infoA.element] === infoB.element) {
    const kind = samePolarity ? '食神生发' : '伤官生发'
    return {
      relation: `相生 · ${infoA.element}生${infoB.element}（${kind}）`,
      summary: `${a.label}（${a.dayMaster.stem}${infoA.element}）生扶${b.label}（${b.dayMaster.stem}${infoB.element}），偏向主动输出与托举节奏。`,
    }
  }
  if (GENERATES[infoB.element] === infoA.element) {
    const kind = samePolarity ? '偏印滋养' : '正印滋养'
    return {
      relation: `相生 · ${infoB.element}生${infoA.element}（${kind}）`,
      summary: `${b.label}（${b.dayMaster.stem}${infoB.element}）生扶${a.label}（${a.dayMaster.stem}${infoA.element}），偏向承接支持与启发节奏。`,
    }
  }
  if (CONTROLS[infoA.element] === infoB.element) {
    const kind = samePolarity ? '偏财相制' : '正财相制'
    return {
      relation: `相克 · ${infoA.element}克${infoB.element}（${kind}）`,
      summary: `${a.label}（${a.dayMaster.stem}${infoA.element}）制衡${b.label}（${b.dayMaster.stem}${infoB.element}），目标推进感强，宜留意沟通方式。`,
    }
  }
  const kind = samePolarity ? '七杀相制' : '正官相制'
  return {
    relation: `相克 · ${infoB.element}克${infoA.element}（${kind}）`,
    summary: `${b.label}（${b.dayMaster.stem}${infoB.element}）制衡${a.label}（${a.dayMaster.stem}${infoA.element}），规则感明显，适合事先约定权责。`,
  }
}

function describeDayBranchInteraction(a, b) {
  const brA = a.pillars.day?.[1] || ''
  const brB = b.pillars.day?.[1] || ''
  const pair = `${brA}${brB}`
  let note = `日支 ${brA} / ${brB}（常规并看）`
  if (brA && brA === brB) note = `日支伏吟（同为 ${brA}），节奏相近也易放大同类情绪。`
  else if (BRANCH_COMBINE_PAIRS.has(pair)) note = `日支六合（${brA}${brB}），磨合中较易形成默契。`
  else if (BRANCH_CLASH_PAIRS.has(pair)) note = `日支六冲（${brA}${brB}），处事节奏或生活习惯差异较明显，宜留缓冲。`
  return {
    pairLabel: `${a.label} × ${b.label}`,
    fromLabel: a.label,
    toLabel: b.label,
    dayBranches: pair,
    note,
  }
}

function buildParticipantSnapshot(snapshot, nowYear) {
  const birth = snapshot.birth || {}
  const timeAlg = Number(birth.timeAlg) === 1 ? 1 : 0
  const timeAlgLabel = snapshot.basis?.timeAlgLabel || TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0]
  const { utcOffset, dstActive, dstNote } = detectDst(birth.zone, birth.date, birth.time, birth.dstApplied)
  const dayStem = snapshot.pillars.day[0]
  const stemInfo = STEM_INFO[dayStem] || { element: '', polarity: '' }

  const steps = Array.isArray(snapshot.detail?.dayun?.steps) ? snapshot.detail.dayun.steps : []
  const curStep = steps.find((st) => nowYear >= st.startYear && nowYear <= st.endYear) || null
  const curYear = curStep?.years?.find((y) => y.year === nowYear) || null

  return {
    id: snapshot.profile.id,
    label: snapshot.profile.label || snapshot.profile.id,
    relation: snapshot.profile.relation || (snapshot.profile.id === 'self' ? '本人' : '家人'),
    gender: birth.gender === '女' ? '女' : '男',
    birth: {
      date: birth.date || '',
      time: String(birth.time || '').slice(0, 5),
      place: birth.place || '自定义坐标',
      longitude: Number(birth.longitude ?? 0),
      latitude: Number(birth.latitude ?? 0),
      zone: birth.zone || 'Asia/Shanghai',
      utcOffset,
      dstActive,
      dstNote,
      timeAlg,
      timeAlgLabel,
      calendar: '公历',
      lunar: snapshot.detail?.meta?.lunar || null,
      trueSolar: snapshot.basis?.trueSolar || null,
    },
    pillars: {
      year: snapshot.pillars.year,
      month: snapshot.pillars.month,
      day: snapshot.pillars.day,
      hour: snapshot.pillars.hour,
    },
    pillarMeta: snapshot.pillarMeta
      ? {
          year: { tenGod: snapshot.pillarMeta.year?.tenGod || '', nayin: snapshot.pillarMeta.year?.nayin || '' },
          month: { tenGod: snapshot.pillarMeta.month?.tenGod || '', nayin: snapshot.pillarMeta.month?.nayin || '' },
          day: { tenGod: snapshot.pillarMeta.day?.tenGod || '', nayin: snapshot.pillarMeta.day?.nayin || '' },
          hour: { tenGod: snapshot.pillarMeta.hour?.tenGod || '', nayin: snapshot.pillarMeta.hour?.nayin || '' },
        }
      : null,
    dayMaster: {
      stem: dayStem,
      element: stemInfo.element,
      polarity: stemInfo.polarity,
      desc: snapshot.dayMasterDesc || `日主 ${dayStem}${stemInfo.element}`,
    },
    pattern: snapshot.pattern || '未标格局',
    elements: computeElements(snapshot),
    dayun: {
      currentStep: curStep
        ? {
            order: curStep.order || '',
            gz: curStep.gz || '',
            startYear: curStep.startYear,
            endYear: curStep.endYear,
            startAge: curStep.startAge,
          }
        : null,
      currentYear: curYear
        ? { year: curYear.year, age: curYear.age, gz: curYear.gz, xiaoyun: curYear.xiaoyun || '' }
        : null,
    },
    horosaVersion: snapshot.horosa?.version || null,
  }
}

function detectBasisDifferences(participants) {
  const warnings = []

  const algSet = new Set(participants.map((p) => p.birth.timeAlg))
  if (algSet.size > 1) {
    const desc = participants.map((p) => `${p.label}（${p.birth.timeAlg === 1 ? '钟表时' : '真太阳时'}）`).join(' / ')
    warnings.push({
      kind: 'timeAlg',
      severity: 'warning',
      message: `时间算法口径不一致：${desc}。跨口径对比时柱或节气边界需先核对。`,
    })
  }

  const zoneSet = new Set(participants.map((p) => `${p.birth.zone}@${p.birth.utcOffset}`))
  if (zoneSet.size > 1) {
    const desc = participants.map((p) => `${p.label}（${p.birth.zone} ${p.birth.utcOffset}）`).join(' / ')
    warnings.push({
      kind: 'timezone',
      severity: 'warning',
      message: `出生时区 / UTC 偏移不同：${desc}。对照时请以各自出生地当地时间与真太阳时为准。`,
    })
  }

  const dstMembers = participants.filter((p) => p.birth.dstActive)
  if (dstMembers.length > 0 && dstMembers.length < participants.length) {
    warnings.push({
      kind: 'dst',
      severity: 'warning',
      message: `存在夏令时差异：${dstMembers.map((p) => `${p.label}（${p.birth.utcOffset}）`).join('、')} 出生日期处于夏令时，其余档案为标准时。`,
    })
  } else if (dstMembers.length === participants.length && dstMembers.length > 0) {
    warnings.push({
      kind: 'dst',
      severity: 'info',
      message: `所选档案均处于夏令时区间（${dstMembers.map((p) => `${p.label} ${p.birth.utcOffset}`).join(' / ')}），请确认录入时刻为当时钟表时。`,
    })
  }

  const solarFlags = new Set(participants.map((p) => Boolean(p.birth.trueSolar)))
  if (solarFlags.size > 1) {
    const missingSolar = participants.filter((p) => !p.birth.trueSolar).map((p) => p.label)
    warnings.push({
      kind: 'trueSolar',
      severity: 'warning',
      message: `真太阳时记录不齐：${missingSolar.join('、')} 缺少底座返回的真太阳时记录。`,
    })
  }

  const lons = participants.map((p) => p.birth.longitude).filter((n) => Number.isFinite(n))
  if (lons.length >= 2) {
    const span = Math.max(...lons) - Math.min(...lons)
    if (span >= 5) {
      warnings.push({
        kind: 'longitude',
        severity: 'info',
        message: `出生地经度跨度约 ${span.toFixed(1)}°（约合 ${Math.round(span * 4)} 分钟地方时差），对照时建议优先关注真太阳时差异。`,
      })
    }
  }

  const versions = [...new Set(participants.map((p) => p.horosaVersion).filter(Boolean))]
  if (versions.length > 1) {
    warnings.push({
      kind: 'version',
      severity: 'info',
      message: `快照来自不同底座版本（${versions.join(' / ')}），格局或五行统计口径可能存在细微差异。`,
    })
  }

  return warnings
}

function toRelativePartyInput(participant) {
  const hhmm = participant.birth.time.slice(0, 5)
  const fullTime = /^\d{2}:\d{2}:\d{2}$/.test(participant.birth.time) ? participant.birth.time : `${hhmm}:00`
  return {
    date: participant.birth.date,
    time: fullTime,
    zone: participant.birth.utcOffset || toUtcOffset(participant.birth.zone, participant.birth.date, hhmm),
    lat: toHorosaLat(participant.birth.latitude),
    lon: toHorosaLon(participant.birth.longitude),
    ad: 1,
    name: participant.label,
    gender: participant.gender === '女' ? '0' : '1',
  }
}

function extractHorosaRelativeSummary(envelope) {
  const data = envelope?.data || {}
  const rawSummary =
    (typeof data.summary === 'string' && data.summary.trim()) ||
    (typeof data.export_snapshot?.export_text === 'string' && data.export_snapshot.export_text.trim()) ||
    (typeof data.snapshot_text === 'string' && data.snapshot_text.trim()) ||
    ''
  const excerpt = rawSummary
    ? rawSummary.slice(0, 1200)
    : JSON.stringify(data).slice(0, 600)
  const firstLine = rawSummary.split(/\r?\n/).find((line) => line.trim()) || '已返回双人关系盘数据（horosa_astro_relative）。'
  return {
    tool: HOROSA_RELATIVE_TOOL,
    version: envelope?.version || null,
    summary: firstLine.slice(0, 200),
    excerpt,
  }
}

/**
 * 校验并规范化外部/持久化读取的自足合盘快照（防止脏数据或凭据字段进入上下文）。
 */
export function normalizeSynastrySnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.schema !== SYNASTRY_SCHEMA) return null
  if (!Array.isArray(raw.participants) || raw.participants.length < 2) return null
  return {
    schema: SYNASTRY_SCHEMA,
    id: String(raw.id || ''),
    generatedAt: String(raw.generatedAt || ''),
    nowYear: Number(raw.nowYear) || new Date().getFullYear(),
    basis: raw.basis === 'horosa-relative' ? 'horosa-relative' : 'snapshot-deterministic',
    basisLabel: String(raw.basisLabel || (raw.basis === 'horosa-relative' ? '底座双人关系盘 + 快照对照' : '快照确定性对照')),
    fallbackReason: raw.fallbackReason ? String(raw.fallbackReason) : null,
    engine: {
      tool: raw.engine?.tool ? String(raw.engine.tool) : null,
      version: raw.engine?.version ? String(raw.engine.version) : null,
      sourceLabel: String(raw.engine?.sourceLabel || ''),
    },
    horosaRelative: raw.horosaRelative && typeof raw.horosaRelative === 'object'
      ? {
          tool: HOROSA_RELATIVE_TOOL,
          version: raw.horosaRelative.version ? String(raw.horosaRelative.version) : null,
          summary: String(raw.horosaRelative.summary || ''),
          excerpt: String(raw.horosaRelative.excerpt || '').slice(0, 1200),
        }
      : null,
    participants: raw.participants,
    basisDifferences: Array.isArray(raw.basisDifferences) ? raw.basisDifferences : [],
    dayMasterRelations: Array.isArray(raw.dayMasterRelations) ? raw.dayMasterRelations : [],
    branchInteractions: Array.isArray(raw.branchInteractions) ? raw.branchInteractions : [],
    summaryLines: Array.isArray(raw.summaryLines) ? raw.summaryLines : [],
  }
}

/**
 * 构建多人命盘合盘对照（严格只读；缺盘/未出盘立即拦截，绝不返回残缺合盘）。
 */
export async function buildSynastryComparison(
  dataDir,
  profileIds,
  { horosaPort, useHorosa = true, nowYear = new Date().getFullYear() } = {},
) {
  if (!Array.isArray(profileIds)) {
    return {
      ok: false,
      error: 'INSUFFICIENT_PROFILES',
      message: '请至少选择 2 份不同的命盘档案进行合盘对照。',
    }
  }

  const uniqueIds = []
  const seen = new Set()
  for (const raw of profileIds) {
    const id = String(raw ?? '').trim()
    if (!id) continue
    if (!PROFILE_ID_RE.test(id)) {
      return {
        ok: false,
        error: 'INVALID_PROFILE_ID',
        message: `无效的命盘档案标识：${id}`,
      }
    }
    if (!seen.has(id)) {
      seen.add(id)
      uniqueIds.push(id)
    }
  }

  if (uniqueIds.length < 2) {
    return {
      ok: false,
      error: 'INSUFFICIENT_PROFILES',
      message: '请至少选择 2 份不同的命盘档案进行合盘对照。',
    }
  }

  const metaIndex = readBaziProfilesMeta(dataDir)
  const metaMap = new Map(metaIndex.profiles.map((p) => [p.id, p]))
  const missing = []
  const loadedSnapshots = []

  for (const id of uniqueIds) {
    const meta = metaMap.get(id)
    const fallbackLabel = meta?.label || id
    const fallbackRelation = meta?.relation || (id === 'self' ? '本人' : '未注')
    const read = readBaziProfile(dataDir, id)
    if (read.state !== 'ready' || !read.snapshot) {
      missing.push({
        id,
        label: fallbackLabel,
        relation: fallbackRelation,
        reason: read.reason || '档案不存在或已被删除',
      })
      continue
    }
    if (!hasCompletePillars(read.snapshot)) {
      missing.push({
        id,
        label: read.snapshot.profile?.label || fallbackLabel,
        relation: read.snapshot.profile?.relation || fallbackRelation,
        reason: '尚未完成出盘（缺少完整四柱）',
      })
      continue
    }
    loadedSnapshots.push(read.snapshot)
  }

  if (missing.length > 0) {
    return {
      ok: false,
      error: 'INCOMPLETE_PROFILES',
      missing,
      message: `有 ${missing.length} 份所选命盘缺失或尚未出盘，无法生成合盘对照：${missing.map((m) => m.label).join('、')}。请先补录或完成出盘。`,
    }
  }

  const participants = loadedSnapshots.map((snap) => buildParticipantSnapshot(snap, nowYear))
  const basisDifferences = detectBasisDifferences(participants)

  const dayMasterRelations = []
  const branchInteractions = []
  for (let i = 0; i < participants.length; i += 1) {
    for (let j = i + 1; j < participants.length; j += 1) {
      const a = participants[i]
      const b = participants[j]
      const dm = describeDayMasterRelation(a, b)
      dayMasterRelations.push({
        fromId: a.id,
        toId: b.id,
        fromLabel: a.label,
        toLabel: b.label,
        fromDayMaster: `${a.dayMaster.stem}${a.dayMaster.element}`,
        toDayMaster: `${b.dayMaster.stem}${b.dayMaster.element}`,
        relation: dm.relation,
        summary: dm.summary,
      })
      branchInteractions.push(describeDayBranchInteraction(a, b))
    }
  }

  // 分析引擎：双人优先尝试本地底座 horosa_astro_relative，否则诚实回退快照确定性对照
  let basis = 'snapshot-deterministic'
  let fallbackReason = null
  let horosaRelative = null
  let engine = {
    tool: null,
    version: null,
    sourceLabel: '已保存命盘快照确定性对照',
  }

  if (!useHorosa) {
    fallbackReason = '已指定离线确定性对照模式（未调用底座）。'
  } else if (participants.length !== 2) {
    fallbackReason = `horosa_astro_relative 仅支持双人合盘，当前为 ${participants.length} 人对照，已回退为基于已保存快照的确定性对照。`
  } else {
    const probe = await checkHorosaEndpoint({ port: horosaPort, dataDir })
    if (probe.verdict !== 'horosa-ready') {
      fallbackReason = `本地玄学底座不可用（${probe.verdict}），已回退为基于已保存命盘快照的确定性对照。`
    } else {
      const inner = toRelativePartyInput(participants[0])
      const outer = toRelativePartyInput(participants[1])
      if (!inner.lat || !inner.lon || !outer.lat || !outer.lon) {
        fallbackReason = '经纬度坐标不完整，已回退为基于已保存命盘快照的确定性对照。'
      } else {
        const called = await callHorosaMcpTool({
          name: HOROSA_RELATIVE_TOOL,
          args: {
            inner,
            outer,
            agent_confirmed_settings: true,
            defaults_accepted: true,
            clarification_notes: '玄枢 v2.1 合盘对照：用户显式点击「生成合盘对照」触发，透传两份已确认档案出生信息与默认合盘参数。',
          },
          port: horosaPort,
          dataDir,
        })
        if (called.ok && called.envelope?.ok === true) {
          basis = 'horosa-relative'
          horosaRelative = extractHorosaRelativeSummary(called.envelope)
          engine = {
            tool: HOROSA_RELATIVE_TOOL,
            version: called.envelope.version || null,
            sourceLabel: `horosa_astro_relative${called.envelope.version ? ` v${called.envelope.version}` : ''} + 快照对照`,
          }
        } else {
          const reason =
            called.envelope?.error?.message ||
            called.detail ||
            called.error ||
            '底座返回异常'
          fallbackReason = `horosa_astro_relative 调用失败（${reason}），已回退为基于已保存命盘快照的确定性对照。`
        }
      }
    }
  }

  const summaryLines = [
    `参与对照：${participants.map((p) => `${p.label}（${p.relation} · ${p.pillars.day}）`).join('、')}`,
    ...dayMasterRelations.map((r) => `${r.fromLabel} × ${r.toLabel}：${r.relation}`),
    ...(basisDifferences.length > 0 ? [`口径提示：发现 ${basisDifferences.length} 项口径或时区差异`] : ['口径提示：所选档案时间算法与时区口径一致']),
  ]

  const synastry = {
    schema: SYNASTRY_SCHEMA,
    id: `syn-${randomUUID().slice(0, 8)}`,
    generatedAt: new Date().toISOString(),
    nowYear,
    basis,
    basisLabel: basis === 'horosa-relative' ? '底座双人关系盘 + 快照对照' : '快照确定性对照',
    fallbackReason,
    engine,
    horosaRelative,
    participants,
    basisDifferences,
    dayMasterRelations,
    branchInteractions,
    summaryLines,
  }

  return { ok: true, synastry }
}

/**
 * 将自足合盘快照格式化为注入 systemPrompt 的依据正文（绝不伪装成用户消息）。
 */
export function formatSynastryContextMarkdown(raw) {
  const syn = normalizeSynastrySnapshot(raw)
  if (!syn) return ''
  const lines = [
    `## 本次合盘对照依据（自足快照 · ${syn.basis}）`,
    `分析来源：${syn.basisLabel}${syn.engine.version ? `（底座 v${syn.engine.version}）` : ''}`,
  ]
  if (syn.fallbackReason) {
    lines.push(`降级说明：${syn.fallbackReason}`)
  }
  lines.push('')
  lines.push('### 参与档案与出生口径')
  for (const p of syn.participants) {
    const dy = p.dayun?.currentStep
      ? `${p.dayun.currentStep.gz}（${p.dayun.currentStep.startYear}–${p.dayun.currentStep.endYear}）`
      : '无'
    const ln = p.dayun?.currentYear ? `${p.dayun.currentYear.year} ${p.dayun.currentYear.gz}` : '无'
    const elSummary = p.elements?.items?.map((x) => `${x.element}${x.pct}%`).join(' / ') || '无'
    lines.push(
      `- **${p.label}**（关系：${p.relation} · ${p.gender}）：${p.birth.date} ${p.birth.time} · ${p.birth.place}（${p.birth.zone} ${p.birth.utcOffset}，${p.birth.dstActive ? '夏令时' : '标准时'}，${p.birth.timeAlg === 1 ? '钟表时' : '真太阳时'}${p.birth.trueSolar ? `，真太阳时 ${p.birth.trueSolar}` : ''}）`,
    )
    lines.push(
      `  四柱：年${p.pillars.year} 月${p.pillars.month} 日${p.pillars.day} 时${p.pillars.hour} · 日主${p.dayMaster.stem}${p.dayMaster.element} · 格局：${p.pattern} · 五行(${p.elements?.source === 'detail' ? '底座' : '四柱计数'})：${elSummary} · 当前大运：${dy} · 流年：${ln}`,
    )
  }
  if (syn.basisDifferences.length > 0) {
    lines.push('')
    lines.push('### 口径差异提示')
    for (const d of syn.basisDifferences) {
      lines.push(`- ${d.message}`)
    }
  }
  if (syn.dayMasterRelations.length > 0) {
    lines.push('')
    lines.push('### 日主五行生克与日支对照')
    for (const r of syn.dayMasterRelations) {
      lines.push(`- ${r.fromLabel}（${r.fromDayMaster}）× ${r.toLabel}（${r.toDayMaster}）：${r.relation} — ${r.summary}`)
    }
    for (const b of syn.branchInteractions) {
      lines.push(`- ${b.pairLabel}：${b.note}`)
    }
  }
  if (syn.horosaRelative) {
    lines.push('')
    lines.push(`### 底座关系盘摘要（${syn.horosaRelative.tool}）`)
    lines.push(syn.horosaRelative.excerpt)
  }
  lines.push('')
  lines.push('回答要求：以上合盘依据为系统只读快照，请如实区分关系、出生口径及降级说明，不臆造未计算的星历细节。')
  return lines.join('\n')
}
