/**
 * T03 · 八字快照与离线城市/时区辅助（对齐 horosa_cn_bazi_birth 真实契约）。
 *
 * 实测上游形状（来自 v1 packages/xuanshu-host/lib/horosa/bazi.mjs）：
 *   - 请求必填：date / time / zone（如 "+08:00"）/ lat（如 "30n16"）/ lon（如 "120e09"）；
 *   - 确认闸：必须传 agent_confirmed_settings: true 与 clarification_notes，否则恒被拦截；
 *   - 返回四柱：env.data.bazi.fourColumns.{year, month, day, time}.ganzi（时柱键是 time）；
 *   - 真太阳时：从 env.data.snapshot_text 解析「真太阳时：YYYY-MM-DD HH:mm:ss」。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import {
  callHorosaMcpTool,
  checkHorosaEndpoint,
  HOROSA_BAZI_TOOL,
  startHorosaServe,
} from './horosa.mjs'

export const BAZI_SNAPSHOT_SCHEMA = 'xuanshu/bazi-snapshot@1'
export const TIME_ALG_LABELS = {
  0: '真太阳时（经度 + 均时差校正）',
  1: '直接时间（钟表时，不做校正）',
  3: '平太阳时（仅经度校正，无均时差）',
}

export const BUILTIN_CITIES = [
  { label: '浙江 · 杭州', longitude: 120.1551, latitude: 30.2741, timezone: 'Asia/Shanghai' },
  { label: '上海', longitude: 121.4737, latitude: 31.2304, timezone: 'Asia/Shanghai' },
  { label: '北京', longitude: 116.4074, latitude: 39.9042, timezone: 'Asia/Shanghai' },
  { label: '广东 · 深圳', longitude: 114.0579, latitude: 22.5431, timezone: 'Asia/Shanghai' },
  { label: '广东 · 广州', longitude: 113.2644, latitude: 23.1291, timezone: 'Asia/Shanghai' },
  { label: '四川 · 成都', longitude: 104.0668, latitude: 30.5728, timezone: 'Asia/Shanghai' },
  { label: '江苏 · 南京', longitude: 118.7969, latitude: 32.0603, timezone: 'Asia/Shanghai' },
  { label: '湖北 · 武汉', longitude: 114.3054, latitude: 30.5931, timezone: 'Asia/Shanghai' },
  { label: '陕西 · 西安', longitude: 108.9398, latitude: 34.3416, timezone: 'Asia/Shanghai' },
  { label: '重庆', longitude: 106.5516, latitude: 29.563, timezone: 'Asia/Shanghai' },
  { label: '浙江 · 宁波', longitude: 121.544, latitude: 29.8683, timezone: 'Asia/Shanghai' },
  { label: '台湾 · 台北', longitude: 121.5654, latitude: 25.033, timezone: 'Asia/Taipei' },
  { label: '香港', longitude: 114.1694, latitude: 22.3193, timezone: 'Asia/Hong_Kong' },
]

const GANZI_RE = /^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/
const DEFAULT_CLARIFICATION_NOTES =
  '玄枢 v2 出盘口径：透传出生信息（date/time/zone/lat/lon/gender）与时间算法 timeAlg，本次由用户确认后出盘（agent_confirmed_settings=true）。'

export function baziSnapshotFile(dataDir) {
  return join(dataDir, 'bazi', 'snapshot.json')
}

export function searchCities(query = '', limit = 20) {
  const q = String(query || '').trim().toLowerCase()
  const list = q ? BUILTIN_CITIES.filter((c) => c.label.toLowerCase().includes(q)) : BUILTIN_CITIES
  return list.slice(0, Math.min(50, Math.max(1, limit)))
}

export function toHorosaLat(deg) {
  const num = Number(deg)
  if (!Number.isFinite(num)) return null
  const hemi = num < 0 ? 's' : 'n'
  const abs = Math.abs(num)
  const d = Math.floor(abs)
  const m = Math.round((abs - d) * 60)
  return m === 60 ? `${d + 1}${hemi}00` : `${d}${hemi}${String(m).padStart(2, '0')}`
}

export function toHorosaLon(deg) {
  const num = Number(deg)
  if (!Number.isFinite(num)) return null
  const hemi = num < 0 ? 'w' : 'e'
  const abs = Math.abs(num)
  const d = Math.floor(abs)
  const m = Math.round((abs - d) * 60)
  return m === 60 ? `${d + 1}${hemi}00` : `${d}${hemi}${String(m).padStart(2, '0')}`
}

export function toUtcOffset(zone, dateStr = '2000-01-01', timeStr = '12:00') {
  const raw = String(zone || '+08:00').trim().split(' ')[0]
  if (/^[+-]\d{2}:\d{2}$/.test(raw)) return raw
  try {
    const [y, m, d] = dateStr.split('-').map(Number)
    const [hh, mm] = timeStr.slice(0, 5).split(':').map(Number)
    const ref = new Date(Date.UTC(y || 2000, (m || 1) - 1, d || 1, hh || 12, mm || 0))
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: raw, timeZoneName: 'shortOffset' }).formatToParts(ref)
    const gmt = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT+8'
    const match = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(gmt)
    if (match) return `${match[1]}${match[2].padStart(2, '0')}:${match[3] || '00'}`
    if (gmt === 'GMT' || gmt === 'UTC') return '+00:00'
  } catch { /* fallback below */ }
  return '+08:00'
}

