/**
 * T11 · 主动触达（日课两段式含真实 horosa_cn_huangli v0.57.0 解析 / 晚省纯事实 / 持久化定时调度 / 错过补课标「补」）。
 */
import { randomUUID } from 'node:crypto'
import { callHorosaMcpTool, checkHorosaEndpoint, HOROSA_HUANGLI_TOOL } from './horosa.mjs'
import { resolveNotifyChannel, sendDesktopNotification } from './notify.mjs'
import { callProviderChat, getDefaultProviderWithSecret } from './providers.mjs'
import { listShiji, refreshDigao } from './shiji-digao.mjs'
import { listSuijiEntries } from './suiji.mjs'

const STEMS = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸']
const BRANCHES = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

function dayGanZhi(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const epochDays = Math.floor(Date.UTC(y, m - 1, d) / 86_400_000)
  // 2026-12-23 对应壬午日（基准校验）
  const refDays = Math.floor(Date.UTC(2026, 11, 23) / 86_400_000)
  const delta = epochDays - refDays
  const stemIdx = ((8 + delta) % 10 + 10) % 10
  const branchIdx = ((6 + delta) % 12 + 12) % 12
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
      hourCycle: 'h23',
    }).formatToParts(new Date())
    const get = (t) => parts.find((p) => p.type === t)?.value || ''
    const hh = get('hour') === '24' ? '00' : get('hour')
    return { date: `${get('year')}-${get('month')}-${get('day')}`, hhmm: `${hh}:${get('minute')}` }
  } catch {
    const d = new Date()
    const iso = d.toISOString()
    return { date: iso.slice(0, 10), hhmm: iso.slice(11, 16) }
  }
}

export function getTodayDateInZone(timezone = 'Asia/Shanghai') {
  return nowInZone(timezone).date
}

export function parseHuangliExportText(exportText, fallbackDate) {
  if (typeof exportText !== 'string' || !exportText.trim()) return null
  const lines = exportText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const findVal = (prefix) => {
    const line = lines.find((l) => l.startsWith(`${prefix}：`) || l.startsWith(`${prefix}:`))
    return line ? line.slice(prefix.length + 1).trim() : ''
  }
  const lunar = findVal('农历')
  const ganzhi = findVal('干支')
  const yiRaw = findVal('宜')
  const jiRaw = findVal('忌')
  const cleanEnTag = (s) =>
    String(s || '')
      .replace(/\s*[（(]good[）)]/gi, '（吉）')
      .replace(/\s*[（(]bad[）)]/gi, '（凶）')
      .replace(/\s*[（(]neutral[）)]/gi, '（平）')
      .replace(/（\(([^)]+)\)([^）]*)）/g, '（$1$2）')
      .replace(/\(\(([^)]+)\)([^)]*)\)/g, '($1$2)')
      .trim()
  const jianchu = cleanEnTag(findVal('建除十二神'))
  const zhishen = cleanEnTag(findVal('黄黑道值神'))
  const chongsha = cleanEnTag(findVal('冲煞'))
  if (!lunar && !yiRaw && !jiRaw) return null
  const splitList = (s) => s.split(/[、,，\s]+/).map((x) => x.trim()).filter((x) => x && x !== '无')
  const summaryParts = [
    ganzhi ? `${ganzhi}` : `${fallbackDate}`,
    jianchu ? `建除：${jianchu}` : '',
    zhishen ? `值神：${zhishen}` : '',
    chongsha ? `${chongsha}` : '',
  ].filter(Boolean)
  return {
    lunar: lunar ? `${fallbackDate} · ${lunar}` : fallbackDate,
    ganzhi,
    liuri: summaryParts.join(' · '),
    yi: splitList(yiRaw).slice(0, 8),
    ji: splitList(jiRaw).slice(0, 8),
  }
}

export const DEFAULT_SCHEDULES = Object.freeze([
  Object.freeze({ id: 'sch-rikke', kind: 'rikke', time: '07:30', tz: 'Asia/Shanghai', ai: 1, notify: 1 }),
  Object.freeze({ id: 'sch-wansheng', kind: 'wansheng', time: '21:30', tz: 'Asia/Shanghai', ai: 0, notify: 1 }),
  Object.freeze({ id: 'sch-digao', kind: 'digao', time: '03:30', tz: 'Asia/Shanghai', ai: 1, notify: 0 }),
])

