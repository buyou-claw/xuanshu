/**
 * T03 · 八字快照与离线城市/时区辅助（对齐 horosa_cn_bazi_birth 真实契约）。
 *
 * 实测上游形状（来自 v1 packages/xuanshu-host/lib/horosa/bazi.mjs）：
 *   - 请求必填：date / time / zone（如 "+08:00"）/ lat（如 "30n16"）/ lon（如 "120e09"）；
 *   - 确认闸：必须传 agent_confirmed_settings: true 与 clarification_notes，否则恒被拦截；
 *   - 返回四柱：env.data.bazi.fourColumns.{year, month, day, time}.ganzi（时柱键是 time）；
 *   - 真太阳时：从 env.data.snapshot_text 解析「真太阳时：YYYY-MM-DD HH:mm:ss」。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import {
  callHorosaMcpTool,
  checkHorosaEndpoint,
  HOROSA_BAZI_TOOL,
  startHorosaServe,
} from './horosa.mjs'

export const BAZI_SNAPSHOT_SCHEMA = 'xuanshu/bazi-snapshot@1'
export const BAZI_PROFILES_SCHEMA = 'xuanshu/bazi-profiles@1'
export const PROFILE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/i
export const TIME_ALG_LABELS = {
  0: '真太阳时（经度 + 均时差校正）',
  1: '钟表时（直接时间，不做校正）',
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

function baziProfilesDir(dataDir) {
  return join(dataDir, 'bazi', 'profiles')
}

function baziProfilesIndexFile(dataDir) {
  return join(baziProfilesDir(dataDir), 'index.json')
}

function baziProfileFile(dataDir, profileId) {
  const id = String(profileId || '').trim()
  if (!PROFILE_ID_RE.test(id)) {
    throw new Error('无效的命盘档案标识')
  }
  const baseDir = resolve(baziProfilesDir(dataDir))
  const target = resolve(baseDir, `${id}.json`)
  if (!target.startsWith(`${baseDir}${sep}`)) {
    throw new Error('无效的命盘档案标识')
  }
  return target
}

/**
 * 只读读取命盘索引元数据（不触发迁移写入）。
 */
export function readBaziProfilesMeta(dataDir) {
  const index = readProfilesIndex(dataDir, { migrate: false })
  if (index.profiles.length > 0) return index
  const legacyFile = baziSnapshotFile(dataDir)
  if (!existsSync(legacyFile)) return index
  try {
    const snap = JSON.parse(readFileSync(legacyFile, 'utf8'))
    if (snap?.schema === BAZI_SNAPSHOT_SCHEMA && snap?.birth) {
      const id = 'self'
      const label = String(snap.profile?.label || '本人').trim() || '本人'
      const relation = String(snap.profile?.relation || '本人').trim() || '本人'
      return {
        schema: BAZI_PROFILES_SCHEMA,
        activeId: id,
        profiles: [{ id, label, relation, updatedAt: snap.generatedAt || '' }],
      }
    }
  } catch { /* ignore broken legacy snapshot */ }
  return index
}

/**
 * 只读读取单份命盘档案完整快照（校验 PROFILE_ID_RE 与路径边界，绝不改写 snapshot.json / activeId / manifest.md）。
 */
