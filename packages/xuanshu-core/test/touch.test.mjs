import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openXuanshuDb } from '../src/db.mjs'
import { addSuijiEntry, deleteSuijiEntry } from '../src/suiji.mjs'
import {
  generateTouchEntry,
  listTouchEntries,
  parseHuangliExportText,
  runStartupCatchup,
  updateSchedule,
} from '../src/touch.mjs'

const cleanups = []
afterEach(() => {
  while (cleanups.length) {
    const fn = cleanups.pop()
    try { fn() } catch { /* ignore */ }
  }
})

const HUANGLI_V057_SAMPLE = [
  '农历：二〇二六年冬月十五',
  '干支：丙午年 庚子月 壬午日',
  '建除十二神：定日（good）',
  '黄黑道值神：天刑（黑道）',
  '冲煞：冲虎（(丙寅)虎）煞南',
  '宜：祭祀、祈福、纳采、订盟、安床',
  '忌：开市、动土、破土',
].join('\n')

describe('touch & huangli v0.57.0', () => {
  it('准确解析 horosa_cn_huangli v0.57.0 export_text 文本并清理全角英文标签与双括号', () => {
    const parsed = parseHuangliExportText(HUANGLI_V057_SAMPLE, '2026-12-23')
    expect(parsed).toMatchObject({
      lunar: '2026-12-23 · 二〇二六年冬月十五',
      ganzhi: '丙午年 庚子月 壬午日',
      yi: ['祭祀', '祈福', '纳采', '订盟', '安床'],
      ji: ['开市', '动土', '破土'],
    })
    expect(parsed.liuri).toContain('定日（吉）')
    expect(parsed.liuri).not.toContain('good')
    expect(parsed.liuri).toContain('冲虎（丙寅虎）煞南')
    expect(parsed.liuri).not.toContain('（(')
    expect(parsed.liuri).toContain('天刑')
    expect(parseHuangliExportText('', '2026-12-23')).toBeNull()
  })

  it('启动补课幂等并标「补」，修改定时时刻后 timeLabel 同步更新，无模型时诚实降级', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-touch-'))
    const handle = openXuanshuDb(join(dataDir, 'xuanshu.db'))
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    updateSchedule(handle.db, 'sch-rikke', { time: '00:00', enabled: true, aiEnabled: true })
    updateSchedule(handle.db, 'sch-wansheng', { time: '23:59', enabled: true })

    const first = await runStartupCatchup({ db: handle.db, dataDir, isCatchup: true })
    expect(first).toHaveLength(1)
    expect(first[0].kind).toBe('rikke')
    expect(first[0].isCatchup).toBe(true)
    expect(first[0].timeLabel).toBe('00:00')
    expect(first[0].aiStatus).toBe('off')
    expect(first[0].aiFallbackReason).toMatch(/尚未配置/)

    // 二次启动不会重复补发
    const second = await runStartupCatchup({ db: handle.db, dataDir, isCatchup: true })
    expect(second).toHaveLength(0)

    // 修改时刻后 timeLabel 读取新值
    updateSchedule(handle.db, 'sch-rikke', { time: '08:15' })
    const entries = listTouchEntries(handle.db)
    expect(entries.find((e) => e.kind === 'rikke').timeLabel).toBe('08:15')

    // AI 关闭时日课仍保留骨架并写明原因
    const offEntry = await generateTouchEntry({ db: handle.db, dataDir, kind: 'rikke', targetDate: '2026-12-20', aiEnabled: false })
    expect(offEntry.skeleton.yi.length).toBeGreaterThan(0)
    expect(offEntry.aiStatus).toBe('off')
    expect(offEntry.aiFallbackReason).toMatch(/关闭/)

    // 重新生成补课记录时 preserveCatchup 保留「补」标志
    const regen = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'rikke',
      targetDate: first[0].date,
      isCatchup: false,
      preserveCatchup: true,
      aiEnabled: false,
    })
    expect(regen.isCatchup).toBe(true)

    // 非法时刻与时区必须报错
    expect(() => updateSchedule(handle.db, 'sch-rikke', { time: '99:00' })).toThrow(/HH:mm/)
    expect(() => updateSchedule(handle.db, 'sch-rikke', { timezone: 'Not/A_Zone' })).toThrow(/时区/)
  })

  it('同日重复调用 generateTouchEntry 默认幂等复用（reused=true 且不重置未读），force=true 才重生成', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-touch-idem-'))
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const first = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'rikke',
      targetDate: '2026-12-23',
      aiEnabled: false,
      sendNotify: false,
    })
    expect(first.reused).toBe(false)
    expect(first.skeleton.source).toBe('calendar-fallback')
    expect(first.unread).toBe(true)

    handle.db.prepare('UPDATE touch_ledger SET unread = 0 WHERE id = ?').run(first.id)

    const second = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'rikke',
      targetDate: '2026-12-23',
      aiEnabled: false,
      sendNotify: false,
    })
    expect(second.reused).toBe(true)
    expect(second.id).toBe(first.id)
    expect(second.unread).toBe(false)

    const rowCount = handle.db.prepare("SELECT COUNT(*) AS c FROM touch_ledger WHERE kind = 'rikke' AND target_date = '2026-12-23'").get().c
    expect(rowCount).toBe(1)

    // 显式 preserveCatchup=true 且 force=false 时也必须尊重 force=false 复用
    const respectedFalse = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'rikke',
      targetDate: '2026-12-23',
      preserveCatchup: true,
      force: false,
      aiEnabled: false,
      sendNotify: false,
    })
    expect(respectedFalse.reused).toBe(true)
    expect(respectedFalse.unread).toBe(false)

    // force=true 重新生成并写回
    const forced = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'rikke',
      targetDate: '2026-12-23',
      aiEnabled: false,
      sendNotify: false,
      force: true,
    })
    expect(forced.reused).toBe(false)
    expect(forced.unread).toBe(true)
  })

  it('晚省事实汇总包含当日 self 随记条数与预览，严格排除他人、已软删与非当日记录', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-touch-wansheng-'))
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const targetDate = '2026-12-26'
    handle.db.prepare(
      "INSERT INTO sessions (id, kind, title, created_at, updated_at) VALUES ('s1', 'consult', '年底职业复盘', '2026-12-26T02:00:00.000Z', '2026-12-26T02:30:00.000Z')",
    ).run()
    handle.db.prepare(
      "INSERT INTO shiji_entries (id, project_name, summary, first_seen_at, last_active_at, evidence_count, created_at, updated_at) VALUES ('sj1', 'XuanShu', 'CLI 开发', '2026-12-01', '2026-12-26', 3, '2026-12-01T00:00:00.000Z', '2026-12-26T00:00:00.000Z')",
    ).run()

    addSuijiEntry(handle.db, {
      content: '早上散步头脑清醒，适合推进设计定稿',
      entryDate: targetDate,
      profileId: 'self',
    })
    addSuijiEntry(handle.db, {
      content: '午后复盘会议结论很清楚',
      entryDate: targetDate,
      profileId: 'self',
    })
    addSuijiEntry(handle.db, {
      content: '朋友的私密随记绝不能混入晚省',
      entryDate: targetDate,
      profileId: 'friend-a',
    })
    const deleted = addSuijiEntry(handle.db, {
      content: '已删除随记不应出现在晚省',
      entryDate: targetDate,
      profileId: 'self',
    })
    deleteSuijiEntry(handle.db, deleted.id)
    addSuijiEntry(handle.db, {
      content: '昨天的随记不应计入今日',
      entryDate: '2026-12-25',
      profileId: 'self',
    })

    const entry = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'wansheng',
      targetDate,
      aiEnabled: false,
      sendNotify: false,
    })

    expect(entry.aiStatus).toBe('off')
    expect(entry.aiNote).toBeUndefined()
    const consultFact = entry.skeleton.facts.find((f) => f.label === '当日问事')
    const suijiFact = entry.skeleton.facts.find((f) => f.label === '当日随记')
    const shijiFact = entry.skeleton.facts.find((f) => f.label === '活跃项目')
    expect(consultFact?.value).toBe('1 场')
    expect(suijiFact?.value).toBe('2 条')
    expect(suijiFact?.hint).toContain('午后复盘会议结论很清楚')
    expect(suijiFact?.hint).toContain('早上散步头脑清醒')
    expect(suijiFact?.hint).not.toContain('朋友的私密随记')
    expect(suijiFact?.hint).not.toContain('已删除随记')
    expect(suijiFact?.hint).not.toContain('昨天的随记')
    expect(shijiFact?.value).toBe('1 个')
    expect(shijiFact?.hint).toContain('XuanShu')
    expect(entry.skeleton.reminder).toMatch(/沉淀/)
  })

  it('touch_ledger upsert 在事务内执行：INSERT 失败时不会丢失旧行', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'xs-touch-tx-'))
    const handle = openXuanshuDb({ dbPath: join(dataDir, 'xuanshu.db') })
    cleanups.push(() => handle.close())
    cleanups.push(() => rmSync(dataDir, { recursive: true, force: true }))

    const targetDate = '2026-12-24'
    const first = await generateTouchEntry({
      db: handle.db,
      dataDir,
      kind: 'wansheng',
      targetDate,
      aiEnabled: false,
      sendNotify: false,
    })
    expect(first.reused).toBe(false)

    // 注入触发器使下次 INSERT 失败，模拟写中断
    handle.db.exec(`
      CREATE TRIGGER fail_touch_insert BEFORE INSERT ON touch_ledger
      BEGIN
        SELECT RAISE(ABORT, 'simulated insert failure');
      END;
    `)

    await expect(
      generateTouchEntry({
        db: handle.db,
        dataDir,
        kind: 'wansheng',
        targetDate,
        aiEnabled: false,
        sendNotify: false,
        force: true,
      }),
    ).rejects.toThrow(/simulated insert failure/)

    const stillThere = handle.db.prepare('SELECT id FROM touch_ledger WHERE id = ?').get(first.id)
    expect(stillThere?.id).toBe(first.id)
  })
})
