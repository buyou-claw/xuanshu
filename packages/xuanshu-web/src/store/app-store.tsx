import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../lib/api'
import { formatLocalTime } from '../lib/format'
import { createSessionStreamRegistry, type SessionStreamRegistry } from '../lib/session-streams'
import type {
  BaziProfileSummary,
  BaziSnapshot,
  CangItem,
  ConsultSession,
  DigaoSegment,
  HecanRunResponse,
  ModelProvider,
  MountItem,
  AppMode,
  PuItem,
  RecipeItem,
  ScanDirectory,
  ScheduleItem,
  SessionDraftState,
  ShijiEntry,
  TouchEntry,
} from '../types/domain'

function hasReadyProvider(list: ModelProvider[]) {
  return list.some((p) => p.enabled && (p.keyConfigured || p.protocol === '本地服务'))
}

export interface OverlayState {
  mingpanOpen: boolean
  baziWizardOpen: boolean
  baziWizardPrefill: boolean
  baziWizardIsNew?: boolean
  touchDetailId: string | null
  mountDrawerOpen: boolean
  sedimentSessionId: string | null
  puEditSlug: string | null
  puCreateOpen: boolean
  cangDrawerOpen: boolean
  cangEditId: string | null
}

export interface HorosaStatusInfo {
  verdict: string
  url: string
  targetVersion: string
  referenceSpec: string
  detail: string
  installed?: {
    ready: boolean
    version: string | null
    runtimeRoot: string
    wheelFound: boolean
    uvxFound: boolean
    detail: string
  }
}

export interface DataOverviewInfo {
  dataDir: string
  totalLabel: string
  categories: Array<{ name: string; sizeLabel: string; countLabel: string; note: string }>
}

const DEFAULT_DRAFT: SessionDraftState = {
  draftText: '',
  checkedPus: [],
  mountedIds: [],
  bestOfEnabled: false,
  bestOfLanes: 2,
  autoTools: true,
  autoToolsTouched: false,
  scrollTop: 0,
}

const EMPTY_BAZI: BaziSnapshot = {
  established: false,
  pillarsReady: false,
  nameLabel: '尚未立盘',
  gender: '男',
  birthDate: '',
  birthTime: '',
  city: '',
  longitude: 0,
  latitude: 0,
  timezone: 'Asia/Shanghai',
  dstApplied: false,
  timeAlg: '真太阳时（经度 + 均时差校正）',
  trueSolarTime: '',
  clockDeltaMinutes: 0,
  pillars: [
    { label: '年柱', stem: '—', branch: '—', tenGod: '待出盘', hiddenStems: '', nayin: '' },
    { label: '月柱', stem: '—', branch: '—', tenGod: '待出盘', hiddenStems: '', nayin: '' },
    { label: '日柱', stem: '—', branch: '—', tenGod: '待出盘', hiddenStems: '', nayin: '' },
    { label: '时柱', stem: '—', branch: '—', tenGod: '待出盘', hiddenStems: '', nayin: '' },
  ],
  dayMaster: '待出盘',
  dayMasterDesc: '填写出生信息并连接玄学底座后即可自动计算四柱与真太阳时。',
  pattern: '—',
  currentDayun: '—',
  currentLiunian: '—',
  updatedAt: '',
}

function mapBaziFromApi(res: any): BaziSnapshot {
  if (!res || res.state !== 'ready' || !res.snapshot) return EMPTY_BAZI
  const s = res.snapshot
  const p = s.pillars
  const meta = s.pillarMeta || {}
  const pillarsReady = Boolean(p?.year && p?.month && p?.day && p?.hour)
  const established = true
  const toPillar = (label: string, text?: string, m?: any) => {
    const t = String(text || '')
    return {
      label,
      stem: t[0] || '—',
      branch: t[1] || '—',
      tenGod: pillarsReady ? (m?.tenGod || '已出盘') : '待出盘',
      hiddenStems: m?.hiddenStems || '',
      nayin: m?.nayin || '',
      nayinPhase: m?.nayinPhase || '',
      xingyun: m?.xingyun || '',
      zizuo: m?.zizuo || '',
      kongwang: m?.kongwang || '',
    }
  }
  let clockDeltaMinutes = 0
  if (s.birth?.time && s.basis?.trueSolar) {
    const cm = /^(\d{2}):(\d{2})/.exec(String(s.birth.time))
    const sm = /(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(s.basis.trueSolar))
    if (cm && sm) {
      const clockMin = Number(cm[1]) * 60 + Number(cm[2])
      const solarMin = Number(sm[1]) * 60 + Number(sm[2]) + Number(sm[3] || 0) / 60
      let diff = Math.round(solarMin - clockMin)
      if (diff > 720) diff -= 1440
      if (diff < -720) diff += 1440
      clockDeltaMinutes = diff
    }
  }
  return {
    established,
    pillarsReady,
    horosaVersion: s.horosa?.version || undefined,
    horosaNote: s.horosa?.note || undefined,
    detail: s.detail || undefined,
    profileId: s.profile?.id || undefined,
    label: s.profile?.label || '本人',
    relation: s.profile?.relation || '本人',
    nameLabel: s.profile?.label ? `${s.profile.label}命盘` : '本人命盘',
    gender: s.birth?.gender === '女' ? '女' : '男',
    birthDate: s.birth?.date || '',
    birthTime: s.birth?.time || '',
    city: s.birth?.place || '自定义坐标',
    longitude: Number(s.birth?.longitude || 0),
    latitude: Number(s.birth?.latitude || 0),
    timezone: s.birth?.zone || 'Asia/Shanghai',
    dstApplied: false,
    timeAlg: s.basis?.timeAlgLabel || '真太阳时（经度 + 均时差校正）',
    trueSolarTime: s.basis?.trueSolar || '尚未计算',
    clockDeltaMinutes,
    dayMaster: pillarsReady ? `${p.day[0]}（日柱 ${p.day}）` : '待出盘',
    dayMasterDesc: pillarsReady
      ? (s.dayMasterDesc || `四柱已由玄学底座${s.horosa?.version ? ` v${s.horosa.version}` : ''}计算并落盘保存（只读）。`)
      : (s.horosa?.note
          ? `出生信息已保存，但尚未完成出盘：${s.horosa.note}`
          : '出生信息已保存；点击「立即出盘」即可自动启动玄学底座并算出四柱与真太阳时。'),
    pattern: pillarsReady ? (s.pattern || '玄学底座已出盘') : '待启动底座出盘',
    currentDayun: s.birth?.place || s.birth?.zone || '—',
    currentLiunian: s.basis?.trueSolar ? `真太阳时 ${s.basis.trueSolar}` : `钟表时 ${s.birth?.time || ''}`,
    updatedAt: s.generatedAt ? formatLocalTime(s.generatedAt) : '',
    pillars: [
      toPillar('年柱', p?.year, meta.year),
      toPillar('月柱', p?.month, meta.month),
      toPillar('日柱', p?.day, meta.day),
      toPillar('时柱', p?.hour, meta.hour),
    ],
  }
}

