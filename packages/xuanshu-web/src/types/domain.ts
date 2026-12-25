export type AppMode =
  | 'normal'
  | 'coldStart'
  | 'noModel'
  | 'bestOf'
  | 'empty'
  | 'loading'
  | 'error'

export type ArchiveTab = 'digao' | 'pu' | 'shiji' | 'mingpan'
export type SettingsTab = 'models' | 'schedules' | 'horosa' | 'scan' | 'data' | 'appearance'

export interface BaziPillar {
  label: string // 年柱 / 月柱 / 日柱 / 时柱
  stem: string
  branch: string
  tenGod: string
  hiddenStems: string
  nayin: string
  nayinPhase?: string
  xingyun?: string
  zizuo?: string
  kongwang?: string
}

export interface BaziDayunYear {
  year: number
  age: number
  gz: string
  xiaoyun: string
}

export interface BaziDayunStep {
  order: string
  startYear: number
  endYear: number
  startAge: number
  gz: string
  years: BaziDayunYear[]
}

export interface BaziDetail {
  meta: {
    mingzao?: string
    lunar?: string
    zodiac?: string
    solarTerm?: string
    tiaohou?: string
    timeBasis?: string
    jieqiRule?: string
  }
  sanyuan: {
    taiyuan?: string
    minggong?: string
    shengong?: string
    shierChuangong?: string
  }
  shensha: {
    tianyiRule: string
    byPillar: Record<string, Array<{ name: string; scope: string }>>
  }
  elements: {
    items: Array<{ element: string; pct: number; label: string }>
    strongest: string
    weakest: string
    strengthLine: string
    threeDimLine: string
    threeDimDetails: string[]
  }
  geju: {
    pattern: string
    outcome: string
    schools: Array<{ name: string; favor: string; avoid: string; note: string }>
    variants: string[]
    misc: string[]
  }
  mangpai: {
    binzhu: string
    routes: string[]
    feishen: string
  }
  siling: {
    version: string
    summary: string
    rotation: string
  }
  relations: Array<{ kind: string; detail: string }>
  guashi: Array<{ label: string; ben: string; hu: string; pangtong: string }>
  dayun: {
    startInfo: string
    steps: BaziDayunStep[]
  }
}

export interface BaziProfileSummary {
  id: string
  label: string
  relation: string
  gender: '男' | '女'
  birthDate: string
  birthTime: string
  place: string
  dayPillar: string
  pillarsReady: boolean
  updatedAt: string
  active: boolean
}

export interface BaziSnapshot {
  established: boolean
  pillarsReady?: boolean
  profileId?: string
  label?: string
  relation?: string
  horosaVersion?: string
  horosaNote?: string
  detail?: BaziDetail
  nameLabel: string
  gender: '男' | '女'
  birthDate: string
  birthTime: string
  city: string
  longitude: number
  latitude: number
  timezone: string
  dstApplied: boolean
  timeAlg: string
  trueSolarTime: string
  clockDeltaMinutes: number
  dayMaster: string
  dayMasterDesc: string
  pattern: string
  currentDayun: string
  currentLiunian: string
  updatedAt: string
  pillars: BaziPillar[]
}

export interface TouchEntry {
  id: string
  kind: 'rikke' | 'wansheng'
  date: string
  timeLabel: string
  title: string
  isCatchup: boolean
  unread: boolean
  deliveryStatus: 'delivered' | 'recorded' | 'failed'
  deliveryDetail: string
  skeleton: {
    lunar?: string
    liuri?: string
    yi?: string[]
    ji?: string[]
    facts?: Array<{ label: string; value: string; hint?: string }>
  }
  aiNote?: string
  aiStatus: 'ok' | 'off' | 'failed'
  aiFallbackReason?: string
}

export type PuLevel = 'base' | 'optional'

export interface PuItem {
  slug: string
  title: string
  level: PuLevel
  source: '用户维护' | '问事沉淀'
  description: string
  summary: string
  body: string
  updatedAt: string
  charCount: number
}

export interface DigaoSegment {
  id: string
  section: 'recent' | 'past'
  source: '谱' | '工作区' | '工作流' | '事记'
  sourceLabel: string
  sourceHref: string
  text: string
  updatedAt: string
}

export interface ShijiEntry {
  id: string
  projectName: string
  summary: string
  firstSeen: string
  lastActive: string
  evidenceCount: number
  frozen: boolean
  deleted: boolean
  deletedAt?: string
}

