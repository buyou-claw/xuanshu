import React, { createContext, useCallback, useContext, useMemo, useState } from 'react'
import {
  MOCK_BAZI,
  MOCK_CANG,
  MOCK_DIGAO_SEGMENTS,
  MOCK_MOUNTS,
  MOCK_PROVIDERS,
  MOCK_PUS,
  MOCK_RECIPES,
  MOCK_SCAN_DIRS,
  MOCK_SCHEDULES,
  MOCK_SESSIONS,
  MOCK_SHIJI,
  MOCK_TOUCH_ENTRIES,
} from '../data/mock-data'
import type {
  BaziSnapshot,
  CangItem,
  ConsultSession,
  DigaoSegment,
  ModelProvider,
  MountItem,
  PrototypeMode,
  PuItem,
  RecipeItem,
  ScanDirectory,
  ScheduleItem,
  SessionDraftState,
  ShijiEntry,
  TouchEntry,
} from '../types/prototype'

export interface OverlayState {
  mingpanOpen: boolean
  baziWizardOpen: boolean
  baziWizardPrefill: boolean
  touchDetailId: string | null
  mountDrawerOpen: boolean
  sedimentSessionId: string | null
  puEditSlug: string | null
  puCreateOpen: boolean
  cangDrawerOpen: boolean
  cangEditId: string | null
}

const DEFAULT_DRAFT: SessionDraftState = {
  draftText: '',
  checkedPus: ['principles'],
  mountedIds: [],
  bestOfEnabled: false,
  bestOfLanes: 2,
  scrollTop: 0,
}

function buildInitialDrafts(sessions: ConsultSession[]): Record<string, SessionDraftState> {
  const map: Record<string, SessionDraftState> = {}
  for (const s of sessions) {
    map[s.id] = {
      draftText: '',
      checkedPus: [...s.defaultPus],
      mountedIds: [...s.defaultMounts],
      bestOfEnabled: s.id === 'sess-bestof-demo',
      bestOfLanes: 3,
      scrollTop: 0,
    }
  }
  return map
}

export interface PrototypeContextValue {
  mode: PrototypeMode
  setMode: (mode: PrototypeMode) => void
  showSwitcher: boolean
  setShowSwitcher: (show: boolean) => void

  bazi: BaziSnapshot
  setBaziEstablished: (next: Partial<BaziSnapshot>) => void
  coldStartSkipped: boolean
  skipColdStart: () => void

  touchEntries: TouchEntry[]
  markTouchRead: (id: string) => void
  regenerateTouch: (id: string) => void

  pus: PuItem[]
  savePu: (item: PuItem) => void
  deletePu: (slug: string) => void
  appendSedimentToPu: (slug: string, addition: string) => void

  digaoSegments: DigaoSegment[]
  digaoRefreshing: boolean
  digaoUpdatedAt: string
  refreshDigao: () => void

  shiji: ShijiEntry[]
  deleteShiji: (id: string) => void
  restoreShiji: (id: string) => void

  mounts: MountItem[]

  sessions: ConsultSession[]
  activeSessionId: string
  setActiveSessionId: (id: string) => void
  createSessionFromPrompt: (promptText: string, opts?: { navigateAfter?: boolean }) => string
  createEmptySession: () => string
  deleteSession: (id: string) => void
  sendMessageInActive: (content: string) => void
  resolveApproval: (sessionId: string, messageId: string, decision: 'allowed_once' | 'denied') => void
  reopenApprovalDemo: () => void
  resolveBestOf: (
    sessionId: string,
    messageId: string,
    action: { type: 'adopt'; candidateId: string } | { type: 'merge' } | { type: 'reject' },
  ) => void
  getDraft: (sessionId: string) => SessionDraftState
  updateDraft: (sessionId: string, patch: Partial<SessionDraftState>) => void

  cang: CangItem[]
  saveCang: (item: CangItem) => void
  removeCang: (id: string) => void