export interface AppStoreContextValue {
  mode: AppMode
  setMode: (mode: AppMode) => void
  liveConnected: boolean
  notifyChannel: 'desktop-loopback' | 'os-native' | 'off'
  refreshAll: () => Promise<void>

  horosaStatus: HorosaStatusInfo | null
  refreshHorosaStatus: () => Promise<void>
  startHorosa: () => Promise<any>
  dataOverview: DataOverviewInfo | null
  refreshDataOverview: () => Promise<void>

  bazi: BaziSnapshot
  baziProfiles: BaziProfileSummary[]
  activeBaziProfileId: string | null
  setBaziEstablished: (next: Partial<BaziSnapshot> & { timeAlgCode?: number; isNew?: boolean }) => Promise<any>
  recastBazi: (profileId?: string) => Promise<any>
  switchBaziProfile: (profileId: string) => Promise<any>
  deleteBaziProfile: (profileId: string) => Promise<any>
  coldStartSkipped: boolean
  skipColdStart: () => void

  touchEntries: TouchEntry[]
  markTouchRead: (id: string) => void
  regenerateTouch: (id: string) => Promise<void>

  pus: PuItem[]
  savePu: (item: PuItem) => Promise<void>
  deletePu: (slug: string) => Promise<void>
  appendSedimentToPu: (slug: string, addition: string) => void

  digaoSegments: DigaoSegment[]
  digaoRawMd: string
  digaoNote: string
  digaoRefreshing: boolean
  digaoUpdatedAt: string
  refreshDigao: () => Promise<void>

  shiji: ShijiEntry[]
  deleteShiji: (id: string) => Promise<void>
  restoreShiji: (id: string) => Promise<void>

  mounts: MountItem[]
  mountBudget: number
  refreshMounts: () => Promise<void>

  sessions: ConsultSession[]
  activeSessionId: string
  setActiveSessionId: (id: string) => void
  createSessionFromPrompt: (promptText: string) => Promise<string>
  createEmptySession: () => Promise<string>
  registerCreatedSession: (session: any) => void
  deleteSession: (id: string) => Promise<void>
  sendMessageInActive: (content: string) => Promise<void>
  runHecanForSession: (payload: {
    query: string
    tools?: string[]
    maxTools?: number
    profileId?: string
  }) => Promise<HecanRunResponse>
  stopStreaming: (sessionId?: string) => void
  streaming: boolean
  isSessionStreaming: (sessionId: string) => boolean
  resolveApproval: (sessionId: string, messageId: string, decision: 'allowed_once' | 'denied') => Promise<void>
  reopenApprovalDemo: () => void
  resolveBestOf: (
    sessionId: string,
    messageId: string,
    action: { type: 'adopt'; candidateId: string } | { type: 'merge' } | { type: 'reject' },
  ) => Promise<void>
  getDraft: (sessionId: string) => SessionDraftState
  updateDraft: (sessionId: string, patch: Partial<SessionDraftState>) => void

  cang: CangItem[]
  saveCang: (item: CangItem) => Promise<void>
  removeCang: (id: string) => Promise<void>

  recipes: RecipeItem[]
  activeRecipeId: string
  setActiveRecipeId: (id: string) => void
  exportRecipe: (id: string) => Promise<void>
  addRecipeMessage: (id: string, text: string) => Promise<void>
  createDraftRecipe: (name: string) => Promise<string>

  providers: ModelProvider[]
  setDefaultProvider: (id: string) => Promise<void>
  saveProvider: (item: Partial<ModelProvider> & { apiKey?: string; clearKey?: boolean }) => Promise<void>
  deleteProvider: (id: string) => Promise<void>
  probeProvider: (id: string) => Promise<{ ok: boolean; detail: string }>

  schedules: ScheduleItem[]
  updateSchedule: (id: string, patch: Partial<ScheduleItem>) => Promise<void>

  scanDirs: ScanDirectory[]
  addScanDir: (name: string, path: string) => Promise<void>
  removeScanDir: (id: string) => Promise<void>
  triggerScan: () => Promise<number>
  excludeRules: string
  setExcludeRules: (rules: string) => void
  saveExcludeRules: (rules: string) => Promise<void>

  overlays: OverlayState
  setOverlays: React.Dispatch<React.SetStateAction<OverlayState>>
  registerPuEditGuard: (guard: ((proceed: () => void) => boolean) | null) => void
  requestOpenPuEdit: (slug: string, beforeOpen?: () => void) => void
  todayDraft: string
  setTodayDraft: (value: string) => void
}