export function readBaziProfile(dataDir, profileId) {
  const id = String(profileId || '').trim()
  const file = baziProfileFile(dataDir, id)
  const index = readProfilesIndex(dataDir, { migrate: false })
  const meta = index.profiles.find((p) => p.id === id) || null

  if (existsSync(file)) {
    try {
      const data = JSON.parse(readFileSync(file, 'utf8'))
      if (data?.schema !== BAZI_SNAPSHOT_SCHEMA || !data?.birth) {
        return { state: 'error', snapshot: null, reason: '命盘档案格式不符合当前版本' }
      }
      const synced = {
        ...data,
        profile: {
          id,
          label: meta?.label || data.profile?.label || (id === 'self' ? '本人' : id),
          relation: meta?.relation || data.profile?.relation || (id === 'self' ? '本人' : '家人'),
        },
      }
      return { state: 'ready', snapshot: synced, reason: null }
    } catch (error) {
      return {
        state: 'error',
        snapshot: null,
        reason: `读取命盘档案失败：${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  // 兼容尚未迁移为 profiles/self.json 的旧 snapshot.json（仅只读回落，不写入）
  if (id === 'self' && !existsSync(baziProfilesIndexFile(dataDir))) {
    const legacy = readBaziSnapshot(dataDir)
    if (legacy.state === 'ready' && legacy.snapshot) {
      return {
        state: 'ready',
        snapshot: {
          ...legacy.snapshot,
          profile: {
            id: 'self',
            label: legacy.snapshot.profile?.label || '本人',
            relation: legacy.snapshot.profile?.relation || '本人',
          },
        },
        reason: null,
      }
    }
    if (legacy.state === 'error') {
      return legacy
    }
  }

  return { state: 'empty', snapshot: null, reason: '档案不存在或已被删除' }
}

function loadProfileSnapshot(dataDir, profileId) {
  const file = baziProfileFile(dataDir, profileId)
  if (!existsSync(file)) return null
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'))
    if (data?.schema !== BAZI_SNAPSHOT_SCHEMA || !data?.birth) return null
    return data
  } catch {
    return null
  }
}

function readProfilesIndex(dataDir, { migrate = true } = {}) {
  const idxFile = baziProfilesIndexFile(dataDir)
  if (existsSync(idxFile)) {
    try {
      const raw = JSON.parse(readFileSync(idxFile, 'utf8'))
      if (raw?.schema === BAZI_PROFILES_SCHEMA && Array.isArray(raw.profiles)) {
        return {
          schema: BAZI_PROFILES_SCHEMA,
          activeId: typeof raw.activeId === 'string' && raw.activeId ? raw.activeId : null,
          profiles: raw.profiles.filter((p) => p && PROFILE_ID_RE.test(String(p.id || ''))),
        }
      }
    } catch { /* fall through to migrate */ }
  }
  if (migrate) {
    const legacyFile = baziSnapshotFile(dataDir)
    if (existsSync(legacyFile)) {
      try {
        const snap = JSON.parse(readFileSync(legacyFile, 'utf8'))
        if (snap?.schema === BAZI_SNAPSHOT_SCHEMA && snap?.birth) {
          const id = 'self'
          const label = String(snap.profile?.label || '本人').trim() || '本人'
          const relation = String(snap.profile?.relation || '本人').trim() || '本人'
          const migrated = { ...snap, profile: { id, label, relation } }
          mkdirSync(baziProfilesDir(dataDir), { recursive: true })
          writeFileAtomic(baziProfileFile(dataDir, id), `${JSON.stringify(migrated, null, 2)}\n`)
          const idx = {
            schema: BAZI_PROFILES_SCHEMA,
            activeId: id,
            profiles: [{ id, label, relation, updatedAt: snap.generatedAt || new Date().toISOString() }],
          }
          writeFileAtomic(idxFile, `${JSON.stringify(idx, null, 2)}\n`)
          return idx
        }
      } catch { /* ignore broken legacy snapshot */ }
    }
  }
  return { schema: BAZI_PROFILES_SCHEMA, activeId: null, profiles: [] }
}

function writeProfilesIndex(dataDir, index) {
  mkdirSync(baziProfilesDir(dataDir), { recursive: true })
  writeFileAtomic(
    baziProfilesIndexFile(dataDir),
    `${JSON.stringify({ schema: BAZI_PROFILES_SCHEMA, activeId: index.activeId ?? null, profiles: index.profiles }, null, 2)}\n`,
  )
}

export function listBaziProfiles(dataDir) {
  const index = readProfilesIndex(dataDir, { migrate: true })
  const profiles = index.profiles.map((meta) => {
    const snap = loadProfileSnapshot(dataDir, meta.id)
    return {
      id: meta.id,
      label: meta.label || '命盘',
      relation: meta.relation || '本人',
      gender: snap?.birth?.gender === '女' ? '女' : '男',
      birthDate: snap?.birth?.date || '',
      birthTime: snap?.birth?.time || '',
      place: snap?.birth?.place || '',
      dayPillar: snap?.pillars?.day || '',
      pillarsReady: Boolean(snap?.pillars?.year && snap?.pillars?.month && snap?.pillars?.day && snap?.pillars?.hour),
      updatedAt: snap?.generatedAt || meta.updatedAt || '',
      active: meta.id === index.activeId,
    }
  })
  return { activeId: index.activeId, profiles }
}

export function switchActiveBaziProfile(dataDir, profileId) {
  const id = String(profileId || '').trim()
  if (!PROFILE_ID_RE.test(id)) {
    throw new Error('无效的命盘档案标识')
  }
  const index = readProfilesIndex(dataDir, { migrate: true })
  const entry = index.profiles.find((p) => p.id === id)
  if (!entry) throw new Error('未找到指定的命盘档案')
  const snap = loadProfileSnapshot(dataDir, id)
  if (!snap) throw new Error('该命盘档案数据损坏或丢失')
  const synced = {
    ...snap,
    profile: { id: entry.id, label: entry.label || '本人', relation: entry.relation || '本人' },
  }
  index.activeId = id
  writeProfilesIndex(dataDir, index)
  writeBaziSnapshot(dataDir, synced)
  return { ok: true, activeId: id, snapshot: synced, ...listBaziProfiles(dataDir) }
}

export function deleteBaziProfile(dataDir, profileId, { promoteFallback = true } = {}) {
  const id = String(profileId || '').trim()
  if (!PROFILE_ID_RE.test(id)) {
    throw new Error('无效的命盘档案标识')
  }
  const index = readProfilesIndex(dataDir, { migrate: true })
  const idx = index.profiles.findIndex((p) => p.id === id)
  if (idx === -1) throw new Error('未找到指定的命盘档案')

  const file = baziProfileFile(dataDir, id)
  if (existsSync(file)) {
    try { unlinkSync(file) } catch { /* ignore */ }
  }
  const remaining = index.profiles.filter((p) => p.id !== id)
  let nextActiveId = index.activeId
  let nextSnapshot = null

  if (index.activeId === id) {
    if (promoteFallback && remaining.length > 0) {
      nextActiveId = remaining[0].id
      const snap = loadProfileSnapshot(dataDir, nextActiveId)
      if (snap) {
        nextSnapshot = {
          ...snap,
          profile: { id: remaining[0].id, label: remaining[0].label || '本人', relation: remaining[0].relation || '本人' },
        }
        writeBaziSnapshot(dataDir, nextSnapshot)
      }
    } else if (id !== 'self' && remaining.some((p) => p.id === 'self')) {
      nextActiveId = 'self'
      const selfMeta = remaining.find((p) => p.id === 'self')
      const snap = loadProfileSnapshot(dataDir, 'self')
      if (snap) {
        nextSnapshot = {
          ...snap,
          profile: { id: 'self', label: selfMeta?.label || '本人', relation: selfMeta?.relation || '本人' },
        }
        writeBaziSnapshot(dataDir, nextSnapshot)
      }
    } else {
      nextActiveId = null
      const snapFile = baziSnapshotFile(dataDir)
      if (existsSync(snapFile)) {
        try { unlinkSync(snapFile) } catch { /* ignore */ }
      }
      const basePuPath = join(dataDir, 'pus', '_base', 'manifest.md')
      if (existsSync(basePuPath)) {
        try { unlinkSync(basePuPath) } catch { /* ignore */ }
      }
    }
  } else if (nextActiveId) {
    nextSnapshot = loadProfileSnapshot(dataDir, nextActiveId)
  }

  writeProfilesIndex(dataDir, { activeId: nextActiveId, profiles: remaining })
  return { ok: true, deletedId: id, activeId: nextActiveId, snapshot: nextSnapshot, ...listBaziProfiles(dataDir) }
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

export function buildHorosaBaziArgs({ date, time, zone, longitude, latitude, gender, timeAlg = 0, clarificationNotes }) {
  const hhmm = time.slice(0, 5)
  const fullTime = /^\d{2}:\d{2}:\d{2}$/.test(time) ? time : `${hhmm}:00`
  const note = typeof clarificationNotes === 'string' && clarificationNotes.trim()
    ? clarificationNotes.trim()
    : DEFAULT_CLARIFICATION_NOTES
  return {
    date,
    time: fullTime,
    zone: toUtcOffset(zone, date, hhmm),
    lat: toHorosaLat(latitude),
    lon: toHorosaLon(longitude),
    gender: gender === '女' ? '0' : '1',
    timeAlg: Number(timeAlg) === 1 ? 1 : 0,
    agent_confirmed_settings: true,
    clarification_notes: note,
  }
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

function splitSections(exportText) {
  const sections = {}
  let current = '_head'
  sections[current] = []
  for (const line of String(exportText || '').split(/\r?\n/)) {
    const m = /^\[([^\]]+)\]\s*$/.exec(line.trim())
    if (m) {
      current = m[1].trim()
      if (!sections[current]) sections[current] = []
      continue
    }
    sections[current].push(line)
  }
  return sections
}

function parseMarkdownTable(lines) {
  const rows = []
  for (const raw of lines || []) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    if (cells.length === 0) continue
    if (cells.every((c) => /^[-:\s]+$/.test(c))) continue
    rows.push(cells)
  }
  return rows.length > 1 ? { header: rows[0], rows: rows.slice(1) } : { header: [], rows: [] }
}

/**
 * 解析 horosa-skill v0.57.0+ 的 export_snapshot.export_text 为完整结构化命盘对象。
 */
export function parseHorosaBaziExport(exportText) {
  if (typeof exportText !== 'string' || !exportText.trim()) return null
  const sec = splitSections(exportText)

  // 1. 起盘信息
  const meta = {}
  for (const line of sec['起盘信息'] || []) {
    const t = line.trim()
    if (/^命造[：:]/.test(t)) meta.mingzao = t.replace(/^命造[：:]\s*/, '')
    else if (/^农历[：:]/.test(t)) meta.lunar = t.replace(/^农历[：:]\s*/, '')
    else if (/^生肖[：:]/.test(t)) meta.zodiac = t.replace(/^生肖[：:]\s*/, '')
    else if (/^时间基准[：:]/.test(t)) meta.timeBasis = t.replace(/^时间基准[：:]\s*/, '')
    else if (/^交节比较[：:]/.test(t)) meta.jieqiRule = t.replace(/^交节比较[：:]\s*/, '')
    else if (t.includes('调候：') || t.includes('调候:')) {
      const [termPart, thPart] = t.split(/[；;]\s*/)
      if (termPart) meta.solarTerm = termPart.trim()
      if (thPart) meta.tiaohou = thPart.replace(/^调候[：:]\s*/, '').trim()
    }
  }

  const allLines = String(exportText || '').split(/\r?\n/)

  // 2. 四柱与三元（无 [四柱与三元] 标题时回落全文扫表）
  const pillarLines = sec['四柱与三元']?.length ? sec['四柱与三元'] : allLines
  const pillarTable = parseMarkdownTable(pillarLines)
  const slotMap = { 年柱: 'year', 月柱: 'month', 日柱: 'day', 时柱: 'hour' }
  const pillars = {}
  const pillarMeta = {}
  for (const cells of pillarTable.rows) {
    const slot = slotMap[cells[0]]
    if (!slot || !GANZI_RE.test(cells[1] || '')) continue
    pillars[slot] = cells[1]
    pillarMeta[slot] = {
      hiddenStems: cells[2] || '',
      tenGod: cells[3] || '',
      nayin: cells[4] || '',
      nayinPhase: cells[5] || '',
      xingyun: cells[6] || '',
      zizuo: cells[7] || '',
      kongwang: cells[8] || '',
    }
  }
  if (!pillars.year || !pillars.month || !pillars.day || !pillars.hour) return null

  const sanyuan = {}
  for (const line of sec['四柱与三元'] || []) {
    const t = line.trim()
    if (/^胎元[：:]/.test(t)) sanyuan.taiyuan = t.replace(/^胎元[：:]\s*/, '')
    else if (/^命宫[：:]/.test(t)) sanyuan.minggong = t.replace(/^命宫[：:]\s*/, '')
    else if (/^身宫[：:]/.test(t)) sanyuan.shengong = t.replace(/^身宫[：:]\s*/, '')
    else if (/^十二串宫[：:]/.test(t)) sanyuan.shierChuangong = t.replace(/^十二串宫[：:]\s*/, '')
  }

  // 3. 神煞
  const shensha = { tianyiRule: '', byPillar: {} }
  const ssSlotMap = { 年柱: 'year', 月柱: 'month', 日柱: 'day', 时柱: 'hour', 胎元: 'taiyuan', 命宫: 'minggong', 身宫: 'shengong' }
  for (const line of sec['神煞（四柱与三元）'] || []) {
    const t = line.trim()
    if (/^天医口径[：:]/.test(t)) {
      shensha.tianyiRule = t.replace(/^天医口径[：:]\s*/, '')
      continue
    }
    const m = /^(年柱|月柱|日柱|时柱|胎元|命宫|身宫)[：:]\s*(.+)$/.exec(t)
    if (!m) continue
    const key = ssSlotMap[m[1]]
    const all = []
    for (const part of m[2].split(/[；;]/)) {
      const eq = part.indexOf('=')
      if (eq === -1) continue
      const scope = part.slice(0, eq).trim()
      const val = part.slice(eq + 1).trim()
      if (!val || val === '无') continue
      for (const name of val.split(/[、,]/)) {
        const clean = name.trim()
        if (clean && clean !== '无') all.push({ name: clean, scope })
      }
    }
    shensha.byPillar[key] = all
  }

  // 4. 五行力量
  const elLines = sec['五行力量']?.length ? sec['五行力量'] : allLines
  const elTable = parseMarkdownTable(elLines)
  const elements = {
    items: elTable.rows
      .map((c) => ({ element: c[0], pct: Number(String(c[1] || '').replace('%', '')) || 0, label: c[1] || '0%' }))
      .filter((x) => ['木', '火', '土', '金', '水'].includes(x.element)),
    strongest: '',
    weakest: '',
    strengthLine: '',
    threeDimLine: '',
    threeDimDetails: [],
  }
  for (const line of elLines) {
    const t = line.trim()
    if (/^最旺[：:]/.test(t)) {
      const sm = /最旺[：:]\s*([^\s　]+)/.exec(t)
      const wm = /最弱[：:]\s*([^\s　]+)/.exec(t)
      if (sm) elements.strongest = sm[1]
      if (wm) elements.weakest = wm[1]
    } else if (/^日主/.test(t)) {
      elements.strengthLine = t
    } else if (/^三维分列[：:]/.test(t)) {
      elements.threeDimLine = t.replace(/^三维分列[：:]\s*/, '')
    } else if (/^·\s*/.test(t)) {
      elements.threeDimDetails.push(t.replace(/^·\s*/, ''))
    }
  }

  // 5. 格局·用神
  const gjLines = sec['格局·用神']?.length ? sec['格局·用神'] : allLines
  const gjTable = parseMarkdownTable(gjLines)
  const geju = {
    pattern: '',
    outcome: '',
    schools: gjTable.rows.map((c) => ({
      name: c[0] || '',
      favor: c[1] || '—',
      avoid: c[2] || '—',
      note: c[3] || '',
    })),
    variants: [],
    misc: [],
  }
  let gjMode = ''
  for (const line of gjLines) {
    const t = line.trim()
    if (/^格局[：:]/.test(t)) geju.pattern = t.replace(/^格局[：:]\s*/, '')
    else if (/^成败[：:]/.test(t)) geju.outcome = t.replace(/^成败[：:]\s*/, '')
    else if (/^疑似变格/.test(t)) gjMode = 'variant'
    else if (/^杂格/.test(t)) gjMode = 'misc'
    else if (/^·\s*/.test(t)) {
      const item = t.replace(/^·\s*/, '')
      if (gjMode === 'variant') geju.variants.push(item)
      else if (gjMode === 'misc') geju.misc.push(item)
    }
  }

  // 6. 盲派结构 / 月令司令 / 干支合冲 / 卦释
  const mpLines = sec['盲派结构'] || []
  const mangpai = { binzhu: '', routes: [], feishen: '' }
  for (const line of mpLines) {
    const t = line.trim()
    if (/^宾主[：:]/.test(t)) mangpai.binzhu = t.replace(/^宾主[：:]\s*/, '')
    else if (/^废神[：:]/.test(t)) mangpai.feishen = t.replace(/^废神[：:]\s*/, '')
    else if (/^·\s*/.test(t)) mangpai.routes.push(t.replace(/^·\s*/, ''))
  }

  const slLines = sec['月令司令（分野）'] || []
  const siling = {
    version: (slLines.find((l) => /^版本[：:]/.test(l.trim())) || '').trim().replace(/^版本[：:]\s*/, ''),
    summary: (slLines.find((l) => /当令/.test(l)) || '').trim(),
    rotation: (slLines.find((l) => /^轮值[：:]/.test(l.trim())) || '').trim().replace(/^轮值[：:]\s*/, ''),
  }

  const relations = (sec['干支合冲'] || [])
    .map((l) => l.trim())
    .filter(Boolean)
    .map((t) => {
      const idx = t.indexOf('：') !== -1 ? t.indexOf('：') : t.indexOf(':')
      return idx > 0 ? { kind: t.slice(0, idx).trim(), detail: t.slice(idx + 1).trim() } : null
    })
    .filter(Boolean)

  const guashi = (sec['卦释'] || [])
    .map((l) => l.trim())
    .filter(Boolean)
    .map((t) => {
      const idx = t.indexOf(':') !== -1 ? t.indexOf(':') : t.indexOf('：')
      if (idx <= 0) return null
      const label = t.slice(0, idx).trim()
      const rest = t.slice(idx + 1).trim()
      const ben = /本卦\s*([^·]+)/.exec(rest)?.[1]?.trim() || ''
      const hu = /互卦\s*([^·]+)/.exec(rest)?.[1]?.trim() || ''
      const pangtong = /旁通\s*([^·]+)/.exec(rest)?.[1]?.trim() || ''
      return { label, ben, hu, pangtong }
    })
    .filter(Boolean)

  // 7. 大运 + 逐年小运/流年
  const dyLines = sec['大运'] || []
  const startInfo = (dyLines.find((l) => /^起运[：:]/.test(l.trim())) || '').trim().replace(/^起运[：:]\s*/, '')
  const xiaoyunIdx = dyLines.findIndex((l) => /^小运/.test(l.trim()))
  const dyStepTable = parseMarkdownTable(xiaoyunIdx >= 0 ? dyLines.slice(0, xiaoyunIdx) : dyLines)
  const xiaoyunTable = parseMarkdownTable(xiaoyunIdx >= 0 ? dyLines.slice(xiaoyunIdx) : [])
  const xiaoyunByYear = new Map()
  for (const c of xiaoyunTable.rows) {
    const yr = Number(c[0])
    if (Number.isFinite(yr)) {
      xiaoyunByYear.set(yr, { year: yr, age: Number(c[1]) || 0, xiaoyun: c[2] || '', gz: c[3] || '' })
    }
  }

  // 解析 [流年行运概略] 里的十年流年列表
  const overviewRows = parseMarkdownTable(sec['流年行运概略']).rows
  const overviewByGzYear = new Map()
  for (const c of overviewRows) {
    const startYear = Number(c[1])
    const startAge = parseInt(c[2] || '', 10) || 0
    const gz = (c[3] || '').trim()
    const pairs = String(c[4] || '')
      .split(/\s+/)
      .map((token) => {
        const m = /^(\d{4})-([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])$/.exec(token)
        if (!m) return null
        const yr = Number(m[1])
        const xy = xiaoyunByYear.get(yr)
        return { year: yr, age: xy?.age ?? (startAge + (yr - startYear)), gz: m[2], xiaoyun: xy?.xiaoyun || '' }
      })
      .filter(Boolean)
    overviewByGzYear.set(`${startYear}-${gz}`, { startAge, years: pairs })
  }

  const steps = []
  for (const c of dyStepTable.rows) {
    const order = c[0] || ''
    const startYear = Number(c[1])
    const gz = (c[2] || '').trim()
    if (!Number.isFinite(startYear) || !GANZI_RE.test(gz)) continue
    const ov = overviewByGzYear.get(`${startYear}-${gz}`)
    steps.push({
      order,
      startYear,
      endYear: ov?.years?.length ? ov.years[ov.years.length - 1].year : startYear + 9,
      startAge: ov?.startAge ?? (xiaoyunByYear.get(startYear)?.age || 0),
      gz,
      years: ov?.years || [],
    })
  }

  return {
    meta,
    pillars,
    pillarMeta,
    sanyuan,
    shensha,
    elements,
    geju,
    mangpai,
    siling,
    relations,
    guashi,
    dayun: { startInfo, steps },
    trueSolar: extractTrueSolarFromText(exportText),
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

  // v0.57.0+ 默认返回 export_snapshot.export_text（完整 11 段）
  const detail = parseHorosaBaziExport(exportText)
  if (detail) {
    const shortPattern = detail.geju.pattern.split(/[（(]/)[0].trim()
    return {
      ok: true,
      phase: 'ok',
      version: envelope.version || null,
      pillars: detail.pillars,
      pillarMeta: detail.pillarMeta,
      pattern: shortPattern || undefined,
      dayMasterDesc: detail.elements.strengthLine || undefined,
      trueSolar: detail.trueSolar,
      detail,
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
  const profileLabel = snapshot.profile?.label && snapshot.profile.label !== '本人'
    ? `底座（${snapshot.profile.label}）`
    : '底座（概览）'
  writeFileAtomic(
    basePuPath,
    `---\nspec: pu/1\nname: "底座"\nlevel: base\ntags: []\nsource: manual\nupdated_at: ${JSON.stringify(snapshot.generatedAt)}\n---\n# ${profileLabel}\n${pillarsText}\n${solarLine}\n出生：${snapshot.birth.date} ${snapshot.birth.time}（${snapshot.birth.place || '自定义坐标'} · ${snapshot.birth.zone}）\n`,
  )
  return file
}

function persistProfileAndMaybeActivate(dataDir, snapshot, input) {
  const index = readProfilesIndex(dataDir, { migrate: true })
  const isNew = input?.isNew === true
  const rawId = typeof input?.profileId === 'string' ? input.profileId.trim() : ''
  let targetId
  let existingMeta = null

  if (isNew) {
    targetId = `p-${randomUUID().slice(0, 8)}`
  } else if (rawId && PROFILE_ID_RE.test(rawId)) {
    targetId = rawId
    existingMeta = index.profiles.find((p) => p.id === targetId) || null
  } else if (index.activeId) {
    targetId = index.activeId
    existingMeta = index.profiles.find((p) => p.id === targetId) || null
  } else {
    targetId = 'self'
  }

  const labelInput = typeof input?.label === 'string' ? input.label.trim().slice(0, 24) : ''
  const relationInput = typeof input?.relation === 'string' ? input.relation.trim().slice(0, 16) : ''
  const fallbackLabel = index.profiles.length === 0 && !isNew ? '本人' : `命盘 ${index.profiles.length + 1}`
  const label = labelInput || existingMeta?.label || fallbackLabel
  const relation = relationInput || existingMeta?.relation || (targetId === 'self' ? '本人' : '家人')

  const stamped = {
    ...snapshot,
    profile: { id: targetId, label, relation },
  }
  mkdirSync(baziProfilesDir(dataDir), { recursive: true })
  writeFileAtomic(baziProfileFile(dataDir, targetId), `${JSON.stringify(stamped, null, 2)}\n`)

  const nextMeta = { id: targetId, label, relation, updatedAt: stamped.generatedAt }
  const nextProfiles = existingMeta
    ? index.profiles.map((p) => (p.id === targetId ? nextMeta : p))
    : [...index.profiles, nextMeta]
  const shouldActivate = input?.setActive !== false
  const nextActiveId = shouldActivate ? targetId : index.activeId
  writeProfilesIndex(dataDir, { activeId: nextActiveId, profiles: nextProfiles })

  if (shouldActivate) {
    writeBaziSnapshot(dataDir, stamped)
  }
  return stamped
}

/**
 * 保存出生信息并出盘：
 *   - 底座未启动且 autoStart=true 时，先自动托管启动本机已安装的同版 horosa-skill；
 *   - 底座就绪时严格按 horosa_cn_bazi_birth 真实契约出盘并解析 fourColumns.{year,month,day,time}.ganzi；
 *   - 命中澄清闸时绝不落盘；底座确实不可用时诚实只存出生信息（pillars: null）。
 */
export async function castOrSaveBazi(dataDir, input, { horosaPort, autoStart = false, beforePersist } = {}) {
  const date = String(input?.date || '').trim()
  const time = String(input?.time || '').trim()
  const gender = input?.gender === '女' ? '女' : '男'
  const place = String(input?.place || '').trim()
  const longitude = Number(input?.longitude)
  const latitude = Number(input?.latitude)
  const zone = String(input?.zone || 'Asia/Shanghai').trim()
  const timeAlg = Number(input?.timeAlg) === 1 ? 1 : 0

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) {
    throw new Error('请填写正确的出生日期（YYYY-MM-DD）与时间（HH:mm）')
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180 || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('请填写有效的经纬度坐标（经度 -180~180，纬度 -90~90）')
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
    const args = buildHorosaBaziArgs({
      date,
      time,
      zone,
      longitude,
      latitude,
      gender,
      timeAlg,
      clarificationNotes: input?.clarificationNotes,
    })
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
          detail: parsed.detail,
          basis: {
            clock: time.slice(0, 5),
            trueSolar: parsed.trueSolar || undefined,
            timeAlgLabel: TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0],
          },
          horosa: { ready: true, version: parsed.version },
        }
        if (typeof beforePersist === 'function') beforePersist()
        const savedSnapshot = persistProfileAndMaybeActivate(dataDir, snapshot, input)
        return { ok: true, horosaUsed: true, snapshot: savedSnapshot, ...listBaziProfiles(dataDir) }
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
  if (typeof beforePersist === 'function') beforePersist()
  const savedSnapshot = persistProfileAndMaybeActivate(dataDir, snapshot, input)
  return {
    ok: true,
    horosaUsed: false,
    message: `出生信息已保存，暂未完成出盘：${failureNote}`,
    snapshot: savedSnapshot,
    ...listBaziProfiles(dataDir),
  }
}

export async function recastSavedBazi(dataDir, { profileId, horosaPort, autoStart = true } = {}) {
  const targetId = typeof profileId === 'string' && profileId.trim() ? profileId.trim() : null
  let snap = null
  if (targetId) {
    snap = loadProfileSnapshot(dataDir, targetId)
  } else {
    const existing = readBaziSnapshot(dataDir)
    snap = existing.state === 'ready' ? existing.snapshot : null
  }
  if (!snap?.birth) {
    throw new Error('尚未保存出生信息，请先录入出生时刻与地点。')
  }
  return castOrSaveBazi(
    dataDir,
    {
      ...snap.birth,
      profileId: targetId || snap.profile?.id,
      label: snap.profile?.label,
      relation: snap.profile?.relation,
      setActive: true,
    },
    { horosaPort, autoStart },
  )
}