export interface MountLayer {
  name: string
  status: 'kept' | 'trimmed' | 'dropped' | 'empty'
  originalChars: number
  keptChars: number
  reason?: string
}

export interface MountItem {
  id: string
  name: string
  kind: '工作区' | '配方'
  path: string
  totalChars: number
  keptChars: number
  budgetShare: number
  layers: MountLayer[]
  summary: string
}

export interface HorosaToolCategory {
  key: string
  label: string
  count: number
  readOnlyCount: number
  blockedCount: number
  sampleNames: string[]
}

export interface HorosaToolsInfo {
  connected: boolean
  url: string
  version: string | null
  targetVersion: string
  reason?: string | null
  detail: string
  totalCount: number
  readOnlyCount: number
  blockedCount: number
  categories: HorosaToolCategory[]
  pinnedNames: string[]
  pinnedMax: number
  maxCallsPerTurn: number
  timeoutMs: number
  searchToolName: string
  strategy: string
}

export interface ToolCallItem {
  id: string
  name?: string
  title: string
  source: string
  version?: string
  status: 'done' | 'running' | 'rejected' | 'error' | 'gate'
  durationMs: number
  paramsSummary: string
  resultSummary: string
  errorCode?: string
  recoveryHint?: string
  keyPoints?: string[]
  createdAt?: string
}

export interface ApprovalCard {
  id: string
  actionTitle: string
  targetDesc: string
  diffPreview: string
  decision: 'pending' | 'allowed_once' | 'denied'
}

export interface BestOfCandidate {
  id: string
  laneLabel: string
  modelName: string
  status: 'streaming' | 'done' | 'failed'
  durationSec?: number
  content: string
  error?: string
}

export interface BestOfRound {
  id: string
  status?: string
  judgeMode: '结构化判定' | '降级回落'
  judgeSummary: string
  recommendedId?: string
  candidates: BestOfCandidate[]
  adoptedId?: string
  mergedContent?: string
  rejected?: boolean
}

export interface ContextSnapshot {
  baseplateIncluded: boolean
  digaoIncluded: boolean
  puTitles: string[]
  mounts: Array<{ name: string; kind: '工作区' | '配方'; keptChars: number; originalChars: number }>
  budgetChars: number
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  status?: 'done' | 'error'
  toolCalls?: ToolCallItem[]
  approval?: ApprovalCard
  bestOf?: BestOfRound
  contextSnapshot?: ContextSnapshot
  error?: string
  reasoningChars?: number
}

export interface ConsultSession {
  id: string
  title: string
  group: '今天' | '昨天' | '更早'
  updatedAt: string
  unread: boolean
  defaultPus: string[]
  defaultMounts: string[]
  turnCount?: number
  messages: ChatMessage[]
}

export interface SessionDraftState {
  draftText: string
  checkedPus: string[]
  mountedIds: string[]
  bestOfEnabled: boolean
  bestOfLanes: number
  autoTools: boolean
  autoToolsTouched?: boolean
  scrollTop: number
}

export interface CangItem {
  id: string
  name: string
  kind: 'file' | 'folder'
  path: string
  tags: string[]
  valid: boolean
  verifiedAt: string
  note?: string
}

export interface RecipeItem {
  id: string
  name: string
  summary: string
  stepCount: number
  usesMcp: boolean
  status: 'exported' | 'draft'
  exportedDirty?: boolean
  updatedAt: string
  skillMarkdown: string
  messages: Array<{ id: string; role: 'user' | 'assistant'; text: string }>
}

export interface ModelProvider {
  id: string
  name: string
  protocol: 'OpenAI 兼容' | 'Anthropic 原生' | '本地服务'
  baseUrl: string
  model: string
  isDefault: boolean
  enabled: boolean
  builtin?: boolean
  presetModels?: string[]
  description?: string
  keyHint?: string
  keyConfigured: boolean
  keyMask?: string
  lastProbe?: { ok: boolean; latencyMs?: number; detail: string; at: string }
}

export interface ScheduleItem {
  id: string
  name: string
  desc: string
  time: string
  timezone: string
  aiEnabled: boolean
  aiToggleLabel?: string
  notifyEnabled: boolean
  enabled: boolean
  lastRunLabel: string
  lastStatus: 'ok' | 'catchup' | 'error' | 'idle'
}

export interface ScanDirectory {
  id: string
  name: string
  path: string
  lastScannedAt: string
  projectCount: number
  status: 'ready' | 'missing'
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove'
  text: string
}
