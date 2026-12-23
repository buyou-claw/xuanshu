/**
 * T11 · 主动触达（日课 / 晚省 / 持久化调度 / 启动错过补课标「补」）。
 */
import { randomUUID } from 'node:crypto'
import { callHorosaMcpTool, checkHorosaEndpoint, HOROSA_HUANGLI_TOOL } from './horosa.mjs'
import { callProviderChat, getDefaultProviderWithSecret } from './providers.mjs'
import { listShiji } from './shiji-digao.mjs'

const STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

function dayGanZhi(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const epochDays = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)
  // 2026-12-23 对应壬午日（基准校验）
  const refDays = Math.floor(Date.UTC(2026, 11, 23) / 86_400_000)
  const delta = epochDays - refDays
  const stemIdx = ((8 + delta) % 10 + 10) % 10 // 壬=8
  const branchIdx = ((6 + delta) % 12 + 12) % 12 // 午=6
  return `${STEMS[stemIdx]}${BRANCHES[branchIdx]}日`
}

function nowInZone(timezone = 'Asia/Shanghai') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date())
    const get = (t) => parts.find((p) => p.type === t)?.value || ''
    return { date: `${get('year')}-${get('month')}-${get('day')}`, hhmm: `${get('hour')}:${get('minute')}` }
  } catch {
    const d = new Date()
    return { date: d.toISOString().slice(0, 10), hhmm: d.toTimeString().slice(0, 5) }
  }
}

