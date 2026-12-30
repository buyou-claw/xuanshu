import type {
  HecanRunResponse,
  SuijiEntry,
  SynastryCompareResult,
  SynastryMissingProfile,
  SynastrySnapshot,
} from '../types/domain'

/**
 * 玄枢 v2 前端 API 客户端（REST + SSE）。
 */
async function requestJson<T = any>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.message || `请求失败（HTTP ${res.status}）`)
  }
  return data as T
}

export const api = {
  health: () => requestJson('/api/health'),
  pickPath: (kind: 'file' | 'folder') =>
    requestJson<{ ok: boolean; path?: string; cancelled?: boolean; message?: string }>('/api/system/pick-path', {
      method: 'POST',
      body: JSON.stringify({ kind }),
    }),

  // T02 AI 模型
  listProviders: () => requestJson<{ providers: any[] }>('/api/providers'),
  saveProvider: (payload: any) =>
    requestJson<{ provider: any }>('/api/providers', { method: 'POST', body: JSON.stringify(payload) }),
  setDefaultProvider: (id: string) =>
    requestJson<{ provider: any }>(`/api/providers/${encodeURIComponent(id)}/default`, { method: 'POST' }),
  probeProvider: (id: string) =>
    requestJson<{ provider: any; ok: boolean; detail: string; latencyMs: number }>(
      `/api/providers/${encodeURIComponent(id)}/probe`,
      { method: 'POST' },
    ),
  deleteProvider: (id: string) =>
    requestJson(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // T03 底座与八字
  horosaStatus: () => requestJson('/api/horosa/status'),
  getHorosaTools: () => requestJson('/api/horosa/tools'),
  startHorosa: () => requestJson('/api/horosa/start', { method: 'POST' }),
  getBazi: () => requestJson('/api/bazi'),
  listBaziProfiles: () => requestJson<{ activeId: string | null; profiles: any[] }>('/api/bazi/profiles'),
  switchBaziProfile: (id: string) =>
    requestJson('/api/bazi/profiles/switch', { method: 'POST', body: JSON.stringify({ id }) }),
  deleteBaziProfile: (id: string) =>
    requestJson(`/api/bazi/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listCities: (q = '') =>
    requestJson<{ cities: Array<{ label: string; longitude: number; latitude: number; timezone: string }> }>(
      `/api/bazi/cities${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  castBazi: (payload: any) =>
    requestJson('/api/bazi/cast', { method: 'POST', body: JSON.stringify(payload) }),
  recastBazi: (profileId?: string) =>
    requestJson('/api/bazi/recast', { method: 'POST', body: JSON.stringify(profileId ? { profileId } : {}) }),
  compareBaziProfiles: async (
    profileIds: string[],
    opts?: { useHorosa?: boolean },
  ): Promise<SynastryCompareResult> => {
    const res = await fetch('/api/bazi/compare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ profileIds, useHorosa: opts?.useHorosa ?? true }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        error: String(data?.error || `HTTP_${res.status}`),
        missing: Array.isArray(data?.missing) ? (data.missing as SynastryMissingProfile[]) : undefined,
        message: String(data?.message || `合盘对照失败（HTTP ${res.status}）`),
      }
    }
    return data as SynastryCompareResult
  },
  createSynastryConsult: async (payload: {
    profileIds: string[]
    useHorosa?: boolean
    title?: string
    checkedPus?: string[]
  }): Promise<
    | { ok: true; session: any; synastry: SynastrySnapshot }
    | { ok: false; error: string; missing?: SynastryMissingProfile[]; message: string }
  > => {
    const res = await fetch('/api/bazi/compare/consult', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        error: String(data?.error || `HTTP_${res.status}`),
        missing: Array.isArray(data?.missing) ? (data.missing as SynastryMissingProfile[]) : undefined,
        message: String(data?.message || `创建合盘问事失败（HTTP ${res.status}）`),
      }
    }
    return data
  },

  // T04 藏库
  listCang: () => requestJson<{ entries: any[] }>('/api/cang'),
  validateCang: (path: string) =>
    requestJson<{ valid: boolean; path: string; kind?: string; reason?: string }>('/api/cang/validate', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),
  registerCang: (payload: any) =>
    requestJson<{ entry: any }>('/api/cang', { method: 'POST', body: JSON.stringify(payload) }),
  updateCang: (id: string, payload: any) =>
    requestJson<{ entry: any }>(`/api/cang/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  removeCang: (id: string) =>
    requestJson(`/api/cang/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  openCang: (id: string, reveal = false) =>
    requestJson(`/api/cang/${encodeURIComponent(id)}/${reveal ? 'reveal' : 'open'}`, { method: 'POST' }),

  // T05 谱
  listPus: () => requestJson<{ pus: any[]; base: any }>('/api/pu'),
  generatePuPreview: (payload: { title: string; rawInput: string }, signal?: AbortSignal) =>
    requestJson<{ title: string; summary: string; body: string; aiUsed: boolean }>('/api/pu/generate-preview', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  savePu: (payload: any) =>
    requestJson<{ pu: any }>('/api/pu', { method: 'POST', body: JSON.stringify({ ...payload, confirmed: true }) }),
  deletePu: (slug: string) =>
    requestJson(`/api/pu/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  rebuildPuSummary: (payload: { summary: string; body: string }) =>
    requestJson<{ candidateSummary: string }>('/api/pu/rebuild-summary', { method: 'POST', body: JSON.stringify(payload) }),

  // T07 扫描、事记与底稿
  listScanDirs: () => requestJson<{ dirs: any[] }>('/api/scan-dirs'),
  getExcludeRules: () => requestJson<{ rules: string }>('/api/scan-dirs/exclude'),
  saveExcludeRules: (rules: string) =>
    requestJson<{ rules: string }>('/api/scan-dirs/exclude', { method: 'PUT', body: JSON.stringify({ rules }) }),
  addScanDir: (name: string, path: string) =>
    requestJson<{ dir: any }>('/api/scan-dirs', { method: 'POST', body: JSON.stringify({ name, path }) }),
  removeScanDir: (id: string) =>
    requestJson(`/api/scan-dirs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  triggerScan: () => requestJson<{ scannedCount: number; entries: any[] }>('/api/scan-dirs/scan', { method: 'POST' }),
  listShiji: () => requestJson<{ entries: any[] }>('/api/shiji'),
  deleteShiji: (id: string) => requestJson(`/api/shiji/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  restoreShiji: (id: string) => requestJson(`/api/shiji/${encodeURIComponent(id)}/restore`, { method: 'POST' }),
  getDigao: () => requestJson('/api/digao'),
  refreshDigao: () => requestJson('/api/digao/refresh', { method: 'POST' }),

  // v1.1 T05 随记（只读，与事记/谱/底稿独立）
  fetchSuiji: (params?: {
    profileId?: string
    from?: string
    to?: string
    tag?: string
    q?: string
    limit?: number
  }) => {
    const qs = new URLSearchParams()
    if (params?.profileId) qs.set('profileId', params.profileId)
    if (params?.from) qs.set('from', params.from)
    if (params?.to) qs.set('to', params.to)
    if (params?.tag) qs.set('tag', params.tag)
    if (params?.q) qs.set('q', params.q)
    if (params?.limit !== undefined) qs.set('limit', String(params.limit))
    const suffix = qs.toString()
    return requestJson<{ ok: true; profileId: string; entries: SuijiEntry[] }>(
      `/api/suiji${suffix ? `?${suffix}` : ''}`,
    )
  },

  // T08 挂载
  listMounts: () => requestJson<{ budget: number; mounts: any[] }>('/api/mounts'),

  // T06 问事与 SSE
  listSessions: (q = '') =>
    requestJson<{ sessions: any[] }>(`/api/consult/sessions${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getSession: (id: string) =>
    requestJson<{ session: any }>(`/api/consult/sessions/${encodeURIComponent(id)}`),
  createSession: (payload: any = {}) =>
    requestJson<{ session: any }>('/api/consult/sessions', { method: 'POST', body: JSON.stringify(payload) }),
  updateSession: (id: string, payload: any) =>
    requestJson<{ session: any }>(`/api/consult/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteSession: (id: string) =>
    requestJson(`/api/consult/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  async streamChat(
    sessionId: string,
    payload: { content: string; checkedPus?: string[]; mountedIds?: string[]; autoTools?: boolean },
    handlers: {
      onContext?: (snap: any) => void
      onReasoning?: (info: { chars?: number }) => void
      onTool?: (evt: { phase?: 'start' | 'result'; card: any }) => void
      onDelta?: (text: string) => void
      onDone?: (info: any) => void
      onError?: (msg: string) => void
    },
    signal?: AbortSignal,
  ) {
    const res = await fetch(`/api/consult/sessions/${encodeURIComponent(sessionId)}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      throw new Error(err?.message || `HTTP ${res.status}`)
    }
    const reader = res.body?.getReader()
    if (!reader) return
    const decoder = new TextDecoder()
    let buffer = ''
    let currentEvent = 'message'
    const flushLines = (lines: string[]) => {
      for (const line of lines) {
        if (line === '') {
          currentEvent = 'message'
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          const raw = line.slice(5).trim()
          if (!raw) continue
          try {
            const data = JSON.parse(raw)
            if (currentEvent === 'context') handlers.onContext?.(data)
            else if (currentEvent === 'reasoning') handlers.onReasoning?.(data)
            else if (currentEvent === 'tool') handlers.onTool?.(data)
            else if (currentEvent === 'delta') handlers.onDelta?.(data.text || '')
            else if (currentEvent === 'done') handlers.onDone?.(data)
            else if (currentEvent === 'error') handlers.onError?.(data.message || '生成出错')
          } catch { /* ignore malformed chunk */ }
        }
      }
    }
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      flushLines(lines)
    }
    buffer += decoder.decode()
    if (buffer.trim()) flushLines(buffer.split(/\r?\n/))
  },
  runHecan: async (
    sessionId: string,
    payload: {
      query: string
      tools?: string[]
      maxTools?: number
      profileId?: string
      checkedPus?: string[]
      mountedIds?: string[]
    },
    signal?: AbortSignal,
  ): Promise<HecanRunResponse> => {
    const res = await fetch(`/api/consult/sessions/${encodeURIComponent(sessionId)}/hecan`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    })
    const data = await res.json().catch(() => ({}))
    // 底座离线（503）会返回完整的诚实 hecan 卡片并已落盘，交由前端渲染而非抛错丢弃
    if (res.status === 503 && data?.status === 'offline' && data?.hecan) {
      return data as HecanRunResponse
    }
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.message || data?.error || `多技法合参失败（HTTP ${res.status}）`)
    }
    return data as HecanRunResponse
  },
  runBestOf: (
    sessionId: string,
    payload: { content: string; laneCount: number; checkedPus?: string[]; mountedIds?: string[] },
    signal?: AbortSignal,
  ) =>
    requestJson(`/api/consult/sessions/${encodeURIComponent(sessionId)}/bestof`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  decideBestOf: (runId: string, payload: { action: 'adopt' | 'merge' | 'reject'; candidateId?: string }) =>
    requestJson(`/api/bestof/${encodeURIComponent(runId)}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  resolveApproval: (messageId: string, decision: 'allowed_once' | 'denied') =>
    requestJson(`/api/messages/${encodeURIComponent(messageId)}/approval`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    }),
  planSediment: (sessionId: string, targetSlug: string, signal?: AbortSignal) =>
    requestJson(`/api/consult/sessions/${encodeURIComponent(sessionId)}/sediment/plan`, {
      method: 'POST',
      body: JSON.stringify({ targetSlug }),
      signal,
    }),
  commitSediment: (draftId: string) =>
    requestJson(`/api/sediment/${encodeURIComponent(draftId)}/commit`, {
      method: 'POST',
      body: JSON.stringify({ confirmed: true }),
    }),

  // T11 触达与定时
  listTouch: () => requestJson<{ entries: any[] }>('/api/touch'),
  generateTouch: (kind: 'rikke' | 'wansheng', date?: string) =>
    requestJson<{ entry: any }>('/api/touch/generate', { method: 'POST', body: JSON.stringify({ kind, date }) }),
  markTouchRead: (id: string) =>
    requestJson(`/api/touch/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  testNotify: () =>
    requestJson<{ ok: boolean; delivered: boolean; channel: string; reason?: string }>('/api/touch/test-notify', { method: 'POST', body: JSON.stringify({}) }),
  listSchedules: () => requestJson<{ schedules: any[] }>('/api/schedules'),
  updateSchedule: (id: string, patch: any) =>
    requestJson(`/api/schedules/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  // T13 配方
  listRecipes: () => requestJson<{ recipes: any[] }>('/api/recipes'),
  saveRecipe: (recipe: any) =>
    requestJson<{ recipe: any }>('/api/recipes', { method: 'POST', body: JSON.stringify(recipe) }),
  chatRecipe: (id: string, content: string) =>
    requestJson<{ recipe: any }>(`/api/recipes/${encodeURIComponent(id)}/chat`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  exportRecipe: (id: string) =>
    requestJson<{ recipe: any }>(`/api/recipes/${encodeURIComponent(id)}/export`, { method: 'POST' }),

  // T12 数据统计与备份
  dataOverview: () => requestJson<{ dataDir: string; totalLabel: string; categories: any[] }>('/api/data/overview'),
  backupData: (targetDir: string) =>
    requestJson<{ backupRoot: string; copiedCount: number; shaFile: string; truncated?: boolean }>('/api/data/backup', {
      method: 'POST',
      body: JSON.stringify({ targetDir }),
    }),
}
