/**
 * 玄枢 v2 REST + SSE API 路由（覆盖 T02–T13 全部最小可行接口）。
 */
import { spawn } from 'node:child_process'
import {
  addProject,
  appendMessage,
  BUILTIN_PROVIDER_TEMPLATES,
  backupDataDir,
  buildTurnContext,
  callProviderChat,
  castOrSaveBazi,
  checkHorosaEndpoint,
  commitSediment,
  createCangStore,
  createPuStore,
  createRecipeStore,
  createSession,
  decideBestOf,
  deleteProvider,
  deleteSession,
  deleteShiji,
  ensureBuiltinProviders,
  ensureDefaultSchedules,
  generateTouchEntry,
  getDataOverview,
  getDefaultProviderWithSecret,
  getSessionDetail,
  listAvailableMounts,
  listProjects,
  listProviders,
  listSchedules,
  listSessions,
  listShiji,
  listTouchEntries,
  markTouchRead,
  planSediment,
  probeProvider,
  readBaziSnapshot,
  recastSavedBazi,
  readDigao,
  refreshDigao,
  removeProject,
  resolveMessageApproval,
  restoreShiji,
  runBestOfRound,
  saveProvider,
  scanProjectsIntoShiji,
  searchCities,
  setDefaultProvider,
  startHorosaServe,
  updateSchedule,
  updateSessionSelections,
} from '@xuanshu/core'

const MAX_JSON_BYTES = 2 * 1024 * 1024

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    let bytes = 0
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      bytes += Buffer.byteLength(chunk)
      if (bytes > MAX_JSON_BYTES) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      raw += chunk
    })
    req.on('end', () => {
      if (!raw.trim()) return resolve({})
      try { resolve(JSON.parse(raw)) } catch { reject(new Error('无效的 JSON 请求体')) }
    })
    req.on('error', reject)
  })
}

function pickLocalPath(kind = 'file') {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve({ ok: false, cancelled: false, message: '当前平台请直接粘贴本地绝对路径。' })
    }
    const script =
      kind === 'folder'
        ? `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description='选择文件夹'; if($d.ShowDialog() -eq 'OK'){ Write-Output $d.SelectedPath }`
        : `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title='选择文件'; if($d.ShowDialog() -eq 'OK'){ Write-Output $d.FileName }`
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script], { windowsHide: true })
    let out = ''
    child.stdout.on('data', (c) => { out += c.toString('utf8') })
    child.on('error', () => resolve({ ok: false, cancelled: false, message: '无法打开系统选择对话框，请手动粘贴路径。' }))
    child.on('close', () => {
      const picked = out.trim()
      if (!picked) return resolve({ ok: false, cancelled: true })
      resolve({ ok: true, path: picked })
    })
  })
}

