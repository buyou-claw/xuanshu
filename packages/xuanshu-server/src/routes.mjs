/**
 * 玄枢 v2 REST + SSE API 路由（覆盖 T02–T13 全部最小可行接口）。
 */
import { spawn } from 'node:child_process'
import {
  addProject,
  appendMessage,
  BUILTIN_PROVIDER_TEMPLATES,
  backupDataDir,
  buildLlmHistory,
  buildSynastryComparison,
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
  DEFAULT_MOUNT_BUDGET,
  deleteBaziProfile,
  deleteProvider,
  deleteSession,
  deleteShiji,
  ensureBuiltinProviders,
  ensureDefaultSchedules,
  generateTouchEntry,
  getDataOverview,
  getDefaultProviderWithSecret,
  getExcludeRules,
  getSessionDetail,
  listAvailableMounts,
  listBaziProfiles,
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
  sendDesktopNotification,
  setDefaultProvider,
  setExcludeRules,
  startHorosaServe,
  switchActiveBaziProfile,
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

export function createApiRouter({ db, dataDir, horosaPort, autoStartHorosa = false, notify = {} }) {
  ensureBuiltinProviders(db)
  ensureDefaultSchedules(db)
  const cangStore = createCangStore(dataDir)
  const puStore = createPuStore(dataDir)
  const recipeStore = createRecipeStore(dataDir)

  const validateMountedIds = (mountedIds) => {
    const availableMounts = listAvailableMounts({ db, recipeStore, cangStore })
    const mountById = new Map(availableMounts.map((m) => [m.id, m]))
    for (const id of mountedIds) {
      const rawId = String(id)
      const lowerId = rawId.toLowerCase()
      if (lowerId.startsWith('cang-') || lowerId.includes('credential') || lowerId.includes('.dsh')) {
        return { ok: false, message: '藏库、凭据与外部宿主目录永不进入 AI 上下文。' }
      }
      const found = mountById.get(rawId)
      if (!found) {
        return { ok: false, message: `拒绝挂载未登记项：${id}` }
      }
      if (cangStore.isBlockedForAi(found.path)) {
        return { ok: false, message: '该路径与藏库重叠，拒绝进入 AI 上下文。' }
      }
    }
    return { ok: true }
  }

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
        return sendJson(res, 200, { ok: true, ...readBaziSnapshot(dataDir), ...listBaziProfiles(dataDir) })
      }
      if (pathname === '/api/bazi/profiles' && method === 'GET') {
        return sendJson(res, 200, { ok: true, ...listBaziProfiles(dataDir) })
      }
      if (pathname === '/api/bazi/profiles/switch' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, switchActiveBaziProfile(dataDir, body?.id))
      }
      const baziProfDelMatch = /^\/api\/bazi\/profiles\/([^/]+)$/.exec(pathname)
      if (baziProfDelMatch && method === 'DELETE') {
        return sendJson(res, 200, deleteBaziProfile(dataDir, decodeURIComponent(baziProfDelMatch[1])))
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
        const body = await readJsonBody(req).catch(() => ({}))
        return sendJson(res, 200, await recastSavedBazi(dataDir, { profileId: body?.profileId, horosaPort, autoStart: true }))
      }
      if (pathname === '/api/bazi/compare' && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await buildSynastryComparison(dataDir, body?.profileIds, {
          horosaPort,
          useHorosa: body?.useHorosa !== false,
        })
        return sendJson(res, result.ok ? 200 : 400, result)
      }
      if (pathname === '/api/bazi/compare/consult' && method === 'POST') {
        const body = await readJsonBody(req)
        const result = await buildSynastryComparison(dataDir, body?.profileIds, {
          horosaPort,
          useHorosa: body?.useHorosa !== false,
        })
        if (!result.ok) {
          return sendJson(res, 400, result)
        }
        const checkedPus = Array.isArray(body?.checkedPus) ? body.checkedPus : []
        const session = createSession(db, {
          title: body?.title,
          checkedPus,
          mountedIds: [],
          synastry: result.synastry,
        })
        return sendJson(res, 200, { ok: true, session, synastry: result.synastry })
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
        const pu = puStore.save(body, {
          confirmed: body?.confirmed === true,
          source: body?.source === 'sediment' ? 'sediment' : (body?.source === 'manual' ? 'manual' : undefined),
        })
        return sendJson(res, 200, { ok: true, pu })
      }
      if (pathname === '/api/pu/generate-preview' && method === 'POST') {
        const body = await readJsonBody(req)
        const title = String(body?.title || '新建个人专题谱').trim()
        const rawInput = String(body?.rawInput || '').trim()
        let summary = rawInput ? `提炼自你的素材：${rawInput.slice(0, 56)}${rawInput.length > 56 ? '…' : ''}` : '围绕该主题的关键偏好、约束与阶段观察。'
        let markdown = `## 核心脉络\n\n${rawInput || '- 在此补充你长期稳定的偏好与事实依据。'}\n\n## 适用边界\n\n- 仅作为问事背景信息提供给 AI 参考，不含执行动作。`
        let aiUsed = false
        const ctrl = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ctrl.abort() })
        const provider = getDefaultProviderWithSecret(db, dataDir)
        if (provider && rawInput) {
          try {
            const resChat = await callProviderChat({
              provider,
              systemPrompt: '你是个人谱整理助手。请把用户的原始自述整理为 JSON：{"summary":"不超过70字的一句概览","body":"简洁分节Markdown正文（不含一级标题、不含寒暄）"}。',
              messages: [{ role: 'user', content: `谱名：${title}\n\n原始素材：\n${rawInput.slice(0, 4000)}` }],
              stream: false,
              jsonMode: provider.protocol !== 'Anthropic 原生',
              timeoutMs: 45_000,
              maxTokens: 3000,
              signal: ctrl.signal,
              sessionId: 'xuanshu-pu-create-preview',
            })
            const m = resChat.text.match(/\{[\s\S]*\}/)
            if (m) {
              const parsed = JSON.parse(m[0])
              if (typeof parsed.summary === 'string' && parsed.summary.trim()) summary = parsed.summary.trim()
              if (typeof parsed.body === 'string' && parsed.body.trim()) markdown = parsed.body.trim()
              aiUsed = true
            }
          } catch { /* 回落确定性整理 */ }
        }
        if (ctrl.signal.aborted || res.writableEnded) return
        return sendJson(res, 200, { ok: true, title, summary, body: markdown, aiUsed })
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
              timeoutMs: 45_000,
              maxTokens: 2048,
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
      if (pathname === '/api/scan-dirs/exclude' && method === 'GET') {
        return sendJson(res, 200, { ok: true, rules: getExcludeRules(db) })
      }
      if (pathname === '/api/scan-dirs/exclude' && method === 'PUT') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, rules: setExcludeRules(db, body?.rules) })
      }
      if (pathname === '/api/scan-dirs' && method === 'GET') {
        return sendJson(res, 200, { ok: true, dirs: listProjects(db) })
      }
      if (pathname === '/api/scan-dirs' && method === 'POST') {
        const body = await readJsonBody(req)
        return sendJson(res, 200, { ok: true, dir: addProject(db, body, { cangStore }) })
      }
      if (pathname === '/api/scan-dirs/scan' && method === 'POST') {
        return sendJson(res, 200, { ok: true, ...scanProjectsIntoShiji(db, { cangStore }) })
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
        return sendJson(res, 200, { ok: true, budget: DEFAULT_MOUNT_BUDGET, mounts: items })
      }

      // ─── T06: 问事会话与 SSE 流式对话 ───
      if (pathname === '/api/consult/sessions' && method === 'GET') {
        const q = url.searchParams.get('q') || ''
        return sendJson(res, 200, { ok: true, sessions: listSessions(db, q) })
      }
      if (pathname === '/api/consult/sessions' && method === 'POST') {
        const body = await readJsonBody(req)
        if (Array.isArray(body?.mountedIds) && body.mountedIds.length > 0) {
          const mountCheck = validateMountedIds(body.mountedIds)
          if (!mountCheck.ok) return sendJson(res, 403, { ok: false, message: mountCheck.message })
        }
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

        // 校验物理边界必须在持久化会话选择之前执行
        const mountCheck = validateMountedIds(mountedIds)
        if (!mountCheck.ok) {
          return sendJson(res, 403, { ok: false, message: mountCheck.message })
        }

        const nextTitle = session.messages.length === 0 ? (prompt.length > 22 ? `${prompt.slice(0, 22)}…` : prompt) : undefined
        updateSessionSelections(db, sessionId, { checkedPus, mountedIds, title: nextTitle })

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
          synastry: session.synastry || null,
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

        const history = buildLlmHistory(getSessionDetail(db, sessionId), 12)
        const ctrl = new AbortController()
        // Node 24: body 已读取完毕后 req 'close' 不再触发，必须监听 res 'close'
        res.on('close', () => { if (!res.writableEnded) ctrl.abort() })

        let fullText = ''
        let reasoningChars = 0
        let lastReasoningEmit = 0
        try {
          const chatRes = await callProviderChat({
            provider,
            systemPrompt,
            messages: history,
            stream: true,
            signal: ctrl.signal,
            timeoutMs: 120_000,
            maxTokens: 8192,
            sessionId,
            onReasoning: (chunk) => {
              if (ctrl.signal.aborted) return
              reasoningChars += chunk.length
              const nowMs = Date.now()
              if (lastReasoningEmit === 0 || nowMs - lastReasoningEmit >= 300) {
                lastReasoningEmit = nowMs
                sendEvent('reasoning', { chars: reasoningChars })
              }
            },
            onDelta: (chunk) => {
              if (ctrl.signal.aborted) return
              fullText += chunk
              sendEvent('delta', { text: chunk })
            },
          })
          if (ctrl.signal.aborted) {
            appendMessage(db, {
              sessionId,
              role: 'assistant',
              content: fullText ? `${fullText}\n\n（已停止生成）` : '（已停止生成）',
              status: 'error',
              contextSnapshot: snapshot,
            })
            return
          }
          if (!fullText) {
            const emptyErrMsg = chatRes?.finishReason === 'length'
              ? '模型在思考阶段用尽了单次输出上限，未能输出正文。请重试，或将问题拆得更具体一些。'
              : `模型未返回正文内容（结束原因：${chatRes?.finishReason || 'unknown'}）。请稍后重试。`
            const msgId = appendMessage(db, {
              sessionId,
              role: 'assistant',
              content: emptyErrMsg,
              status: 'error',
              contextSnapshot: snapshot,
            })
            sendEvent('error', { message: emptyErrMsg, messageId: msgId })
          } else {
            if (chatRes?.finishReason === 'length') {
              const tail = '\n\n（输出已达单次上限，内容可能未完，可发送「继续」接上。）'
              fullText += tail
              sendEvent('delta', { text: tail })
            }
            const msgId = appendMessage(db, {
              sessionId,
              role: 'assistant',
              content: fullText,
              contextSnapshot: snapshot,
            })
            sendEvent('done', { messageId: msgId, finishReason: chatRes?.finishReason ?? null })
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err)
          if (ctrl.signal.aborted) {
            appendMessage(db, {
              sessionId,
              role: 'assistant',
              content: fullText ? `${fullText}\n\n（已停止生成）` : '（已停止生成）',
              status: 'error',
              contextSnapshot: snapshot,
            })
            return
          }
          const saved = appendMessage(db, {
            sessionId,
            role: 'assistant',
            content: fullText ? `${fullText}\n\n（生成中断：${msg}）` : `生成失败：${msg}`,
            status: 'error',
            contextSnapshot: snapshot,
          })
          sendEvent('error', { message: msg, messageId: saved })
        }
        if (!res.writableEnded) res.end()
        return
      }
      const sessBestOfMatch = /^\/api\/consult\/sessions\/([^/]+)\/bestof$/.exec(pathname)
      if (sessBestOfMatch && method === 'POST') {
        const sessionId = sessBestOfMatch[1]
        const session = getSessionDetail(db, sessionId)
        if (!session) return sendJson(res, 404, { ok: false, message: '会话不存在' })
        const body = await readJsonBody(req)
        const prompt = String(body?.content || '').trim()
        if (!prompt) return sendJson(res, 400, { ok: false, message: '请输入问题内容' })
        const mountedIds = Array.isArray(body?.mountedIds) ? body.mountedIds : session.mountedIds
        const mountCheck = validateMountedIds(mountedIds)
        if (!mountCheck.ok) {
          return sendJson(res, 403, { ok: false, message: mountCheck.message })
        }
        const ctrl = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ctrl.abort() })
        const result = await runBestOfRound({
          db,
          dataDir,
          puStore,
          recipeStore,
          cangStore,
          sessionId,
          prompt,
          laneCount: body?.laneCount || 2,
          checkedPus: Array.isArray(body?.checkedPus) ? body.checkedPus : session.checkedPus,
          mountedIds,
          signal: ctrl.signal,
        })
        if (ctrl.signal.aborted || res.writableEnded) return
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
        const ctrl = new AbortController()
        res.on('close', () => { if (!res.writableEnded) ctrl.abort() })
        const plan = await planSediment({
          db,
          dataDir,
          puStore,
          sessionId: sessSedimentPlanMatch[1],
          targetSlug: body?.targetSlug,
          signal: ctrl.signal,
        })
        if (ctrl.signal.aborted || res.writableEnded) return
        return sendJson(res, 200, { ok: true, ...plan })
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
        if (Array.isArray(body?.mountedIds) && body.mountedIds.length > 0) {
          const mountCheck = validateMountedIds(body.mountedIds)
          if (!mountCheck.ok) return sendJson(res, 403, { ok: false, message: mountCheck.message })
        }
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
        const sch = listSchedules(db).find((s) => s.kind === kind)
        const tz = sch?.timezone || 'Asia/Shanghai'
        const localToday = new Date().toLocaleDateString('sv-SE', { timeZone: tz })
        const targetDate = String(body?.date || localToday)
        const aiEnabled = body?.aiEnabled !== undefined ? body.aiEnabled !== false : Boolean(sch?.aiEnabled)
        const entry = await generateTouchEntry({ db, dataDir, horosaPort, kind, targetDate, isCatchup: false, preserveCatchup: true, aiEnabled, notify })
        return sendJson(res, 200, { ok: true, entry })
      }
      if (pathname === '/api/touch/test-notify' && method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}))
        const result = await sendDesktopNotification({
          title: String(body?.title || '玄枢 · 测试通知'),
          body: String(body?.body || '如果你看到这条提示，说明桌面通知通道已接通。'),
          ...notify,
        })
        return sendJson(res, 200, { ok: true, delivered: result.delivered, channel: result.channel, reason: result.reason })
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
      const recChatMatch = /^\/api\/recipes\/([^/]+)\/chat$/.exec(pathname)
      if (recChatMatch && method === 'POST') {
        const body = await readJsonBody(req)
        const prompt = String(body?.content || '').trim()
        if (!prompt) return sendJson(res, 400, { ok: false, message: '请输入修改或试跑指令' })
        const recipe = recipeStore.list().find((r) => r.id === recChatMatch[1])
        if (!recipe) return sendJson(res, 404, { ok: false, message: '未找到配方草稿' })
        const userMsg = { id: `ru-${Date.now()}`, role: 'user', text: prompt }
        let replyText = `已将「${prompt}」追加到右侧配方文档。确认跑通后可点击右上角导出配方。`
        let nextMd = `${recipe.skillMarkdown.trim()}\n- **补充要求**：${prompt}\n`
        const provider = getDefaultProviderWithSecret(db, dataDir)
        if (provider) {
          try {
            const resChat = await callProviderChat({
              provider,
              systemPrompt: '你是玄枢工作流配方助手。根据用户指令修订 SKILL.md 草稿并给出简短回应，只输出 JSON：{"reply":"不超过80字的回应或试跑说明","skillMarkdown":"修订后的完整 SKILL.md 文本"}。不要做通过/失败裁定，明确交由用户判定。',
              messages: [{ role: 'user', content: `当前配方名：${recipe.name}\n\n当前 SKILL.md：\n${recipe.skillMarkdown}\n\n用户指令：${prompt}` }],
              stream: false,
              jsonMode: provider.protocol !== 'Anthropic 原生',
              timeoutMs: 45_000,
              maxTokens: 4096,
              sessionId: `recipe-${recipe.id}`,
            })
            const m = resChat.text.match(/\{[\s\S]*\}/)
            if (m) {
              const parsed = JSON.parse(m[0])
              if (typeof parsed.reply === 'string' && parsed.reply.trim()) replyText = parsed.reply.trim()
              if (typeof parsed.skillMarkdown === 'string' && parsed.skillMarkdown.trim()) nextMd = parsed.skillMarkdown.trim()
            } else if (resChat.text.trim()) {
              replyText = resChat.text.trim().slice(0, 260)
            }
          } catch (err) {
            replyText = `AI 暂未成功响应（${err instanceof Error ? err.message : String(err)}），已先把要求追加到配方草稿。`
          }
        }
        const asstMsg = { id: `ra-${Date.now() + 1}`, role: 'assistant', text: replyText }
        const updated = recipeStore.saveDraft({
          ...recipe,
          skillMarkdown: nextMd,
          messages: [...(recipe.messages || []), userMsg, asstMsg],
        })
        return sendJson(res, 200, { ok: true, recipe: updated })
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
        try {
          db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
        } catch (err) {
          console.warn(`[xuanshu-server] 备份前 WAL checkpoint 未完成：${err instanceof Error ? err.message : String(err)}`)
        }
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