  recipes: RecipeItem[]
  activeRecipeId: string
  setActiveRecipeId: (id: string) => void
  exportRecipe: (id: string) => void
  addRecipeMessage: (id: string, text: string) => void
  createDraftRecipe: (name: string) => string

  providers: ModelProvider[]
  setDefaultProvider: (id: string) => void
  saveProvider: (item: ModelProvider) => void
  probeProvider: (id: string) => void

  schedules: ScheduleItem[]
  updateSchedule: (id: string, patch: Partial<ScheduleItem>) => void

  scanDirs: ScanDirectory[]
  addScanDir: (name: string, path: string) => void
  removeScanDir: (id: string) => void
  excludeRules: string
  setExcludeRules: (rules: string) => void

  overlays: OverlayState
  setOverlays: React.Dispatch<React.SetStateAction<OverlayState>>
  todayDraft: string
  setTodayDraft: (value: string) => void
}

const PrototypeContext = createContext<PrototypeContextValue | null>(null)

export function PrototypeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<PrototypeMode>('normal')
  const [showSwitcher, setShowSwitcher] = useState<boolean>(() => {
    if (import.meta.env.DEV) return true
    if (typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
      return true
    }
    return false
  })

  const [bazi, setBazi] = useState<BaziSnapshot>(MOCK_BAZI)
  const [coldStartSkipped, setColdStartSkipped] = useState(false)
  const [touchEntries, setTouchEntries] = useState<TouchEntry[]>(MOCK_TOUCH_ENTRIES)
  const [pus, setPus] = useState<PuItem[]>(MOCK_PUS)
  const [digaoSegments] = useState<DigaoSegment[]>(MOCK_DIGAO_SEGMENTS)
  const [digaoRefreshing, setDigaoRefreshing] = useState(false)
  const [digaoUpdatedAt, setDigaoUpdatedAt] = useState('2026-12-23 03:30')
  const [shiji, setShiji] = useState<ShijiEntry[]>(MOCK_SHIJI)
  const [mounts, setMounts] = useState<MountItem[]>(MOCK_MOUNTS)

  const [sessions, setSessions] = useState<ConsultSession[]>(MOCK_SESSIONS)
  const [activeSessionId, setActiveSessionId] = useState<string>(MOCK_SESSIONS[0].id)
  const [drafts, setDrafts] = useState<Record<string, SessionDraftState>>(() =>
    buildInitialDrafts(MOCK_SESSIONS),
  )

  const [cang, setCang] = useState<CangItem[]>(MOCK_CANG)
  const [recipes, setRecipes] = useState<RecipeItem[]>(MOCK_RECIPES)
  const [activeRecipeId, setActiveRecipeId] = useState<string>(MOCK_RECIPES[0].id)

  const [providers, setProviders] = useState<ModelProvider[]>(MOCK_PROVIDERS)
  const [schedules, setSchedules] = useState<ScheduleItem[]>(MOCK_SCHEDULES)
  const [scanDirs, setScanDirs] = useState<ScanDirectory[]>(MOCK_SCAN_DIRS)
  const [excludeRules, setExcludeRules] = useState('node_modules\n.git\ndist\n.scratch\n*.log')

  const [todayDraft, setTodayDraft] = useState('')
  const [overlays, setOverlays] = useState<OverlayState>({
    mingpanOpen: false,
    baziWizardOpen: false,
    baziWizardPrefill: false,
    touchDetailId: null,
    mountDrawerOpen: false,
    sedimentSessionId: null,
    puEditSlug: null,
    puCreateOpen: false,
    cangDrawerOpen: false,
    cangEditId: null,
  })

  const setMode = useCallback((next: PrototypeMode) => {
    setModeState(next)
    if (next === 'coldStart') {
      setColdStartSkipped(false)
    } else if (next === 'bestOf') {
      setActiveSessionId('sess-bestof-demo')
    }
  }, [])

  const setBaziEstablished = useCallback((next: Partial<BaziSnapshot>) => {
    setBazi((prev) => ({
      ...prev,
      ...next,
      established: true,
      updatedAt: '刚刚',
    }))
    setColdStartSkipped(false)
    setModeState((prev) => (prev === 'coldStart' ? 'normal' : prev))
  }, [])

  const skipColdStart = useCallback(() => {
    setColdStartSkipped(true)
  }, [])

  const markTouchRead = useCallback((id: string) => {
    setTouchEntries((prev) => prev.map((e) => (e.id === id ? { ...e, unread: false } : e)))
  }, [])

  const regenerateTouch = useCallback((id: string) => {
    setTouchEntries((prev) =>
      prev.map((e) =>
        e.id === id
          ? {
              ...e,
              unread: false,
              isCatchup: false,
              deliveryDetail: '刚才手动重新生成（原型占位）',
              aiNote:
                e.kind === 'rikke'
                  ? '已按最新流日与当前谱重算：今日重点仍是收拢旧账与清晰边界，午后再启动需要反复沟通的事项。'
                  : undefined,
            }
          : e,
      ),
    )
  }, [])

  const savePu = useCallback((item: PuItem) => {
    setPus((prev) => {
      const idx = prev.findIndex((p) => p.slug === item.slug)
      const next = { ...item, updatedAt: '刚刚', charCount: item.body.length + item.summary.length }
      if (idx === -1) return [next, ...prev]
      const copy = [...prev]
      copy[idx] = next
      return copy
    })
  }, [])

  const deletePu = useCallback((slug: string) => {
    setPus((prev) => prev.filter((p) => p.slug !== slug))
  }, [])

  const appendSedimentToPu = useCallback((slug: string, addition: string) => {
    setPus((prev) =>
      prev.map((p) => {
        if (p.slug !== slug) return p
        const nextBody = `${p.body.trim()}\n\n${addition.trim()}`
        return {
          ...p,
          source: '问事沉淀',
          body: nextBody,
          updatedAt: '刚刚',
          charCount: nextBody.length + p.summary.length,
        }
      }),
    )
  }, [])

  const refreshDigao = useCallback(() => {
    setDigaoRefreshing(true)
    window.setTimeout(() => {
      setDigaoRefreshing(false)
      setDigaoUpdatedAt('刚刚更新')
    }, 900)
  }, [])

  const deleteShiji = useCallback((id: string) => {
    setShiji((prev) =>
      prev.map((e) => (e.id === id ? { ...e, deleted: true, deletedAt: '今天' } : e)),
    )
  }, [])

  const restoreShiji = useCallback((id: string) => {
    setShiji((prev) =>
      prev.map((e) => (e.id === id ? { ...e, deleted: false, deletedAt: undefined } : e)),
    )
  }, [])

  const getDraft = useCallback(
    (sessionId: string): SessionDraftState => drafts[sessionId] ?? DEFAULT_DRAFT,
    [drafts],
  )

  const updateDraft = useCallback((sessionId: string, patch: Partial<SessionDraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [sessionId]: { ...(prev[sessionId] ?? DEFAULT_DRAFT), ...patch },
    }))
  }, [])

  const createEmptySession = useCallback(() => {
    const id = `sess-${Date.now()}`
    const created: ConsultSession = {
      id,
      title: '新问事',
      group: '今天',
      updatedAt: '刚刚',
      unread: false,
      defaultPus: ['principles'],
      defaultMounts: [],
      messages: [],
    }
    setSessions((prev) => [created, ...prev])
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...DEFAULT_DRAFT, checkedPus: ['principles'], mountedIds: [] },
    }))
    setActiveSessionId(id)
    return id
  }, [])

  const createSessionFromPrompt = useCallback(
    (promptText: string) => {
      const clean = promptText.trim()
      if (!clean) return createEmptySession()
      const id = `sess-${Date.now()}`
      const shortTitle = clean.length > 22 ? `${clean.slice(0, 22)}…` : clean
      const created: ConsultSession = {
        id,
        title: shortTitle,
        group: '今天',
        updatedAt: '刚刚',
        unread: false,
        defaultPus: ['principles', 'career-2026'],
        defaultMounts: [],
        messages: [
          {
            id: `u-${Date.now()}`,
            role: 'user',
            content: clean,
            createdAt: '刚刚',
          },
          {
            id: `a-${Date.now() + 1}`,
            role: 'assistant',
            createdAt: '刚刚',
            contextSnapshot: {
              baseplateIncluded: bazi.established && mode !== 'coldStart',
              digaoIncluded: true,
              puTitles: ['个人处事原则', '事业与财务现状'],
              mounts: [],
              budgetChars: 8000,
            },
            toolCalls: [
              {
                id: `tc-${Date.now()}`,
                title: '装配本次依据（底座 + 底稿 + 已勾谱）',
                source: '本地上下文装配（演示数据）',
                status: 'done',
                durationMs: 62,
                paramsSummary: '已显式组装系统上下文，不混入你的提问正文',
                resultSummary: '底座与底稿已就绪，随时可在顶部胶囊展开查看。',
              },
            ],
            content: `收到你的问题：**「${clean}」**\n\n（当前为界面原型演示回应，后续将接入真实模型与玄学底座。）\n\n### 初步拆解框架\n\n| 观察点 | 先看什么 | 下一步 |\n| --- | --- | --- |\n| 现实边界 | 退路是否清晰、资源是否足 | 补齐关键约束 |\n| 时间节奏 | 本月是否适合做不可逆决定 | 标注复盘窗口 |\n| 个人偏好 | 是否违背你的长期原则 | 按需勾选或沉淀到谱 |`,
          },
        ],
      }
      setSessions((prev) => [created, ...prev])
      setDrafts((prev) => ({
        ...prev,
        [id]: {
          ...DEFAULT_DRAFT,
          checkedPus: ['principles', 'career-2026'],
          mountedIds: [],
        },
      }))
      setActiveSessionId(id)
      return id
    },
    [bazi.established, createEmptySession, mode],
  )

  const deleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id)
        if (activeSessionId === id) {
          setActiveSessionId(remaining[0]?.id ?? '')
        }
        return remaining
      })
    },
    [activeSessionId],
  )

  const sendMessageInActive = useCallback(
    (content: string) => {
      const clean = content.trim()
      if (!clean) return
      const targetId = activeSessionId || createEmptySession()
      const draft = drafts[targetId] ?? DEFAULT_DRAFT
      const checkedPuTitles = pus
        .filter((p) => draft.checkedPus.includes(p.slug))
        .map((p) => p.title)
      const mountedSnapshots = mounts
        .filter((m) => draft.mountedIds.includes(m.id))
        .map((m) => ({
          name: m.name,
          kind: m.kind,
          keptChars: m.keptChars,
          originalChars: m.totalChars,
        }))

      const stamp = Date.now()
      const userMsgId = `u-${stamp}`
      const asstMsgId = `a-${stamp + 1}`

      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== targetId) return s
          const nextTitle =
            s.messages.length === 0
              ? clean.length > 22
                ? `${clean.slice(0, 22)}…`
                : clean
              : s.title
          return {
            ...s,
            title: nextTitle,
            updatedAt: '刚刚',
            messages: [
              ...s.messages,
              { id: userMsgId, role: 'user', content: clean, createdAt: '刚刚' },
              {
                id: asstMsgId,
                role: 'assistant',
                createdAt: '刚刚',
                contextSnapshot: {
                  baseplateIncluded: bazi.established && mode !== 'coldStart',
                  digaoIncluded: true,
                  puTitles: checkedPuTitles,
                  mounts: mountedSnapshots,
                  budgetChars: 8000,
                },
                ...(draft.bestOfEnabled
                  ? {
                      content: `已发起 **${draft.bestOfLanes} 路多 AI 合参**，以下为并行对比结果（原型演示）。请由你决定采用、合并或否决：`,
                      bestOf: {
                        id: `bo-${stamp}`,
                        judgeMode: '结构化判定' as const,
                        judgeSummary: '判官未携带临时挂载数据。推荐首选结论最清晰、步骤最克制的一路。',
                        recommendedId: `c1-${stamp}`,
                        candidates: Array.from({ length: draft.bestOfLanes }).map((_, idx) => ({
                          id: `c${idx + 1}-${stamp}`,
                          laneLabel: `${['一路 · 稳健', '二路 · 破局', '三路 · 细算', '四路 · 反方'][idx]}视角`,
                          modelName: ['DeepSeek-V3', 'Claude 3.7', 'Qwen-Max', '本地备用'][idx],
                          status: 'done' as const,
                          durationSec: Number((2.2 + idx * 0.7).toFixed(1)),
                          content: `针对「${clean.slice(0, 24)}」的独立建议（第 ${idx + 1} 路）：先列清最关键的一个约束，再做最小可逆尝试，保留两周观察窗口。`,
                        })),
                      },
                    }
                  : {
                      content: `针对你的追问 **「${clean}」**（原型模拟回应）：\n\n已参照底座、底稿${checkedPuTitles.length ? `与「${checkedPuTitles.join(' / ')}」` : ''}${mountedSnapshots.length ? `，并挂载「${mountedSnapshots.map((m) => m.name).join(' / ')}」` : ''}。\n\n- **核心判断**：先确认不可逆成本，再做小范围验证。\n- **可选下一步**：点右上角「沉淀到谱」把本轮结论预览成修改草稿。`,
                    }),
              },
            ],
          }
        }),
      )
      updateDraft(targetId, { draftText: '' })
    },
    [activeSessionId, bazi.established, createEmptySession, drafts, mode, mounts, pus, updateDraft],
  )

  const resolveApproval = useCallback(
    (sessionId: string, messageId: string, decision: 'allowed_once' | 'denied') => {
      setSessions((prev) =>
        prev.map((s) =>
          s.id !== sessionId
            ? s
            : {
                ...s,
                messages: s.messages.map((m) =>
                  m.id === messageId && m.approval
                    ? { ...m, approval: { ...m.approval, decision } }
                    : m,
                ),
              },
        ),
      )
    },
    [],
  )

  const reopenApprovalDemo = useCallback(() => {
    setModeState('normal')
    setActiveSessionId('sess-career-2027')
    setSessions((prev) =>
      prev.map((s) =>
        s.id !== 'sess-career-2027'
          ? s
          : {
              ...s,
              messages: s.messages.map((m) =>
                m.approval ? { ...m, approval: { ...m.approval, decision: 'pending' } } : m,
              ),
            },
      ),
    )
  }, [])

  const resolveBestOf = useCallback(
    (
      sessionId: string,
      messageId: string,
      action: { type: 'adopt'; candidateId: string } | { type: 'merge' } | { type: 'reject' },
    ) => {
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s
          return {
            ...s,
            messages: s.messages.map((m) => {
              if (m.id !== messageId || !m.bestOf) return m
              if (action.type === 'adopt') {
                return {
                  ...m,
                  bestOf: {
                    ...m.bestOf,
                    adoptedId: action.candidateId,
                    mergedContent: undefined,
                    rejected: false,
                  },
                }
              }
              if (action.type === 'merge') {
                const combined =
                  '已由你选择合并各路要点：先锁住底线与本地边界（一路），以当前卡点为索引挑出核心动作（二路），并每周预留固定 20 分钟做低门槛复盘（三路）。'
                return {
                  ...m,
                  bestOf: {
                    ...m.bestOf,
                    adoptedId: undefined,
                    mergedContent: combined,
                    rejected: false,
                  },
                }
              }
              return {
                ...m,
                bestOf: {
                  ...m.bestOf,
                  adoptedId: undefined,
                  mergedContent: undefined,
                  rejected: true,
                },
              }
            }),
          }
        }),
      )
    },
    [],
  )

  const saveCang = useCallback((item: CangItem) => {
    setCang((prev) => {
      const idx = prev.findIndex((c) => c.id === item.id)
      if (idx === -1) return [item, ...prev]
      const copy = [...prev]
      copy[idx] = item
      return copy
    })
  }, [])

  const removeCang = useCallback((id: string) => {
    setCang((prev) => prev.filter((c) => c.id !== id))
  }, [])

  const exportRecipe = useCallback(
    (id: string) => {
      let exported: RecipeItem | undefined
      setRecipes((prev) =>
        prev.map((r) => {
          if (r.id !== id) return r
          exported = { ...r, status: 'exported', updatedAt: '刚刚' }
          return exported
        }),
      )
      window.setTimeout(() => {
        if (!exported) return
        const r = exported
        setMounts((prev) => {
          if (prev.some((m) => m.id === `mnt-${r.id}`)) return prev
          return [
            ...prev,
            {
              id: `mnt-${r.id}`,
              name: r.name,
              kind: '配方',
              path: `~/.xuanshu/skills/${r.id}/SKILL.md`,
              totalChars: r.skillMarkdown.length,
              keptChars: r.skillMarkdown.length,
              budgetShare: r.skillMarkdown.length,
              summary: r.summary,
              layers: [
                {
                  name: '配方步骤与判据',
                  status: 'kept',
                  originalChars: r.skillMarkdown.length,
                  keptChars: r.skillMarkdown.length,
                },
              ],
            },
          ]
        })
      }, 0)
    },
    [],
  )

  const addRecipeMessage = useCallback((id: string, text: string) => {
    setRecipes((prev) =>
      prev.map((r) =>
        r.id !== id
          ? r
          : {
              ...r,
              updatedAt: '刚刚',
              messages: [
                ...r.messages,
                { id: `ru-${Date.now()}`, role: 'user', text },
                {
                  id: `ra-${Date.now() + 1}`,
                  role: 'assistant',
                  text: `已按「${text}」补充到配方草案（原型演示）。请你自行试跑核对，满意后再点「我认为跑通了 → 导出配方」。`,
                },
              ],
              skillMarkdown: `${r.skillMarkdown}\n- **补充要求**：${text}`,
            },
      ),
    )
  }, [])

  const createDraftRecipe = useCallback((name: string) => {
    const id = `rec-${Date.now()}`
    const created: RecipeItem = {
      id,
      name,
      summary: '新建配方草稿，继续对话完善步骤后即可导出并在问事中挂载。',
      stepCount: 3,
      usesMcp: false,
      status: 'draft',
      updatedAt: '刚刚',
      skillMarkdown: `---\nname: ${id}\ndescription: ${name}\n---\n\n# ${name}\n\n1. 明确输入范围与目标。\n2. 按步骤整理关键事实与风险。\n3. 交回人工判定下一步。`,
      messages: [
        { id: `init-${Date.now()}`, role: 'assistant', text: `已创建「${name}」配方草稿。告诉我你希望它先做什么、避开什么，我会实时更新右侧配方内容。` },
      ],
    }
    setRecipes((prev) => [created, ...prev])
    setActiveRecipeId(id)
    return id
  }, [])

  const setDefaultProvider = useCallback((id: string) => {
    setProviders((prev) => prev.map((p) => ({ ...p, isDefault: p.id === id, enabled: p.id === id ? true : p.enabled })))
  }, [])

  const saveProvider = useCallback((item: ModelProvider) => {
    setProviders((prev) => {
      const idx = prev.findIndex((p) => p.id === item.id)
      if (idx === -1) return [...prev, item]
      const copy = [...prev]
      copy[idx] = item
      return copy
    })
  }, [])

  const probeProvider = useCallback((id: string) => {
    setProviders((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p
        const ok = p.keyConfigured || p.protocol === '本地服务'
        return {
          ...p,
          lastProbe: ok
            ? { ok: true, latencyMs: 368, detail: '连通探测通过 · 支持流式响应', at: '刚刚' }
            : { ok: false, detail: '缺少可用密钥，请先完成配置后再试。', at: '刚刚' },
        }
      }),
    )
  }, [])

  const updateSchedule = useCallback((id: string, patch: Partial<ScheduleItem>) => {
    setSchedules((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }, [])

  const addScanDir = useCallback((name: string, path: string) => {
    setScanDirs((prev) => [
      {
        id: `scan-${Date.now()}`,
        name,
        path,
        lastScannedAt: '待扫描',
        projectCount: 0,
        status: 'ready',
      },
      ...prev,
    ])
  }, [])

  const removeScanDir = useCallback((id: string) => {
    setScanDirs((prev) => prev.filter((d) => d.id !== id))
  }, [])

  const value = useMemo<PrototypeContextValue>(
    () => ({
      mode,
      setMode,
      showSwitcher,
      setShowSwitcher,
      bazi,
      setBaziEstablished,
      coldStartSkipped,
      skipColdStart,
      touchEntries,
      markTouchRead,
      regenerateTouch,
      pus,
      savePu,
      deletePu,
      appendSedimentToPu,
      digaoSegments,
      digaoRefreshing,
      digaoUpdatedAt,
      refreshDigao,
      shiji,
      deleteShiji,
      restoreShiji,
      mounts,
      sessions,
      activeSessionId,
      setActiveSessionId,
      createSessionFromPrompt,
      createEmptySession,
      deleteSession,
      sendMessageInActive,
      resolveApproval,
      reopenApprovalDemo,
      resolveBestOf,
      getDraft,
      updateDraft,
      cang,
      saveCang,
      removeCang,
      recipes,
      activeRecipeId,
      setActiveRecipeId,
      exportRecipe,
      addRecipeMessage,
      createDraftRecipe,
      providers,
      setDefaultProvider,
      saveProvider,
      probeProvider,
      schedules,
      updateSchedule,
      scanDirs,
      addScanDir,
      removeScanDir,
      excludeRules,
      setExcludeRules,
      overlays,
      setOverlays,
      todayDraft,
      setTodayDraft,
    }),
    [
      mode,
      setMode,
      showSwitcher,
      bazi,
      setBaziEstablished,
      coldStartSkipped,
      skipColdStart,
      touchEntries,
      markTouchRead,
      regenerateTouch,
      pus,
      savePu,
      deletePu,
      appendSedimentToPu,
      digaoSegments,
      digaoRefreshing,
      digaoUpdatedAt,
      refreshDigao,
      shiji,
      deleteShiji,
      restoreShiji,
      mounts,
      sessions,
      activeSessionId,
      createSessionFromPrompt,
      createEmptySession,
      deleteSession,
      sendMessageInActive,
      resolveApproval,
      reopenApprovalDemo,
      resolveBestOf,
      getDraft,
      updateDraft,
      cang,
      saveCang,
      removeCang,
      recipes,
      activeRecipeId,
      exportRecipe,
      addRecipeMessage,
      createDraftRecipe,
      providers,
      setDefaultProvider,
      saveProvider,
      probeProvider,
      schedules,
      updateSchedule,
      scanDirs,
      addScanDir,
      removeScanDir,
      excludeRules,
      overlays,
      todayDraft,
    ],
  )

  return <PrototypeContext.Provider value={value}>{children}</PrototypeContext.Provider>
}

export function usePrototype() {
  const ctx = useContext(PrototypeContext)
  if (!ctx) throw new Error('usePrototype 必须在 PrototypeProvider 内使用')
  return ctx
}
