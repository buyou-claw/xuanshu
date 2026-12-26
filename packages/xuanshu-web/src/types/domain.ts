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

export interface SuijiEntry {
  id: string
  profileId: string
  entryDate: string
  content: string
  tags: string[]
  source: string
  deleted: boolean
  deletedAt?: string
  createdAt: string
  updatedAt: string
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

export type HecanLaneStatus = 'done' | 'timeout' | 'error' | 'gate' | 'blocked'

export interface HecanLane {
  tool: string
  label: string
  status: HecanLaneStatus
  durationMs: number
  errorCode?: string
  errorMessage?: string
  recoveryHint?: string
  summary?: string
  evidenceCard: ToolCallItem
}

export interface HecanBirthBasis {
  used: boolean
  profileId?: string
  label?: string
  date?: string
  time?: string
  place?: string
  note?: string
}

export interface HecanResult {
  id: string
  layer: 'evidence'
  layerLabel: string
  mode: 'horosa_hecan' | 'concurrent_fallback' | 'offline'
  status: 'done' | 'partial' | 'degraded' | 'offline'
  query: string
  convergenceState: 'converged' | 'divergent' | 'partial' | 'degraded' | 'offline'
  convergenceLabel: string
  requestedTools: string[]
  maxTools: number
  birthBasis?: HecanBirthBasis
  totalCount: number
  succeededCount: number
  absentCount: number
  lanes: HecanLane[]
  convergenceSummary: string
  agreements: string[]
  divergences: string[]
  caliberConflicts: string[]
  synthesisMode: 'ai' | 'deterministic' | 'none'
  synthesisNote?: string
  fallbackReason?: string
  errorCode?: string
  errorMessage?: string
  recoveryHint?: string
  version?: string | null
  createdAt: string
}

export interface HecanRunResponse {
  ok: boolean
  status: 'done' | 'partial' | 'degraded' | 'offline'
  errorCode?: string
  error?: string
  message?: any
  hecan: HecanResult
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

export interface SynastryMissingProfile {
  id: string
  label: string
  relation: string
  reason: string
}

export interface SynastryBasisDifference {
  kind: string
  severity: 'warning' | 'info'
  message: string
}

export interface SynastryParticipant {
  id: string
  label: string
  relation: string
  gender: '男' | '女'
  birth: {
    date: string
    time: string
    place: string
    longitude: number
    latitude: number
    zone: string
    utcOffset: string
    dstActive: boolean
    dstNote: string
    timeAlg: number
    timeAlgLabel: string
    calendar: string
    lunar: string | null
    trueSolar: string | null
  }
  pillars: { year: string; month: string; day: string; hour: string }
  pillarMeta?: {
    year: { tenGod: string; nayin: string }
    month: { tenGod: string; nayin: string }
    day: { tenGod: string; nayin: string }
    hour: { tenGod: string; nayin: string }
  } | null
  dayMaster: { stem: string; element: string; polarity: string; desc: string }
  pattern: string
  elements: {
    source: 'detail' | 'pillars-count'
    items: Array<{ element: string; pct: number; label: string }>
    strongest: string
    weakest: string
  }
  dayun: {
    currentStep: { order: string; gz: string; startYear: number; endYear: number; startAge: number } | null
    currentYear: { year: number; age: number; gz: string; xiaoyun: string } | null
  }
  horosaVersion: string | null
}

export interface SynastryDayMasterRelation {
  fromId: string
  toId: string
  fromLabel: string
  toLabel: string
  fromDayMaster: string
  toDayMaster: string
  relation: string
  summary: string
}

export interface SynastryBranchInteraction {
  pairLabel: string
  fromLabel: string
  toLabel: string
  dayBranches: string
  note: string
}

export interface SynastrySnapshot {
  schema: 'xuanshu/synastry@1'
  id: string
  generatedAt: string
  nowYear: number
  basis: 'horosa-relative' | 'snapshot-deterministic'
  basisLabel: string
  fallbackReason: string | null
  engine: {
    tool: string | null
    version: string | null
    sourceLabel: string
  }
  horosaRelative: {
    tool: string
    version: string | null
    summary: string
    excerpt: string
  } | null
  participants: SynastryParticipant[]
  basisDifferences: SynastryBasisDifference[]
  dayMasterRelations: SynastryDayMasterRelation[]
  branchInteractions: SynastryBranchInteraction[]
  summaryLines: string[]
}

export type SynastryCompareResult =
  | { ok: true; synastry: SynastrySnapshot }
  | { ok: false; error: string; missing?: SynastryMissingProfile[]; message: string }

export interface ContextSnapshot {
  baseplateIncluded: boolean
  digaoIncluded: boolean
  puTitles: string[]
  mounts: Array<{ name: string; kind: '工作区' | '配方'; keptChars: number; originalChars: number }>
  budgetChars: number
  synastry?: SynastrySnapshot | null
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
  status?: 'done' | 'error'
  toolCalls?: ToolCallItem[]
  hecan?: HecanResult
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
  hasSynastry?: boolean
  synastry?: SynastrySnapshot | null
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
