/**
 * T03 · 八字快照与离线城市/时区辅助（复用 v1 快照 schema 与不变量）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from './atomic.mjs'
import { callHorosaMcpTool, checkHorosaEndpoint, HOROSA_BAZI_TOOL } from './horosa.mjs'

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

export function baziSnapshotFile(dataDir) {
  return join(dataDir, 'bazi', 'snapshot.json')
}

export function searchCities(query = '', limit = 20) {
  const q = String(query || '').trim().toLowerCase()
  const list = q ? BUILTIN_CITIES.filter((c) => c.label.toLowerCase().includes(q)) : BUILTIN_CITIES
  return list.slice(0, Math.min(50, Math.max(1, limit)))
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
  // 同步生成只读底座谱摘要文件，供问事与底稿读取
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

function extractTrueSolarFromText(text) {
  const match = /真太阳时[：:]\s*(\d{4}-\d{2}-\d{2}\s+)?(\d{2}:\d{2}(?::\d{2})?)/.exec(String(text || ''))
  return match ? match[2] : null
}

/**
 * 保存出生信息：底座就绪时直接调用 horosa_cn_bazi_birth 出盘（若命中澄清闸不落盘）；
 * 底座未启动时保存待出盘的出生记录并如实标明「待底座计算真太阳时」，绝不伪造真太阳时。
 */
export async function castOrSaveBazi(dataDir, input, { horosaPort } = {}) {
  const date = String(input?.date || '').trim()
  const time = String(input?.time || '').trim()
  const gender = input?.gender === '女' ? '女' : '男'
  const place = String(input?.place || '').trim()
  const longitude = Number(input?.longitude)
  const latitude = Number(input?.latitude)
  const zone = String(input?.zone || 'Asia/Shanghai').trim()
  const timeAlg = Number.isInteger(Number(input?.timeAlg)) ? Number(input.timeAlg) : 0

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}/.test(time)) {
    throw new Error('请填写正确的出生日期（YYYY-MM-DD）与时间（HH:mm）')
  }

  const probe = await checkHorosaEndpoint({ port: horosaPort })
  if (probe.verdict === 'horosa-ready') {
    const called = await callHorosaMcpTool({
      name: HOROSA_BAZI_TOOL,
      port: horosaPort,
      args: {
        date,
        time: time.slice(0, 5),
        zone,
        lon: Number.isFinite(longitude) ? longitude : undefined,
        lat: Number.isFinite(latitude) ? latitude : undefined,
        gender: gender === '女' ? 0 : 1,
        ...(timeAlg !== 0 ? { timeAlg } : {}),
      },
    })
    if (called.ok && called.envelope) {
      const env = called.envelope
      if (env.ok === false && env.error?.code === 'agent_guidance.required') {
        return {
          ok: false,
          clarification: true,
          message: env.error?.message || '玄学底座需要你进一步确认出生口径（本次未落盘）。',
          envelope: env,
        }
      }
      if (env.ok === true && env.data?.bazi) {
        const rawBazi = env.data.bazi
        const trueSolar = extractTrueSolarFromText(env.data.snapshot_text)
        const pillars = {
          year: String(rawBazi.year || rawBazi.yearPillar || ''),
          month: String(rawBazi.month || rawBazi.monthPillar || ''),
          day: String(rawBazi.day || rawBazi.dayPillar || ''),
          hour: String(rawBazi.hour || rawBazi.hourPillar || ''),
        }
        const snapshot = {
          schema: BAZI_SNAPSHOT_SCHEMA,
          generatedAt: new Date().toISOString(),
          birth: { date, time: time.slice(0, 5), gender, place, longitude, latitude, zone, timeAlg },
          pillars,
          basis: {
            clock: time.slice(0, 5),
            trueSolar: trueSolar || undefined,
            timeAlgLabel: TIME_ALG_LABELS[timeAlg] || TIME_ALG_LABELS[0],
          },
          horosa: { ready: true, version: env.version || null },
        }
        writeBaziSnapshot(dataDir, snapshot)
        return { ok: true, horosaUsed: true, snapshot }
      }
    }
  }

  // 底座尚未启动：仅保存出生档案本身，不编造四柱与真太阳时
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
    horosa: { ready: false, note: probe.detail },
  }
  writeBaziSnapshot(dataDir, snapshot)
  return {
    ok: true,
    horosaUsed: false,
    message: '出生信息已保存；玄学底座尚未启动，暂未计算四柱与真太阳时（底座就绪后可一键重算）。',
    snapshot,
  }
}
