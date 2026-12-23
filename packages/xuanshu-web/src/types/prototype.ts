export type PrototypeMode =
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
}

export interface BaziSnapshot {
  established: boolean
  pillarsReady?: boolean
  horosaVersion?: string
  horosaNote?: string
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

export interface ToolCallItem {
  id: string
  title: string
  source: string
  status: 'done' | 'running' | 'rejected'
  durationMs: number
  paramsSummary: string
  resultSummary: string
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
  toolCalls?: ToolCallItem[]
  approval?: ApprovalCard
  bestOf?: BestOfRound
  contextSnapshot?: ContextSnapshot
  error?: string
}

export interface ConsultSession {
  id: string
  title: string
  group: '今天' | '昨天' | '更早'
  updatedAt: string
  unread: boolean
  defaultPus: string[]
  defaultMounts: string[]
  messages: ChatMessage[]
}

export interface SessionDraftState {
  draftText: string
  checkedPus: string[]
  mountedIds: string[]
  bestOfEnabled: boolean
  bestOfLanes: number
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
  lastStatus: 'ok' | 'catchup' | 'error'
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