function openWithOs(targetPath, reveal = false) {
  if (process.platform === 'win32') {
    const args = reveal ? ['/select,', targetPath] : ['', targetPath]
    spawn(reveal ? 'explorer.exe' : 'cmd.exe', reveal ? args : ['/c', 'start', ...args], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref()
  } else if (process.platform === 'darwin') {
    spawn('open', reveal ? ['-R', targetPath] : [targetPath], { detached: true, stdio: 'ignore' }).unref()
  } else {
    spawn('xdg-open', [targetPath], { detached: true, stdio: 'ignore' }).unref()
  }
}

export function createApiRouter({ db, dataDir, horosaPort, autoStartHorosa = false }) {
  ensureBuiltinProviders(db)
  ensureDefaultSchedules(db)
  const cangStore = createCangStore(dataDir)
  const puStore = createPuStore(dataDir)
  const recipeStore = createRecipeStore(dataDir)

  return async function handleApi(req, res, url) {
    const method = req.method || 'GET'
    const pathname = url.pathname

    try {
      // ─── 系统文件/文件夹选择器（T04） ───
      if (pathname === '/api/system/pick-path' && method === 'POST') {
        const body = await readJsonBody(req)
        const kind = body?.kind === 'folder' ? 'folder' : 'file'
        return sendJson(res, 200, await pickLocalPath(kind))
      }

      // ─── T02: AI 模型提供商 ───
      if (pathname === '/api/providers' && method === 'GET') {
        return sendJson(res, 200, {
          ok: true,
          providers: listProviders(db, dataDir),
          templates: BUILTIN_PROVIDER_TEMPLATES,
        })
      }
      if (pathname === '/api/providers' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, provider: saveProvider(db, dataDir, body) })
      }
      const provDefaultMatch = /^\/api\/providers\/([^/]+)\/default$/.exec(pathname)
      if (provDefaultMatch && method === 'POST') {
        return sendJson(res, 200, { ok: true, provider: setDefaultProvider(db, dataDir, provDefaultMatch[1]) })
      }
      const provProbeMatch = /^\/api\/providers\/([^/]+)\/probe$/.exec(pathname)
      if (provProbeMatch && method === 'POST') {
        return sendJson(res, 200, { ok: true, ...(await probeProvider(db, dataDir, provProbeMatch[1])) })
      }
      const provDelMatch = /^\/api\/providers\/([^/]+)$/.exec(pathname)
      if (provDelMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...deleteProvider(db, dataDir, provDelMatch[1]) })
      }

      // ─── T03: 玄学底座与八字 ───
      if (pathname === '/api/horosa/status' && method === 'GET') {
        return sendJson(res, 200, await checkHorosaEndpoint({ port: horosaPort, dataDir }))
      }
      if (pathname === '/api/horosa/start' && method === 'POST') {
        return sendJson(res, 200, await startHorosaServe({ dataDir, port: horosaPort }))
      }
      if (pathname === '/api/bazi' && method === 'GET') {
        return sendJson(res, 200, { ok: true, ...readBaziSnapshot(dataDir) })
      }
      if (pathname === '/api/bazi/cities' && method === 'GET') {
        const q = url.searchParams.get('q') || ''
        return sendJson(res, 200, { ok: true, cities: searchCities(q) })
      }
      if (pathname === '/api/bazi/cast' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, await castOrSaveBazi(dataDir, body, { horosaPort, autoStart: autoStartHorosa }))
      }
      if (pathname === '/api/bazi/recast' && method === 'POST') {
        return sendJson(res, 200, await recastSavedBazi(dataDir, { horosaPort, autoStart: true }))
      }

      // ─── T04: 藏库（永不上 AI） ───
      if (pathname === '/api/cang' && method === 'GET') {
        return sendJson(res, 200, { ok: true, entries: cangStore.list() })
      }
      if (pathname === '/api/cang/validate' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, ...cangStore.validatePath(body?.path) })
      }
      if (pathname === '/api/cang' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, entry: cangStore.register(body) })
      }
      const cangActionMatch = /^\/api\/cang\/([^/]+)\/(open|reveal)$/.exec(pathname)
      if (cangActionMatch && method === 'POST') {
        const entry = cangStore.list().find((e) => e.id === cangActionMatch[1])
        if (!entry) return sendJson(res, 404, { ok: false, message: '未找到藏库条目' })
        if (!entry.valid) return sendJson(res, 400, { ok: false, message: entry.reason || '路径已失效' })
        openWithOs(entry.path, cangActionMatch[2] === 'reveal')
        return sendJson(res, 200, { ok: true })
      }
      const cangIdMatch = /^\/api\/cang\/([^/]+)$/.exec(pathname)
      if (cangIdMatch && method === 'PUT') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, entry: cangStore.update(cangIdMatch[1], body) })
      }
      if (cangIdMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...cangStore.remove(cangIdMatch[1]) })
      }

      // ─── T05: 谱管理 ───
      if (pathname === '/api/pu' && method === 'GET') {
        const level = url.searchParams.get('level') || undefined
        const query = url.searchParams.get('q') || undefined
        return sendJson(res, 200, { ok: true, pus: puStore.list({ level, query }), base: puStore.readBase() })
      }
      if (pathname === '/api/pu' && method === 'POST') {
        const body = await readJsonBody(req)
        const pu = puStore.save(body, { confirmed: body?.confirmed === true, source: body?.source || 'manual' })
        return sendJson(res, 200, { ok: true, pu })
      }
      if (pathname === '/api/pu/rebuild-summary' && method === 'POST') {
        const body = await readJsonBody(req)
        const current = String(body?.summary || '')
        const rawBody = String(body?.body || '')
        let candidate = rawBody.replace(/[#*`>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 110) || current
        const provider = getDefaultProviderWithSecret(db, dataDir)
        if (provider && rawBody.trim()) {
          try {
            const resChat = await callProviderChat({
              provider,
              systemPrompt: '用 1-2 句朴实中文概括这段个人谱的核心事实（不超过 90 字）。',
              messages: [{ role: 'user', content: rawBody.slice(0, 2500) }],
              stream: false,
              timeoutMs: 12_000,
              maxTokens: 160,
              sessionId: 'xuanshu-pu-summary',
            })
            if (resChat.text.trim()) candidate = resChat.text.trim()
          } catch { /* 回落确定性摘录 */ }
        }
        return sendJson(res, 200, { ok: true, candidateSummary: candidate })
      }
      const puSlugMatch = /^\/api\/pu\/([^/]+)$/.exec(pathname)
      if (puSlugMatch && method === 'GET') {
        const pu = puStore.read(decodeURIComponent(puSlugMatch[1]))
        if (!pu) return sendJson(res, 404, { ok: false, message: '未找到该谱' })
        return sendJson(res, 200, { ok: true, pu })
      }
      if (puSlugMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...puStore.remove(decodeURIComponent(puSlugMatch[1])) })
      }

      // ─── T07: 扫描目录、事记与底稿 ───
      if (pathname === '/api/scan-dirs' && method === 'GET') {
        return sendJson(res, 200, { ok: true, dirs: listProjects(db) })
      }
      if (pathname === '/api/scan-dirs' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, dir: addProject(db, body) })
      }
      if (pathname === '/api/scan-dirs/scan' && method === 'POST') {
        return sendJson(res, 200, { ok: true, ...scanProjectsIntoShiji(db) })
      }
      const scanIdMatch = /^\/api\/scan-dirs\/([^/]+)$/.exec(pathname)
      if (scanIdMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...removeProject(db, scanIdMatch[1]) })
      }
      if (pathname === '/api/shiji' && method === 'GET') {
        return sendJson(res, 200, { ok: true, entries: listShiji(db) })
      }
      const shijiRestoreMatch = /^\/api\/shiji\/([^/]+)\/restore$/.exec(pathname)
      if (shijiRestoreMatch && method === 'POST') {
        return sendJson(res, 200, { ok: true, ...restoreShiji(db, shijiRestoreMatch[1]) })
      }
      const shijiIdMatch = /^\/api\/shiji\/([^/]+)$/.exec(pathname)
      if (shijiIdMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...deleteShiji(db, shijiIdMatch[1]) })
      }
      if (pathname === '/api/digao' && method === 'GET') {
        return sendJson(res, 200, { ok: true, ...readDigao(dataDir) })
      }
      if (pathname === '/api/digao/refresh' && method === 'POST') {
        const result = await refreshDigao({ db, dataDir, puStore, recipeList: recipeStore.list(), useAi: true })
        return sendJson(res, 200, { ok: true, ...result })
      }

      // ─── T08: 临时挂载 ───
      if (pathname === '/api/mounts' && method === 'GET') {
        const items = listAvailableMounts({ db, recipeStore, cangStore }).map(({ assembledText: _omit, ...rest }) => rest)
        return sendJson(res, 200, { ok: true, budget: 8000, mounts: items })
      }

      // ─── T06: 问事会话与 SSE 流式对话 ───
      if (pathname === '/api/consult/sessions' && method === 'GET') {
        const q = url.searchParams.get('q') || ''
        return sendJson(res, 200, { ok: true, sessions: listSessions(db, q) })
      }
      if (pathname === '/api/consult/sessions' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, session: createSession(db, body) })
      }
      const sessChatMatch = /^\/api\/consult\/sessions\/([^/]+)\/chat$/.exec(pathname)
      if (sessChatMatch && method === 'POST') {
        const sessionId = sessChatMatch[1]
        const session = getSessionDetail(db, sessionId)
        if (!session) return sendJson(res, 404, { ok: false, message: '会话不存在' })
        const body = await readJsonBody(req)
        const prompt = String(body?.content || '').trim()
        if (!prompt) return sendJson(res, 400, { ok: false, message: '请输入问题内容' })

        const checkedPus = Array.isArray(body?.checkedPus) ? body.checkedPus : session.checkedPus
        const mountedIds = Array.isArray(body?.mountedIds) ? body.mountedIds : session.mountedIds
        const nextTitle = session.messages.length === 0 ? (prompt.length > 22 ? `${prompt.slice(0, 22)}…` : prompt) : undefined
        updateSessionSelections(db, sessionId, { checkedPus, mountedIds, title: nextTitle })

        // 校验物理边界：拒绝任何挂载指向藏库
        for (const id of mountedIds) {
          if (String(id).toLowerCase().includes('cang')) {
            return sendJson(res, 403, { ok: false, message: '藏库永不进入 AI 上下文。' })
          }
        }

        appendMessage(db, { sessionId, role: 'user', content: prompt })

        const provider = getDefaultProviderWithSecret(db, dataDir)
        const { systemPrompt, snapshot } = buildTurnContext({
          db,
          dataDir,
          puStore,
          recipeStore,
          cangStore,
          checkedPus,
          mountedIds,
          includeMounts: true,
        })

        // SSE 流式返回
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        })
        const sendEvent = (event, data) => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        }
        sendEvent('context', snapshot)

        if (!provider) {
          const fallbackText = '尚未配置 AI 模型，无法生成回复。请前往「设置 → AI 模型」添加至少一个模型提供商后再试。'
          const msgId = appendMessage(db, { sessionId, role: 'assistant', content: fallbackText, status: 'error', contextSnapshot: snapshot })
          sendEvent('delta', { text: fallbackText })
          sendEvent('done', { messageId: msgId, error: 'NO_PROVIDER' })
          res.end()
          return
        }

        const history = getSessionDetail(db, sessionId)
          .messages.slice(-10)
          .map((m) => ({ role: m.role, content: m.content }))
        const ctrl = new AbortController()
        req.on('close', () => ctrl.abort())

        let fullText = ''
        try {
          await callProviderChat({
            provider,
            systemPrompt,
            messages: history,
            stream: true,
            signal: ctrl.signal,
            sessionId,
            onDelta: (chunk) => {
              fullText += chunk
              sendEvent('delta', { text: chunk })
            },
          })
          const msgId = appendMessage(db, {
            sessionId,
            role: 'assistant',
            content: fullText || '（模型未返回正文）',
            contextSnapshot: snapshot,
          })
          sendEvent('done', { messageId: msgId })
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          const saved = appendMessage(db, {
            sessionId,
            role: 'assistant',
            content: fullText ? `${fullText}\n\n（生成中断：${msg}）` : `生成失败：${msg}`,
            status: 'error',
            contextSnapshot: snapshot,
          })
          sendEvent('error', { message: msg, messageId: saved })
        }
        res.end()
        return
      }
      const sessBestOfMatch = /^\/api\/consult\/sessions\/([^/]+)\/bestof$/.exec(pathname)
      if (sessBestOfMatch && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await runBestOfRound({
          db,
          dataDir,
          puStore,
          recipeStore,
          cangStore,
          sessionId: sessBestOfMatch[1],
          prompt: String(body?.content || '').trim(),
          laneCount: body?.laneCount || 2,
          checkedPus: body?.checkedPus || [],
          mountedIds: body?.mountedIds || [],
        })
        return sendJson(res, 200, { ok: true, ...result })
      }
      const bestOfDecideMatch = /^\/api\/bestof\/([^/]+)\/decide$/.exec(pathname)
      if (bestOfDecideMatch && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, decideBestOf(db, bestOfDecideMatch[1], body))
      }
      const approvalMatch = /^\/api\/messages\/([^/]+)\/approval$/.exec(pathname)
      if (approvalMatch && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, approval: resolveMessageApproval(db, approvalMatch[1], body?.decision) })
      }
      const sessSedimentPlanMatch = /^\/api\/consult\/sessions\/([^/]+)\/sediment\/plan$/.exec(pathname)
      if (sessSedimentPlanMatch && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, ...(await planSediment({ db, dataDir, puStore, sessionId: sessSedimentPlanMatch[1], targetSlug: body?.targetSlug })) })
      }
      const sedCommitMatch = /^\/api\/sediment\/([^/]+)\/commit$/.exec(pathname)
      if (sedCommitMatch && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, commitSediment({ db, puStore, draftId: sedCommitMatch[1], confirmed: body?.confirmed === true }))
      }
      const sessIdMatch = /^\/api\/consult\/sessions\/([^/]+)$/.exec(pathname)
      if (sessIdMatch && method === 'GET') {
        const detail = getSessionDetail(db, sessIdMatch[1])
        if (!detail) return sendJson(res, 404, { ok: false, message: '会话不存在' })
        return sendJson(res, 200, { ok: true, session: detail })
      }
      if (sessIdMatch && method === 'PATCH') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, session: updateSessionSelections(db, sessIdMatch[1], body) })
      }
      if (sessIdMatch && method === 'DELETE') {
        return sendJson(res, 200, { ok: true, ...deleteSession(db, sessIdMatch[1]) })
      }

      // ─── T11: 主动触达与定时任务 ───
      if (pathname === '/api/touch' && method === 'GET') {
        return sendJson(res, 200, { ok: true, entries: listTouchEntries(db) })
      }
      if (pathname === '/api/touch/generate' && method === 'POST') {
        const body = await readJsonBody(req)
        const kind = body?.kind === 'wansheng' ? 'wansheng' : 'rikke'
        const targetDate = String(body?.date || new Date().toISOString().slice(0, 10))
        const entry = await generateTouchEntry({ db, dataDir, kind, targetDate, isCatchup: false, aiEnabled: body?.aiEnabled !== false })
        return sendJson(res, 200, { ok: true, entry })
      }
      const touchReadMatch = /^\/api\/touch\/([^/]+)\/read$/.exec(pathname)
      if (touchReadMatch && method === 'POST') {
        return sendJson(res, 200, markTouchRead(db, touchReadMatch[1]))
      }
      if (pathname === '/api/schedules' && method === 'GET') {
        return sendJson(res, 200, { ok: true, schedules: listSchedules(db) })
      }
      const schMatch = /^\/api\/schedules\/([^/]+)$/.exec(pathname)
      if (schMatch && method === 'PATCH') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, schedule: updateSchedule(db, schMatch[1], body) })
      }

      // ─── T13: 工坊 · 配方 ───
      if (pathname === '/api/recipes' && method === 'GET') {
        return sendJson(res, 200, { ok: true, recipes: recipeStore.list() })
      }
      if (pathname === '/api/recipes' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, recipe: recipeStore.saveDraft(body) })
      }
      const recExportMatch = /^\/api\/recipes\/([^/]+)\/export$/.exec(pathname)
      if (recExportMatch && method === 'POST') {
        return sendJson(res, 200, { ok: true, recipe: recipeStore.exportRecipe(recExportMatch[1]) })
      }

      // ─── T12: 数据统计与一键备份 ───
      if (pathname === '/api/data/overview' && method === 'GET') {
        return sendJson(res, 200, { ok: true, ...getDataOverview(dataDir) })
      }
      if (pathname === '/api/data/backup' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, backupDataDir({ dataDir, targetDir: body?.targetDir }))
      }

      return sendJson(res, 404, { ok: false, error: 'NOT_FOUND', message: `未找到接口：${method} ${pathname}` })
    } catch (error) {
      return sendJson(res, 400, {
        ok: false,
        error: 'BAD_REQUEST',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }
}
