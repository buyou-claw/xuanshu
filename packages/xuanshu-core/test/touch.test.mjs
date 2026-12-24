import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openXuanshuDb } from '../src/db.mjs'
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
})
