import http from 'node:http'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BAZI_PROFILES_SCHEMA, BAZI_SNAPSHOT_SCHEMA, writeBaziSnapshot } from '@xuanshu/core'
import { createXuanshuServer } from '../src/server.mjs'

const cleanups = []
afterEach(async () => {
  while (cleanups.length) {
    try { await cleanups.pop()() } catch { /* ignore */ }
  }
})

function makeTempDir(prefix = 'xs-syn-api-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function digestTree(dir) {
  if (!existsSync(dir)) return {}
  const out = {}
  const walk = (cur) => {
    for (const entry of readdirSync(cur).sort()) {
      const full = join(cur, entry)
      if (statSync(full).isDirectory()) walk(full)
      else out[relative(dir, full).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(full)).digest('hex')
    }
  }
  walk(dir)
  return out
}

function seedProfiles(dataDir, { incompletePartner = false } = {}) {
  const self = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id: 'self', label: '本人', relation: '本人' },
    birth: { date: '1994-05-18', time: '09:40', gender: '男', place: '浙江 · 杭州', longitude: 120.1551, latitude: 30.2741, zone: 'Asia/Shanghai', timeAlg: 0 },
    pillars: { year: '甲戌', month: '己巳', day: '甲辰', hour: '己巳' },
    pattern: '食神格',
    dayMasterDesc: '日主甲木',
    basis: { clock: '09:40', trueSolar: '1994-05-18 09:44:13', timeAlgLabel: '真太阳时（经度 + 均时差校正）' },
    horosa: { ready: true, version: '0.57.0' },
  }
  const partner = {
    schema: BAZI_SNAPSHOT_SCHEMA,
    generatedAt: '2026-12-20T00:00:00.000Z',
    profile: { id: 'partner', label: '苏明', relation: '伴侣' },
    birth: { date: '1996-08-12', time: '14:20', gender: '女', place: '上海', longitude: 121.4737, latitude: 31.2304, zone: 'Asia/Shanghai', timeAlg: 1 },
    pillars: incompletePartner ? null : { year: '丙子', month: '丙申', day: '庚午', hour: '癸未' },
    basis: { clock: '14:20', trueSolar: undefined, timeAlgLabel: '钟表时（直接时间，不做校正）' },
    horosa: { ready: !incompletePartner, version: '0.57.0' },
  }
  writeBaziSnapshot(dataDir, self)
  const profDir = join(dataDir, 'bazi', 'profiles')
  mkdirSync(profDir, { recursive: true })
  writeFileSync(join(profDir, 'self.json'), `${JSON.stringify(self, null, 2)}\n`, 'utf8')
  writeFileSync(join(profDir, 'partner.json'), `${JSON.stringify(partner, null, 2)}\n`, 'utf8')
  writeFileSync(
    join(profDir, 'index.json'),
    `${JSON.stringify({
      schema: BAZI_PROFILES_SCHEMA,
      activeId: 'self',
      profiles: [
        { id: 'self', label: '本人', relation: '本人', updatedAt: self.generatedAt },
        { id: 'partner', label: '苏明', relation: '伴侣', updatedAt: partner.generatedAt },
      ],
    }, null, 2)}\n`,
    'utf8',
  )
}

async function startCapturingMockOpenAi() {
  const requests = []
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const body = JSON.parse(raw || '{}')
    requests.push(body)
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '已结合双方命盘回复。' } }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    const userText = body.messages?.[body.messages.length - 1]?.content || ''
    const content = body.response_format?.type === 'json_object'
      ? JSON.stringify({ recommendedId: (userText.match(/id=(cand-[a-z0-9]+)/) || [])[1] || '', reason: '结构清晰' })
      : '多路合参已结合合盘快照。'
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise((resolve) => srv.close(resolve)))
  return { baseUrl: `http://127.0.0.1:${srv.address().port}/v1`, requests }
}