const SCHEDULE_META = Object.freeze({
  rikke: Object.freeze({ name: '早间日课', desc: '确定性黄历与流日骨架（永远有）+ 可关闭的 AI「今天注意什么」提示。', aiToggleLabel: '启用 AI「今天注意什么」段落' }),
  wansheng: Object.freeze({ name: '晚间晚省', desc: '汇总当日问事场数、随记与活跃项目事实，只摆事实不替你下结论。', aiToggleLabel: '晚省固定为确定性事实汇总' }),
  digao: Object.freeze({ name: '底稿自动刷新', desc: '从基础级谱、扫描目录、配方与事记提炼最新底稿摘要。', aiToggleLabel: '使用 AI 提炼摘要' }),
})

export function ensureDefaultSchedules(db) {
  const now = new Date().toISOString()
  for (const d of DEFAULT_SCHEDULES) {
    db.prepare(`
      INSERT OR IGNORE INTO schedules (id, kind, time_hhmm, timezone, ai_enabled, notify_enabled, enabled, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?)
    `).run(d.id, d.kind, d.time, d.tz, d.ai, d.notify, now)
  }
}

function formatLocalInZone(iso, timezone = 'Asia/Shanghai') {
  if (!iso) return ''
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso))
    const get = (t) => parts.find((p) => p.type === t)?.value || ''
    const hh = get('hour') === '24' ? '00' : get('hour')
    return `${get('year')}-${get('month')}-${get('day')} ${hh}:${get('minute')}`
  } catch {
    return String(iso).slice(0, 16).replace('T', ' ')
  }
}

export function mapScheduleRow(r) {
  return {
    id: r.id,
    kind: r.kind,
    name: SCHEDULE_META[r.kind]?.name || r.kind,
    desc: SCHEDULE_META[r.kind]?.desc || '',
    time: r.time_hhmm,
    timezone: r.timezone,
    aiEnabled: r.ai_enabled === 1,
    aiToggleLabel: SCHEDULE_META[r.kind]?.aiToggleLabel,
    notifyEnabled: r.notify_enabled === 1,
    enabled: r.enabled === 1,
    lastRunLabel: r.last_run_at ? `${formatLocalInZone(r.last_run_at, r.timezone)}（${r.last_status === 'catchup' ? '补课' : r.last_status === 'error' ? '异常' : '完成'}）` : '尚未运行',
    lastStatus: !r.last_run_at ? 'idle' : (r.last_status === 'catchup' ? 'catchup' : r.last_status === 'error' ? 'error' : 'ok'),
  }
}

export function listSchedules(db) {
  ensureDefaultSchedules(db)
  return db.prepare('SELECT * FROM schedules ORDER BY id ASC').all().map(mapScheduleRow)
}

