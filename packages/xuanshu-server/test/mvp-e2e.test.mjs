import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createXuanshuServer } from '../src/server.mjs'

const tempDirs = []
const servers = []
const mockServers = []

function makeTempDir(prefix = 'xuanshu-mvp-') {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function startMockOpenAiServer() {
  const srv = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk.toString('utf8')
    const body = JSON.parse(raw || '{}')
    const userText = body.messages?.[body.messages.length - 1]?.content || ''

    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '稳步收口，' } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `关于「${userText.slice(0, 12)}」的建议已完成。` } }] })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }

    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
    const content = body.response_format?.type === 'json_object'
      ? JSON.stringify({ recommendedId: (userText.match(/id=(cand-[a-z0-9]+)/) || [])[1] || '', reason: '清晰可执行' })
      : `模拟回复：${userText.slice(0, 20)}`
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  mockServers.push(srv)
  return `http://127.0.0.1:${srv.address().port}/v1`
}

afterEach(async () => {
  for (const s of servers.splice(0)) await s.close()
  for (const m of mockServers.splice(0)) await new Promise((r) => m.close(r))
  for (const d of tempDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('玄枢 v2 MVP 全链路集成验证（T02–T13 + 重启找回）', () => {
  it('贯穿提供商隔离凭据、谱/藏/事记/底稿、问事 SSE、合参、沉淀、配方挂载、触达与备份（含重启持久化）', async () => {
    const home = makeTempDir('xuanshu-mvp-home-')
    const workspaceDir = makeTempDir('xuanshu-mvp-proj-')
    const cangFile = join(makeTempDir('xuanshu-mvp-cang-'), 'secret-book.txt')
    const backupTarget = makeTempDir('xuanshu-mvp-bak-')
    writeFileSync(join(workspaceDir, 'README.md'), '# DemoProject\n用于验证目录扫描与挂载裁剪。')
    writeFileSync(cangFile, 'PRIVATE_BOOK_CONTENT_NEVER_SENT_TO_AI')

    const mockBaseUrl = await startMockOpenAiServer()
    const srv = await createXuanshuServer({ home, port: 0, dev: true })
    servers.push(srv)

    const post = async (path, body) => {
      const r = await fetch(`${srv.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return { status: r.status, data: await r.json() }
    }
    const get = async (path) => (await fetch(`${srv.url}${path}`)).json()

    // T02: 添加模型提供商 + 验证 API 永不回显明文密钥
    const pRes = await post('/api/providers', {
      name: 'Mock主力',
      protocol: 'OpenAI 兼容',
      baseUrl: mockBaseUrl,
      model: 'mock-gpt',
      apiKey: 'sk-super-secret-9876',
    })
    expect(pRes.status).toBe(200)
    expect(pRes.data.provider.keyConfigured).toBe(true)
    expect(JSON.stringify(pRes.data)).not.toContain('sk-super-secret-9876')

    const probe = await post(`/api/providers/${pRes.data.provider.id}/probe`, {})
    expect(probe.data.ok).toBe(true)

    // T03: 保存出生信息（底座未启动时诚实标记未出盘）
    const baziRes = await post('/api/bazi/cast', {
      date: '1994-05-18',
      time: '09:40',
      gender: '男',
      place: '浙江 · 杭州',
      longitude: 120.1551,
      latitude: 30.2741,
      zone: 'Asia/Shanghai',
    })
    expect(baziRes.data.ok).toBe(true)
    expect(baziRes.data.horosaUsed).toBe(false)

    // T04: 藏库登记与隔离拒收
    const cangRes = await post('/api/cang', { path: cangFile, name: '私密书稿', tags: ['私密', '常查'] })
    expect(cangRes.data.ok).toBe(true)
    expect((await get('/api/cang')).entries).toHaveLength(1)

    // 拒收指向谱目录内的路径
    mkdirSync(join(srv.dataDir, 'pus'), { recursive: true })
    const puFile = join(srv.dataDir, 'pus', 'inside.md')
    writeFileSync(puFile, 'pu content')
    const badCang = await post('/api/cang', { path: puFile, name: '非法指针', tags: [] })
    expect(badCang.status).toBe(400)

    // T05: 创建谱（需人工确认）
    const unconfirmed = await post('/api/pu', { title: '未确认谱', level: 'base', body: 'x', confirmed: false })
    expect(unconfirmed.status).toBe(400)
    const puRes = await post('/api/pu', { title: '个人处事原则', level: 'base', body: '## 原则\n先立边界。', confirmed: true })
    expect(puRes.data.ok).toBe(true)
    const puSlug = puRes.data.pu.slug

    // T07: 扫描目录 → 事记 → 删除墓碑 → 恢复 + 底稿刷新
    await post('/api/scan-dirs', { name: 'DemoProj', path: workspaceDir })
    const scanRes = await post('/api/scan-dirs/scan', {})
    expect(scanRes.data.entries.some((e) => e.projectName === 'DemoProj')).toBe(true)
    const sjId = scanRes.data.entries.find((e) => e.projectName === 'DemoProj').id
    await fetch(`${srv.url}/api/shiji/${sjId}`, { method: 'DELETE' })
    await post('/api/scan-dirs/scan', {})
    expect((await get('/api/shiji')).entries.find((e) => e.id === sjId).deleted).toBe(true) // 墓碑不重生
    await post(`/api/shiji/${sjId}/restore`, {})
    expect((await get('/api/shiji')).entries.find((e) => e.id === sjId).deleted).toBe(false)
    const dgRes = await post('/api/digao/refresh', {})
    expect(dgRes.data.rawMarkdown).toContain('最近在做什么')

    // T13: 创建并导出配方 → 自动出现在 T08 挂载列表
    const recDraft = await post('/api/recipes', { name: 'clause-check' })
    await post(`/api/recipes/${recDraft.data.recipe.id}/export`, {})
    const mountList = await get('/api/mounts')
    expect(mountList.mounts.some((m) => m.kind === '配方' && m.name === 'clause-check')).toBe(true)

    // T06: 创建问事会话 + SSE 流式对话 + 显式依据快照
    const sessRes = await post('/api/consult/sessions', { title: '验证流式问事', checkedPus: [puSlug] })
    const sessionId = sessRes.data.session.id
    const sseRes = await fetch(`${srv.url}/api/consult/sessions/${sessionId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content: '我该怎么定下本周优先级？', checkedPus: [puSlug], mountedIds: [] }),
    })
    const sseText = await sseRes.text()
    expect(sseText).toContain('event: context')
    expect(sseText).toContain('稳步收口')
    expect(sseText).toContain('event: done')

    // T09: 多 AI 合参（2 路并列 + 判官）
    const boRes = await post(`/api/consult/sessions/${sessionId}/bestof`, {
      content: '对比一下稳健和冒进两个方案',
      laneCount: 2,
      checkedPus: [puSlug],
    })
    expect(boRes.data.candidates).toHaveLength(2)
    expect(boRes.data.judgeReason).toContain('未携带临时挂载数据')

    // T10: 沉淀生成草稿 + 人工确认写谱
    const planRes = await post(`/api/consult/sessions/${sessionId}/sediment/plan`, { targetSlug: puSlug })
    expect(planRes.data.draftId).toBeTruthy()
    const commitRes = await post(`/api/sediment/${planRes.data.draftId}/commit`, { confirmed: true })
    expect(commitRes.data.ok).toBe(true)

    // T11: 生成日课 & 晚省
    const rikke = await post('/api/touch/generate', { kind: 'rikke', date: '2026-12-23' })
    expect(rikke.data.entry.kind).toBe('rikke')
    const wansheng = await post('/api/touch/generate', { kind: 'wansheng', date: '2026-12-23' })
    expect(wansheng.data.entry.skeleton.facts.length).toBeGreaterThan(0)

    // T12: 数据统计 & 备份排除 credentials
    const ov = await get('/api/data/overview')
    expect(ov.categories.length).toBeGreaterThanOrEqual(7)
    const bak = await post('/api/data/backup', { targetDir: backupTarget })
    expect(bak.data.ok).toBe(true)
    expect(existsSync(join(bak.data.backupRoot, 'SHA256SUMS.txt'))).toBe(true)
    expect(existsSync(join(bak.data.backupRoot, 'credentials'))).toBe(false)
    const shaContent = readFileSync(join(bak.data.backupRoot, 'SHA256SUMS.txt'), 'utf8')
    expect(shaContent).not.toContain('credentials')

    // 重启找回验证
    await srv.close()
    servers.pop()
    const srv2 = await createXuanshuServer({ home, port: 0, dev: true })
    servers.push(srv2)

    const afterSessions = await (await fetch(`${srv2.url}/api/consult/sessions`)).json()
    expect(afterSessions.sessions.some((s) => s.id === sessionId)).toBe(true)
    const afterCang = await (await fetch(`${srv2.url}/api/cang`)).json()
    expect(afterCang.entries).toHaveLength(1)
    const afterProv = await (await fetch(`${srv2.url}/api/providers`)).json()
    expect(afterProv.providers[0].keyConfigured).toBe(true)
    expect(JSON.stringify(afterProv)).not.toContain('sk-super-secret-9876')
  })
})