export function buildHorosaBaziArgs({ date, time, zone, longitude, latitude, gender, timeAlg = 0 }) {
  const args = {
    date,
    time: time.slice(0, 5),
    zone: toUtcOffset(zone, date, time),
    lat: toHorosaLat(latitude),
    lon: toHorosaLon(longitude),
    gender: gender === '女' ? '0' : '1',
    agent_confirmed_settings: true,
    clarification_notes: DEFAULT_CLARIFICATION_NOTES,
  }
  if (timeAlg === 1 || timeAlg === 3) args.timeAlg = timeAlg
  return args
}

function pillarGanzi(node) {
  if (typeof node === 'string') return GANZI_RE.test(node.trim()) ? node.trim() : null
  if (!node || typeof node !== 'object') return null
  const raw = 'ganzi' in node ? String(node.ganzi ?? '').trim() : String(node.ganZhi ?? '').trim()
  return GANZI_RE.test(raw) ? raw : null
}

function extractTrueSolarFromText(text) {
  const match = /真太阳时\s*[：:]\s*(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)/.exec(String(text || ''))
  return match ? `${match[1]} ${match[2]}` : null
}

function parseExportTablePillars(exportText) {
  if (typeof exportText !== 'string' || !exportText) return null
  const rows = {}
  for (const line of exportText.split(/\r?\n/)) {
    const m = /^\|\s*(年柱|月柱|日柱|时柱)\s*\|\s*([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])\s*\|\s*([^|]*)\|\s*([^|]*)\|\s*([^|]*)/.exec(line.trim())
    if (!m) continue
    const slot = { 年柱: 'year', 月柱: 'month', 日柱: 'day', 时柱: 'hour' }[m[1]]
    rows[slot] = {
      ganzi: m[2].trim(),
      hiddenStems: m[3].trim(),
      tenGod: m[4].trim(),
      nayin: m[5].trim(),
    }
  }
  if (!rows.year || !rows.month || !rows.day || !rows.hour) return null
  return {
    pillars: { year: rows.year.ganzi, month: rows.month.ganzi, day: rows.day.ganzi, hour: rows.hour.ganzi },
    pillarMeta: {
      year: { tenGod: rows.year.tenGod, hiddenStems: rows.year.hiddenStems, nayin: rows.year.nayin },
      month: { tenGod: rows.month.tenGod, hiddenStems: rows.month.hiddenStems, nayin: rows.month.nayin },
      day: { tenGod: rows.day.tenGod, hiddenStems: rows.day.hiddenStems, nayin: rows.day.nayin },
      hour: { tenGod: rows.hour.tenGod, hiddenStems: rows.hour.hiddenStems, nayin: rows.hour.nayin },
    },
  }
}