export function updateSchedule(db, id, patch) {
  ensureDefaultSchedules(db)
  const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id)
  if (!row) throw new Error('未找到定时任务')
  let nextTime = row.time_hhmm
  if (patch.time !== undefined) {
    const t = String(patch.time).trim()
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
      throw new Error('每日时刻格式无效，请填写 HH:mm（如 07:30）')
    }
    nextTime = t
  }
  let nextTimezone = row.timezone
  if (patch.timezone !== undefined) {
    const tz = String(patch.timezone).trim()
    if (!tz) throw new Error('时区不能为空')
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
    } catch {
      throw new Error(`无效的时区标识：${tz}`)
    }
    nextTimezone = tz
  }
  db.prepare(`
    UPDATE schedules
    SET time_hhmm = ?, timezone = ?, ai_enabled = ?, notify_enabled = ?, enabled = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextTime,
    nextTimezone,
    patch.aiEnabled !== undefined ? (patch.aiEnabled ? 1 : 0) : row.ai_enabled,
    patch.notifyEnabled !== undefined ? (patch.notifyEnabled ? 1 : 0) : row.notify_enabled,
    patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : row.enabled,
    new Date().toISOString(),
    id,
  )
  return listSchedules(db).find((s) => s.id === id)
}

function safeParseJson(raw, fallback = {}) {
  try { return JSON.parse(raw || '{}') } catch { return fallback }
}

export function mapTouchRow(r, schTimes = new Map()) {
  return {
    id: r.id,
    kind: r.kind,
    date: r.target_date,
    timeLabel: schTimes.get(r.kind) || (r.kind === 'rikke' ? '07:30' : '21:30'),
    title: r.title,
    isCatchup: r.is_catchup === 1,
    unread: r.unread === 1,
    deliveryStatus: r.delivery_status,
    deliveryDetail: r.delivery_error || (r.is_catchup === 1 ? '应用启动时自动补发（「补」）' : '已按时记录至触达账'),
    skeleton: safeParseJson(r.skeleton_json, {}),
    aiNote: r.ai_note || undefined,
    aiStatus: r.ai_status || 'off',
    aiFallbackReason: r.ai_status !== 'ok' ? (r.delivery_error || undefined) : undefined,
  }
}

export function listTouchEntries(db, { kind, unreadOnly = false, limit = 30 } = {}) {
  ensureDefaultSchedules(db)
  const schTimes = new Map(
    db.prepare('SELECT kind, time_hhmm FROM schedules').all().map((r) => [r.kind, r.time_hhmm]),
  )
  const clauses = []
  const params = []
  if (kind) {
    clauses.push('kind = ?')
    params.push(kind)
  }
  if (unreadOnly) {
    clauses.push('unread = 1')
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  params.push(Math.max(1, Math.min(Number(limit) || 30, 200)))
  return db
    .prepare(`SELECT * FROM touch_ledger ${where} ORDER BY target_date DESC, created_at DESC LIMIT ?`)
    .all(...params)
    .map((r) => mapTouchRow(r, schTimes))
}

export function markTouchRead(db, id) {
  db.prepare('UPDATE touch_ledger SET unread = 0 WHERE id = ?').run(id)
  return { ok: true }
}

export async function generateTouchEntry({ db, dataDir, horosaPort, kind, targetDate, isCatchup = false, preserveCatchup = false, aiEnabled = true, notify, sendNotify = true, force }) {
  // 旧调用方（如 xuanshu-server）仅传 preserveCatchup:true 且未传 force，保持其重生成语义兼容
  const shouldForce = force !== undefined ? Boolean(force) : Boolean(preserveCatchup)
  const existingRow = db
    .prepare('SELECT * FROM touch_ledger WHERE kind = ? AND target_date = ? ORDER BY created_at DESC LIMIT 1')
    .get(kind, targetDate)
  if (!shouldForce && existingRow) {
    const schTimes = new Map(
      db.prepare('SELECT kind, time_hhmm FROM schedules').all().map((r) => [r.kind, r.time_hhmm]),
    )
    return { ...mapTouchRow(existingRow, schTimes), reused: true }
  }

  const now = new Date().toISOString()
  let title
  let skeleton
  let aiNote = null
  let aiStatus = 'off'
  let deliveryError = null
  let deliveryStatus = 'recorded'

  if (kind === 'rikke') {
    const gz = dayGanZhi(targetDate)
    title = `早间日课 · ${gz}`
    let skeletonSource = 'calendar-fallback'
    skeleton = {
      lunar: `${targetDate} · ${gz}`,
      liuri: `${gz}流日：先收拢确定事项、再推进新开口，重要决定宜落书面。`,
      yi: ['梳理账目', '书面沟通', '复核旧案'],
      ji: ['仓促承诺', '情绪化拍板'],
    }
    const probe = await checkHorosaEndpoint({ port: horosaPort, dataDir })
    if (probe.verdict === 'horosa-ready') {
      const hl = await callHorosaMcpTool({ name: HOROSA_HUANGLI_TOOL, port: horosaPort, args: { date: targetDate }, dataDir })
      if (hl.ok && hl.envelope?.ok) {
        const parsedHl = parseHuangliExportText(hl.envelope.data?.export_snapshot?.export_text, targetDate)
        if (parsedHl) {
          skeleton = parsedHl
          skeletonSource = 'horosa_cn_huangli'
          title = `早间日课 · ${parsedHl.ganzhi ? parsedHl.ganzhi.split(/\s+/).pop() : gz}`
        } else if (hl.envelope?.data?.yi) {
          const d = hl.envelope.data
          skeleton = {
            lunar: d.lunar || skeleton.lunar,
            liuri: d.summary || skeleton.liuri,
            yi: Array.isArray(d.yi) ? d.yi : skeleton.yi,
            ji: Array.isArray(d.ji) ? d.ji : skeleton.ji,
          }
          skeletonSource = 'horosa_cn_huangli'
        }
      }
    }
    skeleton = { ...skeleton, source: skeletonSource }

    if (aiEnabled) {
      const provider = getDefaultProviderWithSecret(db, dataDir)
      if (provider) {
        try {
          const res = await callProviderChat({
            provider,
            systemPrompt: '基于今日黄历流日骨架，写一段 60 字以内的「今天注意什么」克制实用提示，不夸大、不吓人、直接给建议。',
            messages: [{ role: 'user', content: JSON.stringify(skeleton) }],
            stream: false,
            timeoutMs: 25_000,
            maxTokens: 1024,
            sessionId: `touch-${kind}-${targetDate}`,
          })
          aiNote = res.text.trim()
          if (aiNote) {
            aiStatus = 'ok'
            deliveryStatus = 'delivered'
          } else {
            aiStatus = 'failed'
            deliveryError = '模型未返回正文，仅保留确定性黄历骨架。'
          }
        } catch (err) {
          aiStatus = 'failed'
          deliveryError = `AI 提示未成功（${err instanceof Error ? err.message : String(err)}），已保留确定性骨架。`
        }
      } else {
        aiStatus = 'off'
        deliveryError = '尚未配置可用 AI 模型，仅保留确定性骨架。'
      }
    } else {
      aiStatus = 'off'
      deliveryError = '已在「定时与通知」中关闭日课 AI 提示段。'
    }
  } else {
    title = `晚省 · ${targetDate} 事实回看`
    const schRow = db.prepare("SELECT timezone FROM schedules WHERE kind = 'wansheng'").get()
    const tz = schRow?.timezone || 'Asia/Shanghai'
    const allSessions = db.prepare('SELECT title, updated_at FROM sessions ORDER BY updated_at DESC').all()
    const dayConsults = allSessions.filter((s) => formatLocalInZone(s.updated_at, tz).slice(0, 10) === targetDate)
    const consultCount = dayConsults.length
    const activeShijiEntries = listShiji(db).filter((e) => !e.deleted && !e.frozen)
    const activeProjects = activeShijiEntries.length
    const activeShijiHint = activeShijiEntries.slice(0, 3).map((e) => e.projectName).join('；') || '暂无活跃事记'
    const suijiCount = db.prepare(
      "SELECT COUNT(*) AS c FROM suiji_entries WHERE profile_id = 'self' AND deleted_at IS NULL AND entry_date = ?",
    ).get(targetDate).c
    const suijiPreviewEntries = listSuijiEntries(db, {
      profileId: 'self',
      fromDate: targetDate,
      toDate: targetDate,
      includeDeleted: false,
      limit: 3,
    })
    const suijiHint = suijiPreviewEntries
      .map((e) => (e.content.length > 40 ? `${e.content.slice(0, 40)}…` : e.content))
      .join('；') || '今日暂无随记'
    const pendingSediments = db.prepare("SELECT COUNT(*) AS c FROM sediment_drafts WHERE status = 'pending'").get().c
    skeleton = {
      facts: [
        { label: '当日问事', value: `${consultCount} 场`, hint: dayConsults.slice(0, 3).map((s) => s.title).join('；') || '今日暂无问事' },
        { label: '当日随记', value: `${suijiCount} 条`, hint: suijiHint },
        { label: '活跃项目', value: `${activeProjects} 个`, hint: activeShijiHint },
        { label: '待审沉淀', value: `${pendingSediments} 条` },
      ],
      reminder: '仅摆事实、不下结论；如有值得长期保留的认知或进展，可回看后按需确认沉淀进谱。',
    }
    deliveryStatus = 'recorded'
  }

  const id = `touch-${kind}-${targetDate}`
  const effectiveCatchup = preserveCatchup && existingRow?.is_catchup === 1 ? true : Boolean(isCatchup)

  const schForNotify = db.prepare('SELECT notify_enabled FROM schedules WHERE kind = ?').get(kind)
  if (sendNotify && schForNotify?.notify_enabled === 1 && resolveNotifyChannel(notify) !== 'off') {
    const notifyBody =
      kind === 'rikke'
        ? (aiNote || skeleton?.liuri || '今日日课已生成，点开查看。')
        : (skeleton?.facts?.map((f) => `${f.label} ${f.value}`).join(' · ') || '晚间事实回看已生成。')
    const notifyRes = await sendDesktopNotification({
      title: `${effectiveCatchup ? '【补】' : ''}${title}`,
      body: notifyBody,
      ...notify,
    })
    if (notifyRes.delivered) {
      deliveryStatus = 'delivered'
      if (!deliveryError) {
        deliveryError = notifyRes.channel === 'desktop-loopback' ? '已送达桌面壳系统通知' : '已发送系统原生通知'
      }
    } else if (notifyRes.channel !== 'off') {
      deliveryStatus = deliveryStatus === 'delivered' ? 'delivered' : 'failed'
      deliveryError = deliveryError
        ? `${deliveryError}；桌面通知未送达（${notifyRes.reason}）`
        : `桌面通知未送达（${notifyRes.reason}）`
    }
  }

  db.exec('BEGIN IMMEDIATE;')
  try {
    db.prepare('DELETE FROM touch_ledger WHERE kind = ? AND target_date = ?').run(kind, targetDate)
    db.prepare(`
      INSERT INTO touch_ledger
        (id, kind, target_date, title, skeleton_json, ai_note, ai_status, is_catchup, delivery_status, delivery_error, unread, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      id,
      kind,
      targetDate,
      title,
      JSON.stringify(skeleton),
      aiNote,
      aiStatus,
      effectiveCatchup ? 1 : 0,
      deliveryStatus,
      deliveryError,
      now,
    )

    db.prepare('UPDATE schedules SET last_run_at = ?, last_status = ?, updated_at = ? WHERE kind = ?').run(
      now,
      aiStatus === 'failed' ? 'error' : (effectiveCatchup ? 'catchup' : 'ok'),
      now,
      kind,
    )
    db.exec('COMMIT;')
  } catch (error) {
    try { db.exec('ROLLBACK;') } catch { /* already rolled back */ }
    throw error
  }

  const schTimes = new Map(
    db.prepare('SELECT kind, time_hhmm FROM schedules').all().map((r) => [r.kind, r.time_hhmm]),
  )
  const savedRow = db.prepare('SELECT * FROM touch_ledger WHERE id = ?').get(id)
  return { ...mapTouchRow(savedRow, schTimes), reused: false }
}

