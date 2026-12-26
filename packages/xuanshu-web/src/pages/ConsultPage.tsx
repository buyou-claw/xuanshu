import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArchiveRestore,
  BookMarked,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  GitBranch,
  Layers,
  Lock,
  MessageSquarePlus,
  Paperclip,
  Scale,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/app-store'
import { useRouter } from '../router'
import { useToast } from '../components/ui/ToastProvider'
import { MarkdownView } from '../components/ui/MarkdownView'
import { HecanCard, HecanLaunchModal } from '../components/HecanCard'
import { SynastryCapsulePillText, SynastrySnapshotView } from '../components/SynastryPanel'
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  Skeleton,
  Textarea,
  cn,
} from '../components/ui/primitives'
import type { BestOfRound, ChatMessage, ContextSnapshot, ToolCallItem } from '../types/domain'

function ToolCallStrip({ item }: { item: ToolCallItem }) {
  const [open, setOpen] = useState(false)
  const statusMeta =
    item.status === 'running'
      ? { label: '调用中', tone: 'brand' as const }
      : item.status === 'gate'
        ? { label: '待澄清', tone: 'warning' as const }
        : item.status === 'rejected'
          ? { label: '已拦截', tone: 'danger' as const }
          : item.status === 'error'
            ? { label: item.errorCode === 'TOOL_TIMEOUT' ? '已超时' : '未就绪', tone: 'warning' as const }
            : { label: '依据已取', tone: 'success' as const }
  const showInlineHint = item.status === 'gate' || item.status === 'error' || item.status === 'rejected'
  return (
    <div
      className={cn(
        'rounded-[10px] border overflow-hidden text-[12.5px]',
        item.status === 'rejected'
          ? 'border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/25'
          : item.status === 'gate' || item.status === 'error'
            ? 'border-[var(--xs-warning-border)] bg-[var(--xs-warning-bg)]/25'
            : 'border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]',
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--xs-bg-hover)] cursor-pointer transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--xs-text-tertiary)]" />
          <span className="font-medium text-[var(--xs-text-primary)] truncate">{item.title}</span>
          <Badge tone={statusMeta.tone}>{statusMeta.label}</Badge>
          <span className="text-[var(--xs-text-tertiary)] truncate hidden sm:inline">{item.source}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0 text-[var(--xs-text-tertiary)]">
          <span className="tabular-nums">{item.durationMs}ms</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>
      {showInlineHint && !open && (
        <div className="border-t border-[var(--xs-border)]/70 px-3 py-1.5 text-[11.5px] text-[var(--xs-text-secondary)]">
          <span className="truncate block">{item.resultSummary}</span>
        </div>
      )}
      {open && (
        <div className="border-t border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 py-2.5 space-y-1.5 text-[12px] text-[var(--xs-text-secondary)]">
          <div className="flex flex-wrap items-center gap-2">
            <span><strong className="text-[var(--xs-text-primary)]">来源工具：</strong><span className="font-mono text-[11.5px]">{item.name || item.title}</span></span>
            {item.version && <span><strong className="text-[var(--xs-text-primary)]">版本：</strong>v{item.version}</span>}
          </div>
          <div><strong className="text-[var(--xs-text-primary)]">口径参数：</strong>{item.paramsSummary}</div>
          <div><strong className="text-[var(--xs-text-primary)]">关键结果：</strong>{item.resultSummary}</div>
          {item.keyPoints && item.keyPoints.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px]">
              {item.keyPoints.map((pt, idx) => (
                <li key={`${item.id}-kp-${idx}`}>{pt}</li>
              ))}
            </ul>
          )}
          {item.recoveryHint && (
            <div className="rounded-md bg-[var(--xs-bg-subtle)] px-2.5 py-1.5 text-[11.5px] text-[var(--xs-text-primary)]">
              <strong>恢复提示：</strong>{item.recoveryHint}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function ContextCapsule({ snapshot }: { snapshot?: ContextSnapshot }) {
  const [expanded, setExpanded] = useState(false)
  if (!snapshot) return null
  const keptSum = snapshot.mounts.reduce((sum, m) => sum + m.keptChars, 0)
  const syn = snapshot.synastry || null
  return (
    <div className="w-full max-w-[780px]">
      <button
        type="button"
        onClick={() => setExpanded((p) => !p)}
        className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-3 py-1 text-[11.5px] text-[var(--xs-text-secondary)] hover:border-[var(--xs-brand-border)] cursor-pointer transition-colors"
      >
        <Layers className="h-3 w-3 text-[var(--xs-brand)]" />
        <span className="font-medium text-[var(--xs-text-primary)]">本次依据</span>
        <span>·</span>
        <span>{snapshot.baseplateIncluded ? '底座' : '未立底座'} + 底稿</span>
        {syn && (
          <span className="text-[var(--xs-brand)] font-medium">
            + {SynastryCapsulePillText(syn)}
          </span>
        )}
        {snapshot.puTitles.length > 0 && <span>+ {snapshot.puTitles.length} 份谱</span>}
        {snapshot.mounts.length > 0 && (
          <span className="tabular-nums text-[var(--xs-nonpu-fg)]">
            + {snapshot.mounts.length} 挂载（{keptSum}/{snapshot.budgetChars} 字）
          </span>
        )}
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
      </button>

      {expanded && (
        <div className="mt-2 rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-3.5 text-[12.5px] space-y-3 shadow-[var(--xs-shadow-xs)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="baseplate"><Lock className="h-3 w-3" />{snapshot.baseplateIncluded ? '八字底座 · 默认在场' : '未立底座'}</Badge>
            <Badge tone="digao"><Lock className="h-3 w-3" />底稿 · 默认在场</Badge>
            {syn && (
              <Badge tone={syn.basis === 'horosa-relative' ? 'success' : 'brand'}>
                合盘快照 · {syn.participants.length} 人（{syn.basis === 'horosa-relative' ? '底座关系盘' : '确定性对照'}）
              </Badge>
            )}
            {snapshot.puTitles.map((t) => <Badge key={t} tone="brand">谱：{t}</Badge>)}
            {snapshot.mounts.map((m) => (
              <Badge key={m.name} tone="nonpu">
                挂载：{m.name}（{m.keptChars}/{m.originalChars} 字）
              </Badge>
            ))}
          </div>
          {syn && (
            <div className="border-t border-[var(--xs-border-subtle)] pt-3 space-y-2">
              <SynastrySnapshotView synastry={syn} compact />
              <div className="text-[11px] text-[var(--xs-text-tertiary)]">
                此合盘对照快照已独立随会话持久化保存，后续删除原命盘档案仍完整可读。
              </div>
            </div>
          )}
          <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">
            上述依据独立装配于系统上下文中，不会混入你的提问正文。
          </div>
        </div>
      )}
    </div>
  )
}

export function isRedundantBestOfIntro(content: string): boolean {
  const plain = (content || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  if (!plain) return false
  return /^已发起\s*多\s*AI\s*合参/.test(plain)
}

function BestOfBlock({
  round,
  onAdopt,
  onMerge,
  onReject,
}: {
  round: BestOfRound
  onAdopt: (candidateId: string) => void
  onMerge: () => void
  onReject: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const cancelled = round.status === 'cancelled'
  const decided = Boolean(round.adoptedId || round.mergedContent || round.rejected)
  const adopted = round.candidates.find((c) => c.id === round.adoptedId)
  const validCandidates = round.candidates.filter((c) => c.status === 'done' && c.content.trim().length > 0)
  const judgeModeLabel = round.judgeMode

  return (
    <div className="space-y-3">
      {/* 合参头与判官建议（未拍板或展开回看时突出显示；已采用折叠态作为克制副栏呈现） */}
      {!decided || showAll ? (
        <div className="rounded-[12px] border border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/55 px-3.5 py-2.5 text-[12.5px] flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--xs-brand)]">
                <Scale className="h-3.5 w-3.5 shrink-0" />
                {cancelled ? '合参已取消' : '判官建议'}
              </span>
              {!cancelled && judgeModeLabel && (
                <Badge tone={judgeModeLabel === '降级回落' ? 'warning' : 'brand'}>{judgeModeLabel}</Badge>
              )}
              <span className="text-[11.5px] text-[var(--xs-text-tertiary)] tabular-nums">
                {round.candidates.length} 路并列
              </span>
            </div>
            <div className="text-[var(--xs-text-secondary)] leading-relaxed break-words">{round.judgeSummary}</div>
          </div>
          {!decided && !cancelled && (
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="outline" size="xs" disabled={validCandidates.length === 0} onClick={onMerge}>合并各路要点</Button>
              <Button variant="ghost" size="xs" onClick={onReject}>否决本轮</Button>
            </div>
          )}
        </div>
      ) : null}

      {/* 已拍板折叠态：采用稿为主体，判官建议为次要一行说明，展开候选独立右置 */}
      {decided && !showAll ? (
        <div className="space-y-2.5">
          <div
            className={cn(
              'xs-l2-card rounded-[12px] border p-4 space-y-2.5 bg-[var(--xs-bg-surface)]',
              round.rejected ? 'border-[var(--xs-border)]' : 'border-[var(--xs-success-border)]',
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--xs-border-subtle)]">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                {round.rejected ? (
                  <Badge tone="neutral">已否决本轮</Badge>
                ) : round.mergedContent ? (
                  <Badge tone="success" className="xs-stamp-seal"><Check className="h-3 w-3" />采用合并稿</Badge>
                ) : (
                  <Badge tone="success" className="xs-stamp-seal"><Check className="h-3 w-3" />已采用稿</Badge>
                )}
                {!round.rejected && !round.mergedContent && adopted?.laneLabel && (
                  <span className="text-[12.5px] font-medium text-[var(--xs-text-primary)] truncate">
                    {adopted.laneLabel}
                  </span>
                )}
                {round.rejected && (
                  <span className="text-[12px] text-[var(--xs-text-tertiary)]">
                    后续对话不携带本轮候选正文
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="rounded text-[12px] font-medium text-[var(--xs-brand)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                展开全部候选（{round.candidates.length} 路）
              </button>
            </div>
            {adopted && <MarkdownView content={adopted.content} />}
            {round.mergedContent && <p className="text-[14px] leading-relaxed">{round.mergedContent}</p>}
          </div>

          <div className="flex items-start gap-2 rounded-[10px] border border-[var(--xs-border-subtle)] bg-[var(--xs-bg-subtle)]/75 px-3 py-2 text-[12px] text-[var(--xs-text-secondary)]">
            <Scale className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--xs-brand)]" />
            <div className="min-w-0 flex-1 leading-relaxed break-words">
              <span className="font-medium text-[var(--xs-text-primary)] mr-1.5">
                判官建议{judgeModeLabel ? `（${judgeModeLabel}）` : ''}：
              </span>
              {round.judgeSummary}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {decided && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowAll(false)}
                className="rounded text-[12px] font-medium text-[var(--xs-brand)] hover:underline cursor-pointer"
              >
                收起未采用候选
              </button>
            </div>
          )}
          <div
            className={cn(
              'grid gap-3',
              round.candidates.length === 2 && 'grid-cols-1 lg:grid-cols-2',
              round.candidates.length === 3 && 'grid-cols-1 lg:grid-cols-3',
              round.candidates.length >= 4 && 'grid-cols-1 md:grid-cols-2',
            )}
          >
            {round.candidates.map((cand) => {
              const isRec = cand.id === round.recommendedId
              const isAdopted = cand.id === round.adoptedId
              const isFailed = cand.status !== 'done' || !cand.content.trim()
              return (
                <div
                  key={cand.id}
                  className={cn(
                    'flex flex-col min-w-0 rounded-[12px] border p-3.5 bg-[var(--xs-bg-surface)] transition-all',
                    isAdopted
                      ? 'border-[var(--xs-success-border)] ring-1 ring-[var(--xs-success-border)]'
                      : isFailed
                        ? 'border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/25'
                        : isRec
                          ? 'border-[var(--xs-brand-border)]'
                          : 'border-[var(--xs-border)]',
                  )}
                >
                  <div className="space-y-1 pb-2.5 border-b border-[var(--xs-border)]">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-[13.5px] font-semibold text-[var(--xs-text-primary)] leading-snug break-words">
                        {cand.laneLabel}
                      </div>
                      <div className="shrink-0">
                        {isAdopted ? (
                          <Badge tone="success">已采用</Badge>
                        ) : isFailed ? (
                          <Badge tone="danger">未返回</Badge>
                        ) : isRec ? (
                          <Badge tone="brand">判官优先</Badge>
                        ) : null}
                      </div>
                    </div>
                    <div
                      className="text-[11.5px] text-[var(--xs-text-tertiary)] tabular-nums truncate"
                      title={`${cand.modelName}${cand.durationSec ? ` · ${cand.durationSec}s` : ''}`}
                    >
                      {cand.modelName}{cand.durationSec ? ` · ${cand.durationSec}s` : ''}
                    </div>
                  </div>
                  <div className="flex-1 py-3 text-[13.5px] break-words">
                    {isFailed ? (
                      <div className="text-[13px] text-[var(--xs-danger-fg)] leading-relaxed">
                        {cand.error ? `本路调用失败：${cand.error}` : '本路未返回有效正文。'}
                      </div>
                    ) : (
                      <MarkdownView content={cand.content} className="text-[13.5px]" />
                    )}
                  </div>
                  {!decided && !cancelled && (
                    <div className="pt-2.5 border-t border-[var(--xs-border)] flex justify-end">
                      <Button
                        variant={isRec && !isFailed ? 'primary' : 'outline'}
                        size="xs"
                        disabled={isFailed}
                        onClick={() => onAdopt(cand.id)}
                      >
                        <Check className="h-3 w-3" />
                        {isFailed ? '不可采用' : '采用这一路'}
                      </Button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * SLOT(T06/T08/T09/T10): 问事聊问合一主工作台。
 * 保留切走再切回时的草稿/勾选/挂载/滚动位置，同时保证跨会话严格隔离不串味。
 */
export function ConsultPage() {
  const {
    mode,
    setMode,
    horosaStatus,
    bazi,
    baziProfiles,
    activeBaziProfileId,
    pus,
    mounts,
    mountBudget,
    sessions,
    activeSessionId,
    setActiveSessionId,
    createEmptySession,
    deleteSession,
    sendMessageInActive,
    runHecanForSession,
    stopStreaming,
    streaming,
    resolveApproval,
    resolveBestOf,
    getDraft,
    updateDraft,
    setOverlays,
  } = useAppStore()
  const { pathname, navigate } = useRouter()
  const { pushToast } = useToast()

  const [historyQuery, setHistoryQuery] = useState('')
  const [searchResults, setSearchResults] = useState<typeof sessions | null>(null)
  const [puPopoverOpen, setPuPopoverOpen] = useState(false)
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null)
  const [hecanModalOpen, setHecanModalOpen] = useState(false)
  const [bestOfConfirm, setBestOfConfirm] = useState<{ sessionId: string; lanes: number; text: string } | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const sessionsRef = useRef(sessions)
  sessionsRef.current = sessions

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0] ?? null,
    [sessions, activeSessionId],
  )
  const draft = getDraft(activeSession?.id ?? '')

  const lastRouteSessionRef = useRef('')
  // 支持 /consult/<sessionId> 深链直达指定问事会话（仅在路径参数变化时同步，不覆盖侧栏切换）
  useEffect(() => {
    const m = /^\/consult\/([^/]+)/.exec(pathname)
    const routeSessionId = m ? decodeURIComponent(m[1]) : ''
    if (routeSessionId && routeSessionId !== lastRouteSessionRef.current) {
      lastRouteSessionRef.current = routeSessionId
      setActiveSessionId(routeSessionId)
    } else if (!routeSessionId) {
      lastRouteSessionRef.current = ''
    }
  }, [pathname, setActiveSessionId])

  // 恢复该会话独立的阅读滚动位置，并收起上一会话的谱弹层避免串味
  useEffect(() => {
    setPuPopoverOpen(false)
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = draft.scrollTop
  }, [activeSession?.id])

  // 后端 FTS5 + LIKE 全文检索（覆盖未展开的历史会话正文）
  useEffect(() => {
    const q = historyQuery.trim()
    if (!q) {
      setSearchResults(null)
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      api
        .listSessions(q)
        .then((res) => {
          if (cancelled) return
          const mapped = (res.sessions || []).map((s: any) => ({
            id: s.id,
            title: s.title,
            group: s.group,
            updatedAt: s.updatedAt,
            unread: s.unread,
            defaultPus: s.checkedPus || [],
            defaultMounts: s.mountedIds || [],
            hasSynastry: Boolean(s.hasSynastry),
            turnCount: s.turnCount,
            messages: sessionsRef.current.find((x) => x.id === s.id)?.messages || [],
          }))
          setSearchResults(mapped)
        })
        .catch(() => {
          if (!cancelled) setSearchResults(null)
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [historyQuery])

  const filteredSessions = useMemo(() => {
    const q = historyQuery.trim().toLowerCase()
    if (!q) return sessions
    if (searchResults !== null) return searchResults
    return sessions.filter((s) => {
      if (s.title.toLowerCase().includes(q)) return true
      return s.messages.some((m) => m.content.toLowerCase().includes(q))
    })
  }, [sessions, historyQuery, searchResults])

  const groups: Array<'今天' | '昨天' | '更早'> = ['今天', '昨天', '更早']
  const deleteTarget = sessions.find((s) => s.id === deleteTargetId) ?? null

  const togglePu = (slug: string) => {
    if (!activeSession) return
    const exists = draft.checkedPus.includes(slug)
    const next = exists ? draft.checkedPus.filter((x) => x !== slug) : [...draft.checkedPus, slug]
    updateDraft(activeSession.id, { checkedPus: next })
  }

  const handleSend = () => {
    if (streaming) return
    const text = draft.draftText.trim()
    if (!text) return
    if (draft.bestOfEnabled && activeSession) {
      setBestOfConfirm({ sessionId: activeSession.id, lanes: draft.bestOfLanes, text })
      return
    }
    sendMessageInActive(text)
    window.setTimeout(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight
      }
    }, 30)
  }

  const selectedMountCount = draft.mountedIds.length
  const latestSnapshot: ContextSnapshot | undefined =
    activeSession?.messages
      .slice()
      .reverse()
      .find((m) => m.contextSnapshot)?.contextSnapshot ??
    (activeSession
      ? {
          baseplateIncluded: bazi.established && mode !== 'coldStart',
          digaoIncluded: true,
          puTitles: pus.filter((p) => draft.checkedPus.includes(p.slug)).map((p) => p.title),
          mounts: mounts
            .filter((m) => draft.mountedIds.includes(m.id))
            .map((m) => ({ name: m.name, kind: m.kind, keptChars: m.keptChars, originalChars: m.totalChars })),
          budgetChars: mountBudget > 0 ? mountBudget : 8000,
          synastry: activeSession.synastry || null,
        }
      : undefined)

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* 左栏：历史列表 */}
      <aside className="flex w-[216px] xl:w-[256px] shrink-0 flex-col border-r border-[var(--xs-border)] bg-[var(--xs-bg-sidebar)]/55">
        <div className="p-3 space-y-2.5 border-b border-[var(--xs-border)]">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold text-[var(--xs-text-primary)]">问事记录</h1>
            <Button
              variant="primary"
              size="xs"
              onClick={() => {
                createEmptySession()
              }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              新问事
            </Button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--xs-text-muted)]" />
            <Input
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="搜索标题或正文…"
              className="h-8 pl-8 text-[12.5px]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-4">
          {mode === 'loading' ? (
            <div className="space-y-2 p-1">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : mode === 'empty' || filteredSessions.length === 0 ? (
            <div className="px-3 py-8 text-center text-[12.5px] text-[var(--xs-text-tertiary)]">
              {historyQuery ? `没有匹配「${historyQuery}」的问事。` : '还没有问事记录，点上方「新问事」开始。'}
            </div>
          ) : (
            groups.map((grp) => {
              const items = filteredSessions.filter((s) => s.group === grp)
              if (items.length === 0) return null
              return (
                <div key={grp} className="space-y-1">
                  <div className="px-2.5 py-0.5 text-[11px] font-medium text-[var(--xs-text-tertiary)]">
                    {grp}
                  </div>
                  {items.map((sess) => {
                    const active = sess.id === activeSession?.id
                    const turnCount = sess.messages.length > 0 ? Math.ceil(sess.messages.length / 2) : (sess.turnCount ?? 0)
                    return (
                      <div
                        key={sess.id}
                        className={cn(
                          'group relative rounded-[10px] border transition-all',
                          active
                            ? 'bg-[var(--xs-bg-surface)] border-[var(--xs-border-strong)] shadow-[var(--xs-shadow-xs)]'
                            : 'bg-transparent border-transparent hover:bg-[var(--xs-bg-hover)]',
                        )}
                      >
                        <div className="flex items-start gap-1">
                          <button
                            type="button"
                            onClick={() => setActiveSessionId(sess.id)}
                            aria-current={active ? 'true' : undefined}
                            className="min-w-0 flex-1 rounded-[10px] px-2.5 py-2 text-left cursor-pointer"
                          >
                            <div className="text-[13px] font-medium leading-snug text-[var(--xs-text-primary)] line-clamp-2 break-words">
                              {sess.title}
                            </div>
                            <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--xs-text-tertiary)]">
                              <span>{sess.updatedAt}</span>
                              <span className="tabular-nums">{turnCount} 轮</span>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              setDeleteTargetId(sess.id)
                            }}
                            className="mt-1.5 mr-1.5 opacity-0 group-hover:opacity-100 focus:opacity-100 rounded p-1 text-[var(--xs-text-muted)] hover:text-[var(--xs-danger-fg)] cursor-pointer transition-opacity shrink-0"
                            aria-label={`删除 ${sess.title}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })
          )}
        </div>
      </aside>

      {/* 主栏：聊问合一对话工作台 */}
      <section className="flex-1 min-w-0 flex flex-col bg-[var(--xs-bg-app)]">
        {/* 顶栏 */}
        <header className="flex flex-nowrap items-center justify-between gap-3 border-b border-[var(--xs-border)] bg-[var(--xs-bg-surface)]/80 backdrop-blur-sm px-5 py-3 shrink-0">
          <div className="min-w-0 flex-1">
            <h2
              className="truncate text-[15.5px] font-semibold text-[var(--xs-text-primary)]"
              title={mode === 'empty' || !activeSession ? '新建问事' : activeSession.title}
            >
              {mode === 'empty' || !activeSession ? '新建问事' : activeSession.title}
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {draft.bestOfEnabled && (
              <Badge tone="brand">
                <Scale className="h-3 w-3" />
                多 AI 合参（输出层） · {draft.bestOfLanes} 路
              </Badge>
            )}
            <Button
              variant="outline"
              size="xs"
              disabled={!activeSession || !activeSession.messages.some((m) => m.role === 'assistant' && m.status !== 'error' && !m.error && m.content.trim().length > 0)}
              onClick={() =>
                activeSession && setOverlays((p) => ({ ...p, sedimentSessionId: activeSession.id }))
              }
            >
              <ArchiveRestore className="h-3.5 w-3.5" />
              沉淀到谱
            </Button>
          </div>
        </header>

        {/* 对话流 */}
        <div
          ref={scrollRef}
          onScroll={(e) => {
            if (!activeSession) return
            updateDraft(activeSession.id, { scrollTop: e.currentTarget.scrollTop })
          }}
          className="flex-1 overflow-y-auto px-5 py-5 lg:px-8"
        >
          <div className="mx-auto max-w-[920px] space-y-5">
            {mode === 'noModel' && (
              <Banner
                tone="warning"
                title="尚未配置 AI 模型"
                action={
                  <Button variant="outline" size="xs" onClick={() => navigate('/settings/models')}>
                    前往配置
                  </Button>
                }
              >
                配置完成后才能发起真实流式问答。你仍可先整理要勾选的谱和挂载项。
              </Banner>
            )}

            {mode === 'error' && (
              <Banner
                tone="danger"
                title="本轮生成中断（网络或服务异常）"
                action={
                  <Button variant="outline" size="xs" onClick={() => setMode('normal')}>
                    重试本轮
                  </Button>
                }
              >
                你尚未发送的草稿内容已完整保留在下方输入框中，不会丢失。
              </Banner>
            )}

            {activeSession && (mode !== 'empty' || Boolean(latestSnapshot?.synastry)) && <ContextCapsule snapshot={latestSnapshot} />}

            {mode === 'loading' ? (
              <div className="space-y-4 pt-2">
                <Skeleton className="h-16 w-2/3 ml-auto" />
                <Skeleton className="h-36 w-full" />
              </div>
            ) : mode === 'empty' || !activeSession || activeSession.messages.length === 0 ? (
              <EmptyState
                className="mt-8"
                icon={<Sparkles className="h-5 w-5" />}
                title={activeSession?.synastry ? '已带入合盘对照依据，直接提问即可' : '带着问题直接开问'}
                description={
                  activeSession?.synastry
                    ? '上方「本次依据」胶囊已独立保存参与人、关系、出生口径与分析依据（不会伪装成你的消息）。继续追问或开启多 AI 合参都会自动携带此依据。'
                    : '每次问事默认带上先天底座与底稿。你可以按需勾选谱、临时挂载工作区或开启多 AI 合参对比。'
                }
              />
            ) : (
              activeSession.messages.map((msg: ChatMessage) => (
                <div
                  key={msg.id}
                  className={cn(
                    'flex flex-col gap-2',
                    msg.role === 'user' ? 'items-end' : 'items-start',
                  )}
                >
                  <div className="text-[11px] text-[var(--xs-text-tertiary)] px-1">
                    {msg.role === 'user' ? '你' : '玄枢'} · {msg.createdAt}
                  </div>

                  {msg.role === 'user' ? (
                    <div className="max-w-[82%] rounded-[16px] rounded-tr-[4px] bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] px-4 py-3 text-[14.5px] leading-relaxed shadow-[var(--xs-shadow-xs)]">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full space-y-2.5">
                      {!msg.hecan && msg.toolCalls && msg.toolCalls.length > 0 && (
                        <div className="space-y-1.5">
                          {msg.toolCalls.map((tc) => <ToolCallStrip key={tc.id} item={tc} />)}
                        </div>
                      )}

                      {msg.hecan ? (
                        <HecanCard hecan={msg.hecan} />
                      ) : (
                      <div
                        className={cn(
                          'rounded-[14px] border px-5 py-4 shadow-[var(--xs-shadow-xs)]',
                          msg.status === 'error' || msg.error
                            ? 'border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/35'
                            : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)]',
                        )}
                      >
                        {(msg.status === 'error' || msg.error) && (
                          <div className="mb-2">
                            <Badge tone="danger">本轮未完成</Badge>
                          </div>
                        )}
                        {!msg.content && msg.id.startsWith('tmp-a-') ? (
                          <div className="flex items-center gap-2.5 py-0.5 text-[13.5px] text-[var(--xs-text-tertiary)]">
                            <span className="inline-block h-2 w-2 rounded-full bg-[var(--xs-brand)] animate-pulse" />
                            <span>
                              {msg.reasoningChars && msg.reasoningChars > 0
                                ? `正在思考并组织回答…（已思考约 ${msg.reasoningChars} 字）`
                                : '正在思考并组织回答…'}
                            </span>
                          </div>
                        ) : msg.bestOf && isRedundantBestOfIntro(msg.content) ? null : (
                          <MarkdownView content={msg.content} />
                        )}

                        {msg.approval && (
                          <div className="mt-4 rounded-[12px] border border-[var(--xs-baseplate-border)] bg-[var(--xs-baseplate-bg)]/45 p-3.5 space-y-2.5">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--xs-text-primary)]">
                                <ShieldCheck className="h-4 w-4 text-[var(--xs-baseplate-fg)]" />
                                <span>{msg.approval.actionTitle}</span>
                              </div>
                              {msg.approval.decision === 'allowed_once' && <Badge tone="success">已允许一次</Badge>}
                              {msg.approval.decision === 'denied' && <Badge tone="danger">已拒绝 · 未执行</Badge>}
                              {msg.approval.decision === 'pending' && <Badge tone="warning">待你拍板</Badge>}
                            </div>
                            <p className="text-[12.5px] text-[var(--xs-text-secondary)]">{msg.approval.targetDesc}</p>
                            <pre className="overflow-x-auto rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-2.5 font-mono text-[12px] leading-relaxed text-[var(--xs-diff-add-fg)]">
                              {msg.approval.diffPreview}
                            </pre>
                            {msg.approval.decision === 'pending' && (
                              <div className="flex items-center justify-end gap-2 pt-1">
                                <Button
                                  variant="danger"
                                  size="xs"
                                  onClick={() => resolveApproval(activeSession.id, msg.id, 'denied')}
                                >
                                  <X className="h-3.5 w-3.5" />
                                  拒绝
                                </Button>
                                <Button
                                  variant="primary"
                                  size="xs"
                                  onClick={() => {
                                    resolveApproval(activeSession.id, msg.id, 'allowed_once')
                                    pushToast({ tone: 'success', title: '已允许一次', description: '已记录本次执行授权决策。' })
                                  }}
                                >
                                  <Check className="h-3.5 w-3.5" />
                                  允许一次
                                </Button>
                              </div>
                            )}
                          </div>
                        )}

                        {msg.bestOf && (
                          <BestOfBlock
                            round={msg.bestOf}
                            onAdopt={async (candidateId) => {
                              try {
                                await resolveBestOf(activeSession.id, msg.id, { type: 'adopt', candidateId })
                                pushToast({ tone: 'success', title: '已采用所选候选', description: '其余候选已折叠保留供随时回看。' })
                              } catch (err) {
                                pushToast({ tone: 'danger', title: '采用失败', description: err instanceof Error ? err.message : String(err) })
                              }
                            }}
                            onMerge={async () => {
                              try {
                                await resolveBestOf(activeSession.id, msg.id, { type: 'merge' })
                                pushToast({ tone: 'success', title: '已生成合并稿' })
                              } catch (err) {
                                pushToast({ tone: 'danger', title: '合并失败', description: err instanceof Error ? err.message : String(err) })
                              }
                            }}
                            onReject={async () => {
                              try {
                                await resolveBestOf(activeSession.id, msg.id, { type: 'reject' })
                                pushToast({ tone: 'info', title: '已否决本轮合参', description: '历史后续轮次不携带本轮候选正文。' })
                              } catch (err) {
                                pushToast({ tone: 'danger', title: '操作失败', description: err instanceof Error ? err.message : String(err) })
                              }
                            }}
                          />
                        )}
                      </div>
                      )}

                      {msg.content && (
                        <div className="flex items-center gap-1 px-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              navigator.clipboard?.writeText(msg.content).catch(() => {})
                              pushToast({ tone: 'success', title: '已复制回应正文' })
                            }}
                          >
                            <Copy className="h-3 w-3" />
                            复制
                          </Button>
                          {msg.status !== 'error' && !msg.error && (
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setOverlays((p) => ({ ...p, sedimentSessionId: activeSession.id }))}
                            >
                              <ArchiveRestore className="h-3 w-3" />
                              沉淀到谱
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* 底部输入坞：谱弹层 + 临时挂载 + 合参开关 */}
        <div className="border-t border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-5 py-3.5 lg:px-8 shrink-0">
          <div className="mx-auto max-w-[920px] space-y-2.5">
            {/* 工具条 */}
            <div className="relative flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {/* 谱勾选弹层触发 */}
                <div className="relative">
                  <Button
                    variant={draft.checkedPus.length > 0 ? 'secondary' : 'outline'}
                    size="xs"
                    onClick={() => setPuPopoverOpen((p) => !p)}
                  >
                    <BookMarked className="h-3.5 w-3.5 text-[var(--xs-brand)]" />
                    谱（{draft.checkedPus.length}）
                  </Button>
                  {puPopoverOpen && (
                    <div className="absolute bottom-9 left-0 z-30 w-[320px] rounded-[14px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-overlay)] p-3 shadow-[var(--xs-shadow-lg)] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[12.5px] font-semibold">勾选本轮携带的谱</span>
                        <button
                          type="button"
                          onClick={() => setPuPopoverOpen(false)}
                          className="text-[var(--xs-text-tertiary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
                          aria-label="收起谱选择"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[var(--xs-text-tertiary)]">默认在场 · 不可关</div>
                        <div className="flex items-center justify-between rounded-lg bg-[var(--xs-bg-locked)] border border-[var(--xs-border)] px-2.5 py-1.5 text-[12px] text-[var(--xs-text-secondary)]">
                          <span>八字底座 &amp; 底稿</span>
                          <Lock className="h-3 w-3 opacity-70" />
                        </div>
                      </div>
                      <div className="space-y-1 max-h-[200px] overflow-y-auto">
                        <div className="text-[11px] text-[var(--xs-text-tertiary)]">我的谱（不含工作区与藏库）</div>
                        {pus.map((pu) => {
                          const checked = draft.checkedPus.includes(pu.slug)
                          return (
                            <label
                              key={pu.slug}
                              className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] hover:bg-[var(--xs-bg-hover)] cursor-pointer"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => togglePu(pu.slug)}
                                  className="accent-[var(--xs-brand)]"
                                />
                                <span className="truncate">{pu.title}</span>
                              </span>
                              <Badge tone={pu.level === 'base' ? 'brand' : 'neutral'}>
                                {pu.level === 'base' ? '基础' : '可选'}
                              </Badge>
                            </label>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* 临时挂载触发 */}
                <Button
                  variant={selectedMountCount > 0 ? 'secondary' : 'outline'}
                  size="xs"
                  onClick={() => setOverlays((p) => ({ ...p, mountDrawerOpen: true }))}
                >
                  <Paperclip className="h-3.5 w-3.5 text-[var(--xs-nonpu-fg)]" />
                  临时挂载{selectedMountCount > 0 ? `（${selectedMountCount}）` : ''}
                </Button>

                {/* 自动调用底座技法开关（按轮控制） */}
                <Button
                  variant={draft.autoTools ? 'secondary' : 'outline'}
                  size="xs"
                  aria-pressed={draft.autoTools}
                  title={
                    draft.autoTools
                      ? (horosaStatus?.verdict === 'horosa-ready'
                          ? '本轮允许按需调用玄学底座只读技法并落盘依据卡'
                          : '已开启按需调用；当前底座未启动，不会编造排盘结果')
                      : '本轮已关闭自动调用底座技法'
                  }
                  onClick={() =>
                    activeSession && updateDraft(activeSession.id, { autoTools: !draft.autoTools, autoToolsTouched: true })
                  }
                >
                  <Sparkles className={cn('h-3.5 w-3.5', draft.autoTools ? 'text-[var(--xs-baseplate-fg)]' : 'text-[var(--xs-text-muted)]')} />
                  {draft.autoTools
                    ? (horosaStatus?.verdict === 'horosa-ready' ? '底座技法' : '底座技法 · 待启动')
                    : '底座技法 · 已关'}
                </Button>

                {/* 底座 · 多技法合参（证据层显式触发，区别于输出层「多 AI 合参」） */}
                <Button
                  variant="outline"
                  size="xs"
                  disabled={streaming}
                  title="证据层：显式调用玄学底座多套只读术数并行核验，并披露收敛、分歧与口径冲突"
                  onClick={() => setHecanModalOpen(true)}
                >
                  <Compass className="h-3.5 w-3.5 text-[var(--xs-baseplate-fg)]" />
                  底座 · 多技法合参
                </Button>

                {/* 多 AI 合参开关（输出层：多模型/多视角并行） */}
                <Button
                  variant={draft.bestOfEnabled ? 'primary' : 'outline'}
                  size="xs"
                  title="输出层：同一问题交给多路 AI/视角并排生成，并由你拍板采用、合并或否决"
                  onClick={() =>
                    activeSession && updateDraft(activeSession.id, { bestOfEnabled: !draft.bestOfEnabled })
                  }
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  多 AI 合参（输出层）
                </Button>

                {draft.bestOfEnabled && (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-1.5 py-0.5 text-[11.5px]">
                    {[2, 3, 4].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => activeSession && updateDraft(activeSession.id, { bestOfLanes: n })}
                        className={cn(
                          'rounded px-1.5 py-0.5 cursor-pointer tabular-nums',
                          draft.bestOfLanes === n
                            ? 'bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] font-medium'
                            : 'text-[var(--xs-text-secondary)]',
                        )}
                      >
                        {n}路
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <span className="text-[11.5px] text-[var(--xs-text-tertiary)] hidden sm:inline">
                Enter 发送 · Shift+Enter 换行
              </span>
            </div>

            {/* 输入框 */}
            <div className="relative">
              <Textarea
                rows={2}
                value={draft.draftText}
                onChange={(e) => activeSession && updateDraft(activeSession.id, { draftText: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSend()
                  }
                }}
                placeholder={
                  draft.bestOfEnabled
                    ? `输入问题，将同时交由 ${draft.bestOfLanes} 路视角并排回答…`
                    : '继续追问，或描述你要理清的处境…'
                }
                className="pr-24 min-h-[72px]"
              />
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                {streaming ? (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      stopStreaming()
                      pushToast({ tone: 'info', title: '已停止生成' })
                    }}
                  >
                    <X className="h-3.5 w-3.5" />
                    停止
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={!draft.draftText.trim()}
                    onClick={handleSend}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {draft.bestOfEnabled ? `发起 ${draft.bestOfLanes} 路多 AI 合参` : '发送'}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(bestOfConfirm)}
        onClose={() => setBestOfConfirm(null)}
        onConfirm={() => {
          const snap = bestOfConfirm
          setBestOfConfirm(null)
          if (!snap) return
          if (snap.sessionId !== activeSessionId) setActiveSessionId(snap.sessionId)
          sendMessageInActive(snap.text)
          window.setTimeout(() => {
            if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
          }, 30)
        }}
        title={`确认发起 ${bestOfConfirm?.lanes ?? draft.bestOfLanes} 路多 AI 合参（输出层）？`}
        description={
          <>
            本次属于<strong>输出层 · 多模型并行</strong>，将并发调用 <strong>{bestOfConfirm?.lanes ?? draft.bestOfLanes}</strong> 路独立视角 + <strong>1</strong> 次判官择优（判官不携带临时挂载数据），约产生 <strong>{(bestOfConfirm?.lanes ?? draft.bestOfLanes) + 1}</strong> 次模型调用开销。最终仍由你拍板「采用 / 合并 / 否决」。
          </>
        }
        confirmLabel="确认发起多 AI 合参"
      />

      <HecanLaunchModal
        open={hecanModalOpen}
        onClose={() => setHecanModalOpen(false)}
        defaultQuery={draft.draftText}
        horosaReady={horosaStatus?.verdict === 'horosa-ready'}
        profiles={baziProfiles}
        activeProfileId={activeBaziProfileId}
        submitting={streaming}
        onSubmit={async (payload) => {
          setHecanModalOpen(false)
          try {
            const res = await runHecanForSession(payload)
            if (activeSession && draft.draftText.trim() === payload.query.trim()) {
              updateDraft(activeSession.id, { draftText: '' })
            }
            if (res.status === 'offline') {
              pushToast({
                tone: 'warning',
                title: '玄学底座当前未就绪',
                description: res.hecan?.recoveryHint || '已诚实记录离线状态，未编造结果。',
              })
            } else if (res.hecan?.absentCount > 0) {
              pushToast({
                tone: 'warning',
                title: `已完成 ${res.hecan.succeededCount}/${res.hecan.totalCount} 路技法`,
                description: `缺席 ${res.hecan.absentCount} 路，已在依据卡中如实披露。`,
              })
            } else {
              pushToast({
                tone: 'success',
                title: '底座多技法合参已完成',
                description: '收敛判断、分歧与各路依据卡已写入对话流。',
              })
            }
            window.setTimeout(() => {
              if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
            }, 30)
          } catch (err) {
            pushToast({
              tone: 'danger',
              title: '发起多技法合参失败',
              description: err instanceof Error ? err.message : String(err),
            })
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTargetId(null)}
        onConfirm={async () => {
          if (!deleteTarget) return
          try {
            await deleteSession(deleteTarget.id)
            pushToast({ tone: 'info', title: '已删除问事记录' })
          } catch (err) {
            pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
          }
        }}
        title="确认删除这场问事？"
        description={
          <>
            删除「<strong>{deleteTarget?.title}</strong>」后，其对话与依据记录将从列表中移除（不影响已沉淀到谱的内容）。
          </>
        }
        confirmLabel="删除"
        danger
      />
    </div>
  )
}