export function parseHorosaBaziEnvelope(envelope) {
  if (!envelope || typeof envelope !== 'object') {
    return { ok: false, phase: 'invalid', message: '底座未返回有效的排盘结果。' }
  }
  if (envelope.ok === false && envelope.error?.code === 'agent_guidance.required') {
    const prompt = envelope.error?.details?.agent_recovery?.prompt_to_user || envelope.error?.message
    return {
      ok: false,
      phase: 'gate',
      message: prompt || '玄学底座需要你进一步确认出生口径（本次未落盘）。',
    }
  }
  if (envelope.ok !== true) {
    return {
      ok: false,
      phase: 'error',
      message: envelope.error?.message || '玄学底座返回了排盘错误。',
    }
  }

  const exportText =
    typeof envelope.data?.export_snapshot?.export_text === 'string'
      ? envelope.data.export_snapshot.export_text
      : (typeof envelope.data?.snapshot_text === 'string' ? envelope.data.snapshot_text : '')

  // v0.57.0+ 默认返回 export_snapshot.export_text（含四柱、藏干、十神、纳音、格局）
  const fromExport = parseExportTablePillars(exportText)
  if (fromExport) {
    const patternMatch = /^格局[：:]\s*([^\n（(]+)/m.exec(exportText)
    const dmMatch = /^(日主[^\n]+)/m.exec(exportText)
    return {
      ok: true,
      phase: 'ok',
      version: envelope.version || null,
      pillars: fromExport.pillars,
      pillarMeta: fromExport.pillarMeta,
      pattern: patternMatch ? patternMatch[1].trim() : undefined,
      dayMasterDesc: dmMatch ? dmMatch[1].trim() : undefined,
      trueSolar: extractTrueSolarFromText(exportText),
      snapshotText: exportText || undefined,
    }
  }

  // 兼容 v0.40.1 旧结构 data.bazi.fourColumns
  const fc = envelope.data?.bazi?.fourColumns
  const year = pillarGanzi(fc?.year ?? envelope.data?.bazi?.year)
  const month = pillarGanzi(fc?.month ?? envelope.data?.bazi?.month)
  const day = pillarGanzi(fc?.day ?? envelope.data?.bazi?.day)
  const hour = pillarGanzi(fc?.time ?? fc?.hour ?? envelope.data?.bazi?.hour)
  if (!year || !month || !day || !hour) {
    return { ok: false, phase: 'invalid', message: '排盘结果中四柱字段不完整。' }
  }
  const extractMeta = (node) => ({
    tenGod: typeof node?.tenGod === 'string' ? node.tenGod : (typeof node?.shishen === 'string' ? node.shishen : ''),
    hiddenStems: Array.isArray(node?.canggan) ? node.canggan.join(' ') : (typeof node?.hiddenStems === 'string' ? node.hiddenStems : ''),
    nayin: typeof node?.nayin === 'string' ? node.nayin : (typeof node?.naYin === 'string' ? node.naYin : ''),
  })
  return {
    ok: true,
    phase: 'ok',
    version: envelope.version || null,
    pillars: { year, month, day, hour },
    pillarMeta: {
      year: extractMeta(fc?.year),
      month: extractMeta(fc?.month),
      day: extractMeta(fc?.day),
      hour: extractMeta(fc?.time ?? fc?.hour),
    },
    trueSolar: extractTrueSolarFromText(exportText),
    snapshotText: exportText || undefined,
  }
}

export function readBaziSnapshot(dataDir) {
  const file = baziSnapshotFile(dataDir)
  if (!existsSync(file)) return { state: 'empty', snapshot: null, reason: null }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema !== BAZI_SNAPSHOT_SCHEMA || !data?.birth) {
      return { state: 'error', snapshot: null, reason: '八字快照格式不符合当前版本' }
    }
    return { state: 'ready', snapshot: data, reason: null }
  } catch (error) {
    return { state: 'error', snapshot: null, reason: `读取快照失败：${error instanceof Error ? error.message : String(error)}` }
  }
}

export function writeBaziSnapshot(dataDir, snapshot) {
  const file = baziSnapshotFile(dataDir)
  writeFileAtomic(file, `${JSON.stringify(snapshot, null, 2)}\n`)
  const basePuPath = join(dataDir, 'pus', '_base', 'manifest.md')
  const pillarsText = snapshot.pillars
    ? `年柱 ${snapshot.pillars.year} · 月柱 ${snapshot.pillars.month} · 日柱 ${snapshot.pillars.day} · 时柱 ${snapshot.pillars.hour}`
    : '待玄学底座出盘'
  const solarLine = snapshot.basis?.trueSolar ? `真太阳时：${snapshot.basis.trueSolar}` : '真太阳时：尚未由底座计算'
  writeFileAtomic(
    basePuPath,
    `---\nspec: pu/1\nname: "底座"\nlevel: base\ntags: []\nsource: manual\nupdated_at: ${JSON.stringify(snapshot.generatedAt)}\n---\n# 底座（概览）\n${pillarsText}\n${solarLine}\n出生：${snapshot.birth.date} ${snapshot.birth.time}（${snapshot.birth.place || '自定义坐标'} · ${snapshot.birth.zone}）\n`,
  )
  return file
}