const AppStoreContext = createContext<AppStoreContextValue | null>(null)

export function AppStoreProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<AppMode>('normal')
  const [liveConnected, setLiveConnected] = useState(false)
  const [notifyChannel, setNotifyChannel] = useState<'desktop-loopback' | 'os-native' | 'off'>('off')
  const [streamingBySession, setStreamingBySession] = useState<Record<string, boolean>>({})
  const streamRegistryRef = useRef<SessionStreamRegistry | null>(null)
  if (!streamRegistryRef.current) streamRegistryRef.current = createSessionStreamRegistry()
  const puEditGuardRef = useRef<((proceed: () => void) => boolean) | null>(null)

  const syncStreamingState = useCallback(() => {
    const active = streamRegistryRef.current?.activeIds() ?? []
    const next: Record<string, boolean> = {}
    for (const id of active) next[id] = true
    setStreamingBySession(next)
  }, [])

  const [horosaStatus, setHorosaStatus] = useState<HorosaStatusInfo | null>(null)
  const [dataOverview, setDataOverview] = useState<DataOverviewInfo | null>(null)

  const [bazi, setBazi] = useState<BaziSnapshot>(EMPTY_BAZI)
  const [baziProfiles, setBaziProfiles] = useState<BaziProfileSummary[]>([])
  const [activeBaziProfileId, setActiveBaziProfileId] = useState<string | null>(null)
  const [coldStartSkipped, setColdStartSkipped] = useState(false)
  const [touchEntries, setTouchEntries] = useState<TouchEntry[]>([])
  const [pus, setPus] = useState<PuItem[]>([])
  const [digaoSegments, setDigaoSegments] = useState<DigaoSegment[]>([])
  const [digaoRawMd, setDigaoRawMd] = useState('# 底稿\n\n点击「刷新底稿」即可按现有谱与事记生成。')
  const [digaoNote, setDigaoNote] = useState('')
  const [digaoRefreshing, setDigaoRefreshing] = useState(false)
  const [digaoUpdatedAt, setDigaoUpdatedAt] = useState('尚未生成')
  const [shiji, setShiji] = useState<ShijiEntry[]>([])
  const [mounts, setMounts] = useState<MountItem[]>([])
  const [mountBudget, setMountBudget] = useState<number>(8000)

  const [sessions, setSessions] = useState<ConsultSession[]>([])
  const [activeSessionId, setActiveSessionIdState] = useState<string>('')
  const activeSessionIdRef = useRef<string>('')
  const [drafts, setDrafts] = useState<Record<string, SessionDraftState>>({})

  const [cang, setCang] = useState<CangItem[]>([])
  const [recipes, setRecipes] = useState<RecipeItem[]>([])
  const [activeRecipeId, setActiveRecipeId] = useState<string>('')

  const [providers, setProviders] = useState<ModelProvider[]>([])
  const [schedules, setSchedules] = useState<ScheduleItem[]>([])
  const [scanDirs, setScanDirs] = useState<ScanDirectory[]>([])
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

  const loadSessionDetail = useCallback(async (id: string) => {
    if (!id) return
    try {
      const { session } = await api.getSession(id)
      setSessions((prev) => {
        const exists = prev.some((s) => s.id === id)
        const next = exists ? prev.map((s) => (s.id === id ? { ...s, ...session } : s)) : [session, ...prev]
        return next
      })
      setDrafts((prev) =>
        prev[id]
          ? prev
          : {
              ...prev,
              [id]: {
                ...DEFAULT_DRAFT,
                checkedPus: session.checkedPus || [],
                mountedIds: session.mountedIds || [],
              },
            },
      )
    } catch {
      /* ignore missing */
    }
  }, [])

  const setActiveSessionId = useCallback(
    (id: string) => {
      activeSessionIdRef.current = id
      setActiveSessionIdState(id)
      if (id) loadSessionDetail(id)
    },
    [loadSessionDetail],
  )

  const refreshHorosaStatus = useCallback(async () => {
    try {
      const status = await api.horosaStatus()
      setHorosaStatus(status)
    } catch {
      /* ignore */
    }
  }, [])

  const startHorosa = useCallback(async () => {
    const res = await api.startHorosa()
    await refreshHorosaStatus()
    return res
  }, [refreshHorosaStatus])

  const refreshDataOverview = useCallback(async () => {
    try {
      const ov = await api.dataOverview()
      setDataOverview(ov)
    } catch {
      /* ignore */
    }
  }, [])

  const refreshMounts = useCallback(async () => {
    try {
      const res = await api.listMounts()
      setMounts(res.mounts || [])
      if (typeof res.budget === 'number' && res.budget > 0) setMountBudget(res.budget)
    } catch {
      /* ignore */
    }
  }, [])

  const refreshAll = useCallback(async () => {
    try {
      const [
        healthRes,
        provRes,
        baziRes,
        horosaRes,
        cangRes,
        puRes,
        digaoRes,
        shijiRes,
        scanRes,
        excludeRes,
        mountRes,
        sessRes,
        touchRes,
        schRes,
        recRes,
        dataRes,
      ] = await Promise.all([
        api.health(),
        api.listProviders(),
        api.getBazi(),
        api.horosaStatus(),
        api.listCang(),
        api.listPus(),
        api.getDigao(),
        api.listShiji(),
        api.listScanDirs(),
        api.getExcludeRules(),
        api.listMounts(),
        api.listSessions(),
        api.listTouch(),
        api.listSchedules(),
        api.listRecipes(),
        api.dataOverview(),
      ])

      setLiveConnected(true)
      if (healthRes?.notifyChannel) setNotifyChannel(healthRes.notifyChannel)
      setProviders(provRes.providers || [])
      setBazi(mapBaziFromApi(baziRes))
      setBaziProfiles(Array.isArray(baziRes.profiles) ? baziRes.profiles : [])
      setActiveBaziProfileId(baziRes.activeId ?? null)
      setHorosaStatus(horosaRes)
      setCang(cangRes.entries || [])
      setPus(puRes.pus || [])
      setDigaoSegments(digaoRes.segments || [])
      setDigaoRawMd(digaoRes.rawMarkdown || '')
      setDigaoNote(typeof digaoRes.note === 'string' ? digaoRes.note : '')
      setDigaoUpdatedAt(digaoRes.updatedAt ? formatLocalTime(digaoRes.updatedAt) : '刚刚')
      setShiji(shijiRes.entries || [])
      setScanDirs(scanRes.dirs || [])
      if (typeof excludeRes?.rules === 'string') setExcludeRules(excludeRes.rules)
      setMounts(mountRes.mounts || [])
      if (typeof mountRes.budget === 'number' && mountRes.budget > 0) setMountBudget(mountRes.budget)
      setTouchEntries(touchRes.entries || [])
      setSchedules(schRes.schedules || [])
      setRecipes(recRes.recipes || [])
      if (recRes.recipes?.[0] && !activeRecipeId) setActiveRecipeId(recRes.recipes[0].id)
      setDataOverview(dataRes)

      const list: ConsultSession[] = (sessRes.sessions || []).map((s: any) => ({
        id: s.id,
        title: s.title,
        group: s.group,
        updatedAt: s.updatedAt,
        unread: s.unread,
        defaultPus: s.checkedPus || [],
        defaultMounts: s.mountedIds || [],
        hasSynastry: Boolean(s.hasSynastry),
        turnCount: s.turnCount,
        messages: [],
      }))
      setSessions((prev) =>
        list.map((s) => {
          const existing = prev.find((p) => p.id === s.id)
          return existing && existing.messages.length > 0
            ? { ...s, messages: existing.messages, synastry: existing.synastry ?? s.synastry }
            : s
        }),
      )
      if (list[0]) {
        const currentActive = activeSessionIdRef.current || activeSessionId
        const targetId = currentActive && list.some((x) => x.id === currentActive) ? currentActive : list[0].id
        if (!activeSessionIdRef.current) activeSessionIdRef.current = targetId
        setActiveSessionIdState((prev) => prev || targetId)
        await loadSessionDetail(targetId)
      }

      // 动态反映真实状态：没有已配置密钥的模型时顶部自动提示
      if (!hasReadyProvider(provRes.providers || [])) {
        setModeState('noModel')
      } else if (baziRes.state !== 'ready') {
        setModeState('coldStart')
      } else {
        setModeState('normal')
      }
    } catch {
      setLiveConnected(false)
    }
  }, [activeRecipeId, activeSessionId, loadSessionDetail])

  useEffect(() => {
    refreshAll()
  }, [])

  const setMode = useCallback((next: AppMode) => {
    setModeState(next)
    if (next === 'coldStart') setColdStartSkipped(false)
  }, [])

  const setBaziEstablished = useCallback(
    async (next: Partial<BaziSnapshot> & { timeAlgCode?: number; isNew?: boolean }) => {
      const algCode =
        typeof next.timeAlgCode === 'number'
          ? (next.timeAlgCode === 1 ? 1 : 0)
          : String(next.timeAlg || '').includes('直接') || String(next.timeAlg || '').includes('钟表')
            ? 1
            : 0
      const res = await api.castBazi({
        profileId: next.profileId,
        label: next.label,
        relation: next.relation,
        isNew: next.isNew === true,
        date: next.birthDate,
        time: next.birthTime,
        gender: next.gender,
        place: next.city,
        longitude: next.longitude,
        latitude: next.latitude,
        zone: next.timezone?.split(' ')[0] || 'Asia/Shanghai',
        timeAlg: algCode,
      })
      if (res.ok) {
        const baziRes = await api.getBazi()
        setBazi(mapBaziFromApi(baziRes))
        setBaziProfiles(Array.isArray(baziRes.profiles) ? baziRes.profiles : [])
        setActiveBaziProfileId(baziRes.activeId ?? null)
        setColdStartSkipped(false)
        setModeState((prev) => (prev === 'coldStart' ? 'normal' : prev))
        await refreshHorosaStatus()
        await refreshDataOverview()
      }
      return res
    },
    [refreshDataOverview, refreshHorosaStatus],
  )

  const recastBazi = useCallback(async (profileId?: string) => {
    const res = await api.recastBazi(profileId)
    const baziRes = await api.getBazi()
    setBazi(mapBaziFromApi(baziRes))
    setBaziProfiles(Array.isArray(baziRes.profiles) ? baziRes.profiles : [])
    setActiveBaziProfileId(baziRes.activeId ?? null)
    await refreshHorosaStatus()
    await refreshDataOverview()
    return res
  }, [refreshDataOverview, refreshHorosaStatus])

  const switchBaziProfile = useCallback(async (profileId: string) => {
    const res = await api.switchBaziProfile(profileId)
    const baziRes = await api.getBazi()
    setBazi(mapBaziFromApi(baziRes))
    setBaziProfiles(Array.isArray(baziRes.profiles) ? baziRes.profiles : [])
    setActiveBaziProfileId(baziRes.activeId ?? null)
    await refreshDataOverview()
    return res
  }, [refreshDataOverview])

  const deleteBaziProfile = useCallback(async (profileId: string) => {
    const res = await api.deleteBaziProfile(profileId)
    const baziRes = await api.getBazi()
    setBazi(mapBaziFromApi(baziRes))
    setBaziProfiles(Array.isArray(baziRes.profiles) ? baziRes.profiles : [])
    setActiveBaziProfileId(baziRes.activeId ?? null)
    await refreshDataOverview()
    return res
  }, [refreshDataOverview])

  const skipColdStart = useCallback(() => setColdStartSkipped(true), [])

  const markTouchRead = useCallback((id: string) => {
    setTouchEntries((prev) => prev.map((e) => (e.id === id ? { ...e, unread: false } : e)))
    api.markTouchRead(id).catch(() => {})
  }, [])

  const regenerateTouch = useCallback(async (id: string) => {
    const entry = touchEntries.find((e) => e.id === id)
    if (!entry) return
    await api.generateTouch(entry.kind, entry.date)
    const { entries } = await api.listTouch()
    setTouchEntries(entries || [])
  }, [touchEntries])

  const savePu = useCallback(
    async (item: PuItem) => {
      await api.savePu({
        slug: item.slug || undefined,
        title: item.title,
        level: item.level,
        description: item.description,
        summary: item.summary,
        body: item.body,
      })
      const { pus: nextPus } = await api.listPus()
      setPus(nextPus || [])
      await refreshDataOverview()
    },
    [refreshDataOverview],
  )

  const deletePu = useCallback(
    async (slug: string) => {
      await api.deletePu(slug)
      const { pus: nextPus } = await api.listPus()
      setPus(nextPus || [])
      await refreshDataOverview()
    },
    [refreshDataOverview],
  )

  const appendSedimentToPu = useCallback((slug: string, addition: string) => {
    setPus((prev) =>
      prev.map((p) => (p.slug !== slug ? p : { ...p, body: `${p.body}\n\n${addition}`, updatedAt: '刚刚' })),
    )
  }, [])

  const refreshDigao = useCallback(async () => {
    setDigaoRefreshing(true)
    try {
      const res: any = await api.refreshDigao()
      setDigaoSegments(res.segments || [])
      setDigaoRawMd(res.rawMarkdown || '')
      setDigaoNote(typeof res.note === 'string' ? res.note : '')
      setDigaoUpdatedAt(res.updatedAt ? formatLocalTime(res.updatedAt) : '刚刚')
      await refreshDataOverview()
    } finally {
      setDigaoRefreshing(false)
    }
  }, [refreshDataOverview])

  const deleteShiji = useCallback(async (id: string) => {
    await api.deleteShiji(id)
    const { entries } = await api.listShiji()
    setShiji(entries || [])
  }, [])

  const restoreShiji = useCallback(async (id: string) => {
    await api.restoreShiji(id)
    const { entries } = await api.listShiji()
    setShiji(entries || [])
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
    if (sessionId && (patch.checkedPus !== undefined || patch.mountedIds !== undefined)) {
      api.updateSession(sessionId, {
        ...(patch.checkedPus !== undefined ? { checkedPus: patch.checkedPus } : {}),
        ...(patch.mountedIds !== undefined ? { mountedIds: patch.mountedIds } : {}),
      }).catch(() => {})
    }
  }, [])

  const registerPuEditGuard = useCallback((guard: ((proceed: () => void) => boolean) | null) => {
    puEditGuardRef.current = guard
  }, [])

  const requestOpenPuEdit = useCallback((slug: string, beforeOpen?: () => void) => {
    const openNow = () => {
      beforeOpen?.()
      setOverlays((prev) => ({ ...prev, puEditSlug: slug }))
    }
    if (puEditGuardRef.current && puEditGuardRef.current(openNow)) {
      return
    }
    openNow()
  }, [])

  const isSessionStreaming = useCallback(
    (sessionId: string) => Boolean(sessionId && streamingBySession[sessionId]),
    [streamingBySession],
  )

  const streaming = Boolean(activeSessionId && streamingBySession[activeSessionId])

  const stopStreaming = useCallback(
    (sessionId?: string) => {
      const target = sessionId ?? activeSessionId
      if (!target) return
      streamRegistryRef.current?.stop(target)
      syncStreamingState()
    },
    [activeSessionId, syncStreamingState],
  )

  const registerCreatedSession = useCallback((session: any) => {
    if (!session?.id) return
    const mapped: ConsultSession = {
      id: session.id,
      title: session.title,
      group: session.group || '今天',
      updatedAt: session.updatedAt || '刚刚',
      unread: Boolean(session.unread),
      defaultPus: session.checkedPus || [],
      defaultMounts: session.mountedIds || [],
      hasSynastry: Boolean(session.synastry || session.hasSynastry),
      synastry: session.synastry || null,
      turnCount: 0,
      messages: Array.isArray(session.messages) ? session.messages : [],
    }
    setSessions((prev) => [mapped, ...prev.filter((s) => s.id !== mapped.id)])
    setDrafts((prev) => ({
      ...prev,
      [mapped.id]: { ...DEFAULT_DRAFT, checkedPus: mapped.defaultPus, mountedIds: mapped.defaultMounts },
    }))
    setActiveSessionIdState(mapped.id)
  }, [])

  const createEmptySession = useCallback(async () => {
    const { session } = await api.createSession({ title: '新问事', checkedPus: pus.filter((p) => p.level === 'base').map((p) => p.slug) })
    setSessions((prev) => [session, ...prev])
    setDrafts((prev) => ({
      ...prev,
      [session.id]: { ...DEFAULT_DRAFT, checkedPus: session.checkedPus || [], mountedIds: [] },
    }))
    setActiveSessionIdState(session.id)
    return session.id as string
  }, [pus])

  const runChatForSession = useCallback(
    async (sessionId: string, prompt: string, draft: SessionDraftState) => {
      if (draft.bestOfEnabled) {
        const abortCtrl = streamRegistryRef.current!.start(sessionId)
        syncStreamingState()
        try {
          await api.runBestOf(
            sessionId,
            {
              content: prompt,
              laneCount: draft.bestOfLanes,
              checkedPus: draft.checkedPus,
              mountedIds: draft.mountedIds,
            },
            abortCtrl.signal,
          )
        } catch (err) {
          if ((err as any)?.name !== 'AbortError') {
            throw err
          }
        } finally {
          streamRegistryRef.current?.finish(sessionId, abortCtrl)
          syncStreamingState()
          await loadSessionDetail(sessionId)
          const listRes = await api.listSessions()
          setSessions((prev) =>
            (listRes.sessions || []).map((s: any) => {
              const existing = prev.find((p) => p.id === s.id)
              return existing
                ? { ...existing, title: s.title, updatedAt: s.updatedAt, group: s.group, turnCount: s.turnCount, hasSynastry: Boolean(s.hasSynastry ?? existing.hasSynastry) }
                : { ...s, defaultPus: s.checkedPus || [], defaultMounts: s.mountedIds || [], hasSynastry: Boolean(s.hasSynastry), turnCount: s.turnCount, messages: [] }
            }),
          )
        }
        return
      }

      const tempUserId = `tmp-u-${Date.now()}`
      const tempAsstId = `tmp-a-${Date.now() + 1}`
      setSessions((prev) =>
        prev.map((s) =>
          s.id !== sessionId
            ? s
            : {
                ...s,
                messages: [
                  ...s.messages,
                  { id: tempUserId, role: 'user', content: prompt, createdAt: '刚刚' },
                  { id: tempAsstId, role: 'assistant', content: '', createdAt: '正在回复…' },
                ],
              },
        ),
      )

      const abortCtrl = streamRegistryRef.current!.start(sessionId)
      syncStreamingState()
      try {
        const autoToolsPayload = draft.autoTools === false
          ? false
          : (draft.autoToolsTouched || horosaStatus?.verdict === 'horosa-ready' ? true : undefined)
        await api.streamChat(
          sessionId,
          {
            content: prompt,
            checkedPus: draft.checkedPus,
            mountedIds: draft.mountedIds,
            ...(autoToolsPayload !== undefined ? { autoTools: autoToolsPayload } : {}),
          },
          {
            onContext: (snap) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== sessionId
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) => (m.id === tempAsstId ? { ...m, contextSnapshot: snap } : m)),
                      },
                ),
              )
            },
            onTool: (evt) => {
              const card = evt?.card
              if (!card?.id) return
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== sessionId
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) => {
                          if (m.id !== tempAsstId) return m
                          const existing = m.toolCalls || []
                          const idx = existing.findIndex((item) => item.id === card.id)
                          const nextCalls = idx >= 0
                            ? existing.map((item, i) => (i === idx ? card : item))
                            : [...existing, card]
                          return { ...m, toolCalls: nextCalls }
                        }),
                      },
                ),
              )
            },
            onReasoning: (info) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== sessionId
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === tempAsstId && !m.content
                            ? { ...m, createdAt: '正在思考…', reasoningChars: info?.chars ?? m.reasoningChars ?? 0 }
                            : m,
                        ),
                      },
                ),
              )
            },
            onDelta: (delta) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== sessionId
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === tempAsstId
                            ? { ...m, createdAt: '正在回复…', content: m.content + delta, reasoningChars: undefined }
                            : m,
                        ),
                      },
                ),
              )
            },
            onError: (msg) => {
              setSessions((prev) =>
                prev.map((s) =>
                  s.id !== sessionId
                    ? s
                    : {
                        ...s,
                        messages: s.messages.map((m) =>
                          m.id === tempAsstId
                            ? { ...m, content: m.content || msg, error: msg, reasoningChars: undefined }
                            : m,
                        ),
                      },
                ),
              )
            },
          },
          abortCtrl.signal,
        )
      } catch (err) {
        if ((err as any)?.name !== 'AbortError') {
          const msg = err instanceof Error ? err.message : String(err)
          setSessions((prev) =>
            prev.map((s) =>
              s.id !== sessionId
                ? s
                : {
                    ...s,
                    messages: s.messages.map((m) =>
                      m.id === tempAsstId
                        ? { ...m, content: m.content || `生成失败：${msg}`, error: msg, reasoningChars: undefined }
                        : m,
                    ),
                  },
            ),
          )
        }
      } finally {
        streamRegistryRef.current?.finish(sessionId, abortCtrl)
        syncStreamingState()
        await loadSessionDetail(sessionId)
        const listRes = await api.listSessions()
        setSessions((prev) =>
          (listRes.sessions || []).map((s: any) => {
            const existing = prev.find((p) => p.id === s.id)
            return existing
              ? { ...existing, title: s.title, updatedAt: s.updatedAt, group: s.group, turnCount: s.turnCount, hasSynastry: Boolean(s.hasSynastry ?? existing.hasSynastry) }
              : { ...s, defaultPus: s.checkedPus || [], defaultMounts: s.mountedIds || [], hasSynastry: Boolean(s.hasSynastry), turnCount: s.turnCount, messages: [] }
          }),
        )
      }
    },
    [loadSessionDetail, horosaStatus?.verdict, syncStreamingState],
  )

  const createSessionFromPrompt = useCallback(
    async (promptText: string) => {
      const clean = promptText.trim()
      if (!clean) return createEmptySession()
      const defaultPus = pus.filter((p) => p.level === 'base').map((p) => p.slug)
      const { session } = await api.createSession({
        title: clean.length > 22 ? `${clean.slice(0, 22)}…` : clean,
        checkedPus: defaultPus,
      })
      const draft: SessionDraftState = { ...DEFAULT_DRAFT, checkedPus: defaultPus, mountedIds: [] }
      setSessions((prev) => [session, ...prev])
      setDrafts((prev) => ({ ...prev, [session.id]: draft }))
      setActiveSessionIdState(session.id)
      // 异步流式返回，立即让页面跳转至 /consult
      runChatForSession(session.id, clean, draft).catch(() => {})
      return session.id as string
    },
    [createEmptySession, pus, runChatForSession],
  )

  const sendMessageInActive = useCallback(
    async (content: string) => {
      const clean = content.trim()
      if (!clean) return
      let targetId = activeSessionId
      let draft: SessionDraftState
      if (!targetId) {
        const defaultPus = pus.filter((p) => p.level === 'base').map((p) => p.slug)
        targetId = await createEmptySession()
        draft = { ...DEFAULT_DRAFT, checkedPus: defaultPus, mountedIds: [] }
      } else {
        draft = drafts[targetId] ?? DEFAULT_DRAFT
      }
      updateDraft(targetId, { draftText: '' })
      await runChatForSession(targetId, clean, draft)
    },
    [activeSessionId, createEmptySession, drafts, pus, runChatForSession, updateDraft],
  )

  const runHecanForSession = useCallback(
    async (payload: { query: string; tools?: string[]; maxTools?: number; profileId?: string }): Promise<HecanRunResponse> => {
      const clean = payload.query.trim()
      if (!clean) throw new Error('请输入合参问题内容')
      let targetId = activeSessionId
      let draft: SessionDraftState
      if (!targetId) {
        const defaultPus = pus.filter((p) => p.level === 'base').map((p) => p.slug)
        targetId = await createEmptySession()
        draft = { ...DEFAULT_DRAFT, checkedPus: defaultPus, mountedIds: [] }
      } else {
        draft = drafts[targetId] ?? DEFAULT_DRAFT
      }
      const abortCtrl = streamRegistryRef.current!.start(targetId)
      syncStreamingState()
      try {
        const res = await api.runHecan(
          targetId,
          {
            query: clean,
            tools: payload.tools,
            maxTools: payload.maxTools,
            profileId: payload.profileId,
            checkedPus: draft.checkedPus,
            mountedIds: draft.mountedIds,
          },
          abortCtrl.signal,
        )
        return res
      } finally {
        streamRegistryRef.current?.finish(targetId, abortCtrl)
        syncStreamingState()
        await loadSessionDetail(targetId)
        const listRes = await api.listSessions()
        setSessions((prev) =>
          (listRes.sessions || []).map((s: any) => {
            const existing = prev.find((p) => p.id === s.id)
            return existing
              ? { ...existing, title: s.title, updatedAt: s.updatedAt, group: s.group, turnCount: s.turnCount, hasSynastry: Boolean(s.hasSynastry ?? existing.hasSynastry) }
              : { ...s, defaultPus: s.checkedPus || [], defaultMounts: s.mountedIds || [], hasSynastry: Boolean(s.hasSynastry), turnCount: s.turnCount, messages: [] }
          }),
        )
      }
    },
    [activeSessionId, createEmptySession, drafts, loadSessionDetail, pus, syncStreamingState],
  )

  const deleteSession = useCallback(
    async (id: string) => {
      await api.deleteSession(id)
      const { sessions: next } = await api.listSessions()
      const mapped = (next || []).map((s: any) => ({ ...s, defaultPus: s.checkedPus || [], defaultMounts: s.mountedIds || [], messages: [] }))
      setSessions(mapped)
      if (activeSessionId === id) {
        const nextId = mapped[0]?.id || ''
        setActiveSessionIdState(nextId)
        if (nextId) await loadSessionDetail(nextId)
      }
    },
    [activeSessionId, loadSessionDetail],
  )

  const resolveApproval = useCallback(async (sessionId: string, messageId: string, decision: 'allowed_once' | 'denied') => {
    await api.resolveApproval(messageId, decision)
    await loadSessionDetail(sessionId)
  }, [loadSessionDetail])

  const reopenApprovalDemo = useCallback(() => {
    /* 保留接口兼容 */
  }, [])

  const resolveBestOf = useCallback(
    async (
      sessionId: string,
      messageId: string,
      action: { type: 'adopt'; candidateId: string } | { type: 'merge' } | { type: 'reject' },
    ) => {
      const sess = sessions.find((s) => s.id === sessionId)
      const msg = sess?.messages.find((m) => m.id === messageId)
      const runId = msg?.bestOf?.id
      if (!runId) return
      await api.decideBestOf(runId, { action: action.type, candidateId: action.type === 'adopt' ? action.candidateId : undefined })
      await loadSessionDetail(sessionId)
    },
    [loadSessionDetail, sessions],
  )

  const saveCang = useCallback(
    async (item: CangItem) => {
      const isEdit = cang.some((c) => c.id === item.id)
      if (isEdit) await api.updateCang(item.id, item)
      else await api.registerCang(item)
      const { entries } = await api.listCang()
      setCang(entries || [])
      await refreshDataOverview()
    },
    [cang, refreshDataOverview],
  )

  const removeCang = useCallback(
    async (id: string) => {
      await api.removeCang(id)
      const { entries } = await api.listCang()
      setCang(entries || [])
      await refreshDataOverview()
    },
    [refreshDataOverview],
  )

  const exportRecipe = useCallback(
    async (id: string) => {
      await api.exportRecipe(id)
      const { recipes: next } = await api.listRecipes()
      setRecipes(next || [])
      await refreshMounts()
      await refreshDataOverview()
    },
    [refreshDataOverview, refreshMounts],
  )

  const addRecipeMessage = useCallback(async (id: string, text: string) => {
    await api.chatRecipe(id, text)
    const { recipes: next } = await api.listRecipes()
    setRecipes(next || [])
  }, [])

  const createDraftRecipe = useCallback(async (name: string) => {
    const { recipe } = await api.saveRecipe({ name })
    const { recipes: next } = await api.listRecipes()
    setRecipes(next || [])
    setActiveRecipeId(recipe.id)
    return recipe.id as string
  }, [])

  const setDefaultProvider = useCallback(async (id: string) => {
    await api.setDefaultProvider(id)
    const { providers: next } = await api.listProviders()
    setProviders(next || [])
    setModeState((prev) => (prev === 'noModel' && hasReadyProvider(next || []) ? 'normal' : prev))
  }, [])

  const saveProvider = useCallback(async (item: Partial<ModelProvider> & { apiKey?: string; clearKey?: boolean }) => {
    await api.saveProvider(item)
    const { providers: next } = await api.listProviders()
    setProviders(next || [])
    setModeState((prev) => {
      const ready = hasReadyProvider(next || [])
      if (prev === 'noModel' && ready) return 'normal'
      if (!ready) return 'noModel'
      return prev
    })
  }, [])

  const deleteProvider = useCallback(async (id: string) => {
    await api.deleteProvider(id)
    const { providers: next } = await api.listProviders()
    setProviders(next || [])
    if (!hasReadyProvider(next || [])) setModeState('noModel')
  }, [])

  const probeProvider = useCallback(async (id: string) => {
    const res = await api.probeProvider(id)
    const { providers: next } = await api.listProviders()
    setProviders(next || [])
    return { ok: res.ok, detail: res.detail }
  }, [])

  const updateSchedule = useCallback(async (id: string, patch: Partial<ScheduleItem>) => {
    await api.updateSchedule(id, patch)
    const { schedules: next } = await api.listSchedules()
    setSchedules(next || [])
  }, [])

  const addScanDir = useCallback(
    async (name: string, path: string) => {
      await api.addScanDir(name, path)
      const { dirs } = await api.listScanDirs()
      setScanDirs(dirs || [])
      await refreshMounts()
    },
    [refreshMounts],
  )

  const removeScanDir = useCallback(
    async (id: string) => {
      await api.removeScanDir(id)
      const [{ dirs }, { entries }] = await Promise.all([api.listScanDirs(), api.listShiji()])
      setScanDirs(dirs || [])
      setShiji(entries || [])
      await refreshMounts()
    },
    [refreshMounts],
  )

  const triggerScan = useCallback(async () => {
    const res = await api.triggerScan()
    setShiji(res.entries || [])
    const { dirs } = await api.listScanDirs()
    setScanDirs(dirs || [])
    await refreshMounts()
    return res.scannedCount || 0
  }, [refreshMounts])

  const saveExcludeRules = useCallback(async (rules: string) => {
    const res = await api.saveExcludeRules(rules)
    setExcludeRules(res.rules)
  }, [])

  const value = useMemo<AppStoreContextValue>(
    () => ({
      mode,
      setMode,
      liveConnected,
      notifyChannel,
      refreshAll,
      horosaStatus,
      refreshHorosaStatus,
      startHorosa,
      dataOverview,
      refreshDataOverview,
      bazi,
      baziProfiles,
      activeBaziProfileId,
      setBaziEstablished,
      recastBazi,
      switchBaziProfile,
      deleteBaziProfile,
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
      digaoRawMd,
      digaoNote,
      digaoRefreshing,
      digaoUpdatedAt,
      refreshDigao,
      shiji,
      deleteShiji,
      restoreShiji,
      mounts,
      mountBudget,
      refreshMounts,
      sessions,
      activeSessionId,
      setActiveSessionId,
      createSessionFromPrompt,
      createEmptySession,
      registerCreatedSession,
      deleteSession,
      sendMessageInActive,
      runHecanForSession,
      stopStreaming,
      streaming,
      isSessionStreaming,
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
      deleteProvider,
      probeProvider,
      schedules,
      updateSchedule,
      scanDirs,
      addScanDir,
      removeScanDir,
      triggerScan,
      excludeRules,
      setExcludeRules,
      saveExcludeRules,
      overlays,
      setOverlays,
      registerPuEditGuard,
      requestOpenPuEdit,
      todayDraft,
      setTodayDraft,
    }),
    [
      mode,
      setMode,
      liveConnected,
      notifyChannel,
      refreshAll,
      horosaStatus,
      refreshHorosaStatus,
      startHorosa,
      dataOverview,
      refreshDataOverview,
      bazi,
      baziProfiles,
      activeBaziProfileId,
      setBaziEstablished,
      recastBazi,
      switchBaziProfile,
      deleteBaziProfile,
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
      digaoRawMd,
      digaoNote,
      digaoRefreshing,
      digaoUpdatedAt,
      refreshDigao,
      shiji,
      deleteShiji,
      restoreShiji,
      mounts,
      mountBudget,
      refreshMounts,
      sessions,
      activeSessionId,
      setActiveSessionId,
      createSessionFromPrompt,
      createEmptySession,
      registerCreatedSession,
      deleteSession,
      sendMessageInActive,
      runHecanForSession,
      stopStreaming,
      streaming,
      isSessionStreaming,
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
      deleteProvider,
      probeProvider,
      schedules,
      updateSchedule,
      scanDirs,
      addScanDir,
      removeScanDir,
      triggerScan,
      excludeRules,
      overlays,
      registerPuEditGuard,
      requestOpenPuEdit,
      todayDraft,
      saveExcludeRules,
    ],
  )

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>
}

export function useAppStore() {
  const ctx = useContext(AppStoreContext)
  if (!ctx) throw new Error('useAppStore 必须在 AppStoreProvider 内使用')
  return ctx
}