export function ensureDefaultSchedules(db) {
  const defaults = [
    { id: 'sch-rikke', kind: 'rikke', time: '07:30', tz: 'Asia/Shanghai', ai: 1, notify: 1 },
    { id: 'sch-wansheng', kind: 'wansheng', time: '21:30', tz: 'Asia/Shanghai', ai: 0, notify: 1 },
    { id: 'sch-digao', kind: 'digao', time: '03:30', tz: 'Asia/Shanghai', ai: 1, notify: 0 },
  ]
  const now = new Date().toISOString()
  for (const d of defaults) {
    db.prepare(`
      INSERT OR IGNORE INTO schedules (id, kind, time_hhmm, timezone, ai_enabled, notify_enabled, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(d.id, d.kind, d.time, d.tz, d.ai, d.notify, now)
  }
}

export function listSchedules(db) {
  ensureDefaultSchedules(db)
  const meta = {
    rikke: { name: '早间日课', desc: '确定性黄历与流日骨架（永远有）+ 可关闭的 AI「今天注意什么」提示。', aiToggleLabel: '启用 AI「今天注意什么」段落' },
    wansheng: { name: '晚间晚省', desc: '汇总当日问事场数与活跃项目事实，只摆事实不替你下结论。', aiToggleLabel: '晚省固定为确定性事实汇总' },
    digao: { name: '底稿自动刷新', desc: '从基础级谱、扫描目录、配方与事记提炼最新底稿摘要。', aiToggleLabel: '使用 AI 提炼摘要' },
  }
  return db.prepare('SELECT * FROM schedules ORDER BY id ASC').all().map((r) => ({
    id: r.id,
    kind: r.kind,
    name: meta[r.kind]?.name || r.kind,
    desc: meta[r.kind]?.desc || '',
    time: r.time_hhmm,
    timezone: r.timezone,
    aiEnabled: r.ai_enabled === 1,
    aiToggleLabel: meta[r.kind]?.aiToggleLabel,
    notifyEnabled: r.notify_enabled === 1,
    enabled: r.enabled === 1,
    lastRunLabel: r.last_run_at ? `${r.last_run_at.slice(0, 16).replace('T', ' ')}（${r.last_status || '完成'}）` : '尚未运行',
    lastStatus: r.last_status === 'catchup' ? 'catchup' : r.last_status === 'error' ? 'error' : 'ok',
  }))
}

export function updateSchedule(db, id, patch) {
  ensureDefaultSchedules(db)
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id)
  if (!row) throw new Error('未找到定时任务')
  db.prepare(`
    UPDATE schedules
    SET time_hhmm = ?, timezone = ?, ai_enabled = ?, notify_enabled = ?, enabled = ?, updated_at = ?
    WHERE id = ?
  `).run(
    patch.time || row.time_hhmm,
    patch.timezone || row.timezone,
    patch.aiEnabled !== undefined ? (patch.aiEnabled ? 1 : 0) : row.ai_enabled,
    patch.notifyEnabled !== undefined ? (patch.notifyEnabled ? 1 : 0) : row.notify_enabled,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : row.enabled,
    new Date().toISOString(),
    id,
  )
  return listSchedules(db).find((s) => s.id === id)
}

export function listTouchEntries(db) {
  return db
    .prepare('SELECT * FROM touch_ledger ORDER BY target_date DESC, created_at DESC LIMIT 30')
    .all()
    .map((r) => ({
      id: r.id,
      kind: r.kind,
      date: r.target_date,
      timeLabel: r.kind === 'rikke' ? '07:30' : '21:30',
      title: r.title,
      isCatchup: r.is_catchup === 1,
      unread: r.unread === 1,
      deliveryStatus: r.delivery_status,
      deliveryDetail: r.delivery_error || (r.is_catchup === 1 ? '应用启动时自动补发（「补」）' : '已按时记录至触达账'),
      skeleton: JSON.parse(r.skeleton_json || '{}'),
      aiNote: r.ai_note || undefined,
      aiStatus: r.ai_status || 'off',
    }))
}

export function markTouchRead(db, id) {
  db.prepare('UPDATE touch_ledger SET unread = 0 WHERE id = ?').run(id)
  return { ok: true }
}

export async function generateTouchEntry({ db, dataDir, kind, targetDate, isCatchup = false, aiEnabled = true }) {
  const now = new Date().toISOString()
  let title
  let skeleton
  let aiNote = null
  let aiStatus = 'off'

  if (kind === 'rikke') {
    const gz = dayGanZhi(targetDate)
    title = `早间日课 · ${gz}`
    skeleton = {
      lunar: `${targetDate} · ${gz}`,
      liuri: `${gz}流日：先收拢确定事项、再推进新开口，重要决定宜落书面。`,
      yi: ['梳理账目', '书面沟通', '复核旧案'],
      ji: ['仓促承诺', '情绪化拍板'],
    }
    const probe = await checkHorosaEndpoint({ dataDir })
    if (probe.verdict === 'horosa-ready') {
      const hl = await callHorosaMcpTool({ name: HOROSA_HUANGLI_TOOL, args: { date: targetDate }, dataDir })
      if (hl.ok && hl.envelope?.ok && hl.envelope?.data) {
        const d = hl.envelope.data
        skeleton = {
          lunar: d.lunar || skeleton.lunar,
          liuri: d.summary || skeleton.liuri,
          yi: Array.isArray(d.yi) ? d.yi : skeleton.yi,
          ji: Array.isArray(d.ji) ? d.ji : skeleton.ji,
        }
      }
    }
    if (aiEnabled) {
      const provider = getDefaultProviderWithSecret(db, dataDir)
      if (provider) {
        try {
          const res = await callProviderChat({
            provider,
            systemPrompt: '基于今日流日骨架写一段 60 字以内的「今天注意什么」克制提示，不夸大、不吓人。',
            messages: [{ role: 'user', content: JSON.stringify(skeleton) }],
            stream: false,
            timeoutMs: 12_000,
            maxTokens: 160,
            sessionId: `touch-${kind}-${targetDate}`,
          })
          aiNote = res.text.trim()
          aiStatus = aiNote ? 'ok' : 'failed'
        } catch {
          aiStatus = 'failed'
        }
      } else {
        aiStatus = 'off'
      }
    }
  } else {
    title = `晚省 · ${targetDate} 事实回看`
    const consultCount = db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE substr(updated_at, 1, 10) = ?').get(targetDate).c
    const activeProjects = listShiji(db).filter((e) => !e.deleted && !e.frozen).length
    const pendingSediments = db.prepare("SELECT COUNT(*) AS c FROM sediment_drafts WHERE status = 'pending'").get().c
    skeleton = {
      facts: [
        { label: '当日问事', value: `${consultCount} 场` },
        { label: '活跃项目', value: `${activeProjects} 个` },
        { label: '待审沉淀', value: `${pendingSediments} 条` },
      ],
    }
  }

  const id = `touch-${kind}-${targetDate}`
  db.prepare('DELETE FROM touch_ledger WHERE id = ?').run(id)
  db.prepare(`
    INSERT INTO touch_ledger
      (id, kind, target_date, title, skeleton_json, ai_note, ai_status, is_catchup, delivery_status, unread, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'recorded', 1, ?)
  `).run(id, kind, targetDate, title, JSON.stringify(skeleton), aiNote, aiStatus, isCatchup ? 1 : 0, now)

  db.prepare('UPDATE schedules SET last_run_at = ?, last_status = ?, updated_at = ? WHERE kind = ?').run(
    now,
    isCatchup ? 'catchup' : 'ok',
    now,
    kind,
  )

  return listTouchEntries(db).find((e) => e.id === id)
}

/**
 * 启动错过补课：如果今天已过计划时刻但尚未生成今日条目，立即补发并标「补」。
 */
export async function runStartupCatchup({ db, dataDir }) {
  ensureDefaultSchedules(db)
  const schedules = db.prepare('SELECT * FROM schedules WHERE enabled = 1 AND kind IN (?, ?)').all('rikke', 'wansheng')
  const created = []
  for (const sch of schedules) {
    const { date, hhmm } = nowInZone(sch.timezone)
    const exists = db.prepare('SELECT 1 FROM touch_ledger WHERE kind = ? AND target_date = ?').get(sch.kind, date)
    if (exists) continue
    if (hhmm >= sch.time_hhmm) {
      const entry = await generateTouchEntry({
        db,
        dataDir,
        kind: sch.kind,
        targetDate: date,
        isCatchup: true,
        aiEnabled: sch.ai_enabled === 1,
      })
      created.push(entry)
    }
  }
  return created
}