/**
 * 保存出生信息并出盘：
 *   - 底座未启动且 autoStart=true 时，先自动托管启动本机已安装的同版 horosa-skill；
 *   - 底座就绪时严格按 horosa_cn_bazi_birth 真实契约出盘并解析 fourColumns.{year,month,day,time}.ganzi；
 *   - 命中澄清闸时绝不落盘；底座确实不可用时诚实只存出生信息（pillars: null）。
 */
export async function castOrSaveBazi(dataDir, input, { horosaPort, autoStart = false } = {}) {
  const date = String(input?.date || '').trim()
  const time = String(input?.time || '').trim()
  const gender = input?.gender === '女' ? '女' : '男'
  const place = String(input?.place || '').trim()
  const longitude = Number(input?.longitude)
  const latitude = Number(input?.latitude)
  const zone = String(input?.zone || 'Asia/Shanghai').trim()
  const timeAlg = Number.isInteger(Number(input?.timeAlg)) && [0, 1, 3].includes(Number(input?.timeAlg))
    ? Number(input.timeAlg)
    : 0

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) {
    throw new Error('请填写正确的出生日期（YYYY-MM-DD）与时间（HH:mm）')
  }

  let probe = await checkHorosaEndpoint({ port: horosaPort, dataDir })
  if (probe.verdict === 'free' && autoStart) {
    const started = await startHorosaServe({ dataDir, port: horosaPort })
    if (started.ok) {
      probe = await checkHorosaEndpoint({ port: horosaPort, dataDir })
    } else {
      probe = { ...probe, detail: started.detail }
    }
  }

  let failureNote = probe.detail
  if (probe.verdict === 'horosa-ready') {
    const args = buildHorosaBaziArgs({ date, time, zone, longitude, latitude, gender, timeAlg })
    if (!args.lat || !args.lon) {
      throw new Error('缺少有效的经纬度坐标，无法按真太阳时出盘。')
    }
    const called = await callHorosaMcpTool({ name: HOROSA_BAZI_TOOL, port: horosaPort, args, dataDir })
    if (called.ok && called.envelope) {
      const parsed = parseHorosaBaziEnvelope(called.envelope)
      if (parsed.phase === 'gate') {
        return { ok: false, clarification: true, message: parsed.message, envelope: called.envelope }
      }
      if (parsed.ok) {
        const snapshot = {
          schema: BAZI_SNAPSHOT_SCHEMA,
          generatedAt: new Date().toISOString(),
          birth: { date, time: time.slice(0, 5), gender, place, longitude, latitude, zone, timeAlg },
          pillars: parsed.pillars,
          pillarMeta: parsed.pillarMeta,
          pattern: parsed.pattern,
          dayMasterDesc: parsed.dayMasterDesc,
          basis: {
            clock: time.slice(0, 5),
            trueSolar: parsed.trueSolar || undefined,
            timeAlgLabel: TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0],
          },
          horosa: { ready: true, version: parsed.version },
        }
        writeBaziSnapshot(dataDir, snapshot)
        return { ok: true, horosaUsed: true, snapshot }
      }
      failureNote = parsed.message
    } else {
      failureNote = called.detail || '调用玄学底座出盘失败。'
    }
  }

  const snapshot = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: new Date().toISOString(),
    birth: { date, time: time.slice(0, 5), gender, place, longitude, latitude, zone, timeAlg },
    pillars: null,
    basis: {
      clock: time.slice(0, 5),
      trueSolar: undefined,
      timeAlgLabel: TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0],
    },
    horosa: { ready: false, note: failureNote },
  }
  writeBaziSnapshot(dataDir, snapshot)
  return {
    ok: true,
    horosaUsed: false,
    message: `出生信息已保存，暂未完成出盘：${failureNote}`,
    snapshot,
  }
}

export async function recastSavedBazi(dataDir, { horosaPort, autoStart = true } = {}) {
  const existing = readBaziSnapshot(dataDir)
  if (existing.state !== 'ready' || !existing.snapshot?.birth) {
    throw new Error('尚未保存出生信息，请先录入出生时刻与地点。')
  }
  return castOrSaveBazi(dataDir, existing.snapshot.birth, { horosaPort, autoStart })
}