describe('xuanshu-server · 合盘对照 HTTP/SSE 全链路（T05 / #107）', () => {
  it('缺盘时 POST /api/bazi/compare 返回 400 + INCOMPLETE_PROFILES，不返回残缺结果', async () => {
    const home = makeTempDir('xs-syn-inc-')
    const srv = await createXuanshuServer({ home, port: 0, horosaPort: 59989, dev: true })
    cleanups.push(() => srv.close())
    seedProfiles(srv.dataDir, { incompletePartner: true })

    const r = await fetch(`${srv.url}/api/bazi/compare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileIds: ['self', 'partner'], useHorosa: false }),
    })
    const data = await r.json()
    expect(r.status).toBe(400)
    expect(data.ok).toBe(false)
    expect(data.error).toBe('INCOMPLETE_PROFILES')
    expect(data.missing).toHaveLength(1)
    expect(data.missing[0]).toMatchObject({ id: 'partner', label: '苏明', relation: '伴侣' })
    expect(data.synastry).toBeUndefined()
  })

  it('对照不改写原始档案与底稿；一键开问无伪造 user 消息；追问/合参均收到依据；删档并重启后历史仍完整可读', async () => {
    const home = makeTempDir('xs-syn-ok-')
    const llm = await startCapturingMockOpenAi()
    const srv = await createXuanshuServer({ home, port: 0, horosaPort: 59988, dev: true })
    let srvClosed = false
    cleanups.push(async () => { if (!srvClosed) await srv.close() })

    seedProfiles(srv.dataDir, { incompletePartner: false })
    mkdirSync(join(srv.dataDir, 'digao'), { recursive: true })
    writeFileSync(join(srv.dataDir, 'digao', 'current.md'), '# 底稿\n保持不变', 'utf8')

    await fetch(`${srv.url}/api/providers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'SynMock',
        protocol: 'OpenAI 兼容',
        baseUrl: llm.baseUrl,
        model: 'mock-gpt',
        apiKey: 'sk-syn-secret',
      }),
    })

    const baziBefore = digestTree(join(srv.dataDir, 'bazi'))
    const digaoBefore = digestTree(join(srv.dataDir, 'digao'))
    const basePuBefore = readFileSync(join(srv.dataDir, 'pus', '_base', 'manifest.md'), 'utf8')

    // 1. 生成对照（仅读）
    const cmpRes = await fetch(`${srv.url}/api/bazi/compare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileIds: ['self', 'partner'], useHorosa: false }),
    })
    const cmpData = await cmpRes.json()
    expect(cmpRes.status).toBe(200)
    expect(cmpData.ok).toBe(true)
    expect(cmpData.synastry.basis).toBe('snapshot-deterministic')
    expect(cmpData.synastry.basisDifferences.map((d) => d.kind)).toContain('timeAlg')
    expect(digestTree(join(srv.dataDir, 'bazi'))).toEqual(baziBefore)
    expect(digestTree(join(srv.dataDir, 'digao'))).toEqual(digaoBefore)
    expect(readFileSync(join(srv.dataDir, 'pus', '_base', 'manifest.md'), 'utf8')).toBe(basePuBefore)

    // 2. 一键基于此合盘开问（服务端重新校验，防篡改）
    const consultRes = await fetch(`${srv.url}/api/bazi/compare/consult`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileIds: ['self', 'partner'], useHorosa: false }),
    })
    const consultData = await consultRes.json()
    expect(consultRes.status).toBe(200)
    expect(consultData.ok).toBe(true)
    const sessionId = consultData.session.id
    expect(consultData.session.messages).toHaveLength(0)
    expect(consultData.session.synastry.participants.map((p) => p.label)).toEqual(['本人', '苏明'])

    // 3. 追问 SSE 流式对话，验证 systemPrompt 注入且 event: context 含 synastry
    const sseRes = await fetch(`${srv.url}/api/consult/sessions/${sessionId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '我们在重大决定上如何协调？' }),
    })
    const sseText = await sseRes.text()
    expect(sseText).toContain('event: context')
    expect(sseText).toContain('苏明')
    expect(sseText).toContain('已结合双方命盘回复')
    const chatSys = llm.requests[0].messages.find((m) => m.role === 'system')?.content || ''
    expect(chatSys).toContain('本次合盘对照依据')
    expect(chatSys).toContain('苏明')
    expect(chatSys).toContain('庚午')

    // 4. 多 AI 合参
    const boRes = await fetch(`${srv.url}/api/consult/sessions/${sessionId}/bestof`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '再给两路不同角度的建议', laneCount: 2 }),
    })
    expect(boRes.status).toBe(200)
    const laneReqs = llm.requests.slice(1).filter((r) => !r.response_format)
    expect(laneReqs).toHaveLength(2)
    for (const lr of laneReqs) {
      expect(lr.messages.find((m) => m.role === 'system')?.content || '').toContain('苏明')
    }

    // 5. 删除非本人档案并重启服务
    const delRes = await fetch(`${srv.url}/api/bazi/profiles/partner`, { method: 'DELETE' })
    expect(delRes.status).toBe(200)

    await srv.close()
    srvClosed = true
    const srv2 = await createXuanshuServer({ home, port: 0, horosaPort: 59988, dev: true })
    cleanups.push(() => srv2.close())

    const afterSess = await (await fetch(`${srv2.url}/api/consult/sessions/${sessionId}`)).json()
    expect(afterSess.ok).toBe(true)
    expect(afterSess.session.synastry.participants.map((p) => p.label)).toEqual(['本人', '苏明'])
    expect(afterSess.session.messages[1].contextSnapshot.synastry.participants[1].pillars.day).toBe('庚午')

    // 删档后仍可继续追问不报错
    const followupRes = await fetch(`${srv2.url}/api/consult/sessions/${sessionId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '后续沟通要注意什么？' }),
    })
    expect(followupRes.status).toBe(200)
    const followupText = await followupRes.text()
    expect(followupText).toContain('event: done')
    const lastReq = llm.requests[llm.requests.length - 1]
    expect(lastReq.messages.find((m) => m.role === 'system')?.content || '').toContain('苏明')
  })
})