/**
 * 启动错过补课 & 周期调度检查：
 *   - 幂等：同一日期已有记录不会重复生成；
 *   - 超过计划时刻且今天未生成时触发（启动补课标 isCatchup=true）。
 */
export async function runStartupCatchup({ db, dataDir, horosaPort, notify, isCatchup = true }) {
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
        horosaPort,
        kind: sch.kind,
        targetDate: date,
        isCatchup,
        aiEnabled: sch.ai_enabled === 1,
        notify,
      })
      created.push(entry)
    }
  }
  return created
}

export async function runSchedulerTick({ db, dataDir, horosaPort, notify, puStore, recipeStore }) {
  const created = await runStartupCatchup({ db, dataDir, horosaPort, notify, isCatchup: false })
  const digaoSch = db.prepare('SELECT * FROM schedules WHERE enabled = 1 AND kind = ?').get('digao')
  if (digaoSch && puStore) {
    const { date, hhmm } = nowInZone(digaoSch.timezone)
    let lastDate = ''
    if (digaoSch.last_run_at) {
      try {
        lastDate = new Intl.DateTimeFormat('en-CA', {
          timeZone: digaoSch.timezone || 'Asia/Shanghai',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date(digaoSch.last_run_at))
      } catch {
        lastDate = String(digaoSch.last_run_at).slice(0, 10)
      }
    }
    if (hhmm >= digaoSch.time_hhmm && lastDate !== date) {
      try {
        await refreshDigao({ db, dataDir, puStore, recipeList: recipeStore?.list?.() || [], useAi: digaoSch.ai_enabled === 1 })
        const now = new Date().toISOString()
        db.prepare('UPDATE schedules SET last_run_at = ?, last_status = ?, updated_at = ? WHERE kind = ?').run(now, 'ok', now, 'digao')
      } catch (err) {
        console.warn(`[touch] 自动刷新底稿失败：${err instanceof Error ? err.message : String(err)}`)
        const now = new Date().toISOString()
        db.prepare('UPDATE schedules SET last_run_at = ?, last_status = ?, updated_at = ? WHERE kind = ?').run(now, 'error', now, 'digao')
      }
    }
  }
  return { created }
}
