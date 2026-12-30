import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowUpRight,
  Code2,
  Eye,
  FileText,
  History,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/app-store'
import { formatLocalTime } from '../lib/format'
import { useRouter } from '../router'
import { useToast } from '../components/ui/ToastProvider'
import type { ArchiveTab, SuijiEntry } from '../types/domain'
import { MingpanBoard } from '../components/MingpanBoard'
import { SynastryPanel } from '../components/SynastryPanel'
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  SegmentedTabs,
  Skeleton,
} from '../components/ui/primitives'

function tabFromPath(pathname: string): ArchiveTab {
  if (pathname.includes('/pu')) return 'pu'
  if (pathname.includes('/shiji')) return 'shiji'
  if (pathname.includes('/mingpan')) return 'mingpan'
  return 'digao'
}

/**
 * SLOT(T03/T05/T07): 档案四 Tab（底稿 / 谱 / 事记 / 命盘）。
 */
export function ArchivePage() {
  const { pathname, navigate } = useRouter()
  const {
    mode,
    bazi,
    baziProfiles,
    activeBaziProfileId,
    recastBazi,
    switchBaziProfile,
    deleteBaziProfile,
    pus,
    digaoSegments,
    digaoRawMd,
    digaoNote,
    digaoRefreshing,
    digaoUpdatedAt,
    refreshDigao,
    shiji,
    deleteShiji,
    restoreShiji,
    setOverlays,
    createSessionFromPrompt,
    registerCreatedSession,
  } = useAppStore()
  const { pushToast } = useToast()

  const activeTab = tabFromPath(pathname)
  const [rawMdOpen, setRawMdOpen] = useState(false)
  const [puQuery, setPuQuery] = useState('')
  const [puLevelFilter, setPuLevelFilter] = useState<'all' | 'base' | 'optional'>('all')
  const [shijiView, setShijiView] = useState<'active' | 'deleted'>('active')
  const [confirmShijiDeleteId, setConfirmShijiDeleteId] = useState<string | null>(null)
  const [suijiEntries, setSuijiEntries] = useState<SuijiEntry[]>([])
  const [suijiLoading, setSuijiLoading] = useState(true)
  const [suijiError, setSuijiError] = useState<string | null>(null)
  const [suijiFrom, setSuijiFrom] = useState('')
  const [suijiTo, setSuijiTo] = useState('')
  const [suijiQuery, setSuijiQuery] = useState('')
  const [suijiDebouncedQuery, setSuijiDebouncedQuery] = useState('')

  useEffect(() => {
    const timer = window.setTimeout(() => setSuijiDebouncedQuery(suijiQuery.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [suijiQuery])

  const loadSuiji = useCallback(async (signal?: AbortSignal) => {
    setSuijiLoading(true)
    setSuijiError(null)
    try {
      const res = await api.fetchSuiji({
        profileId: 'self',
        from: suijiFrom || undefined,
        to: suijiTo || undefined,
        q: suijiDebouncedQuery || undefined,
        limit: 50,
      })
      if (signal?.aborted) return
      setSuijiEntries(res.entries)
    } catch (err) {
      if (signal?.aborted) return
      setSuijiError(err instanceof Error ? err.message : String(err))
    } finally {
      if (!signal?.aborted) setSuijiLoading(false)
    }
  }, [suijiFrom, suijiTo, suijiDebouncedQuery])

  useEffect(() => {
    const ctrl = new AbortController()
    void loadSuiji(ctrl.signal)
    return () => ctrl.abort()
  }, [loadSuiji])

  const hasSuijiFilters = Boolean(suijiFrom || suijiTo || suijiQuery.trim())
  const openEditBirthWizard = () =>
    setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: true, baziWizardIsNew: false }))
  const openAddBirthWizard = () =>
    setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false, baziWizardIsNew: true }))

  const filteredPus = useMemo(() => {
    const q = puQuery.trim().toLowerCase()
    return pus.filter((p) => {
      if (puLevelFilter !== 'all' && p.level !== puLevelFilter) return false
      if (!q) return true
      return `${p.title} ${p.description} ${p.summary}`.toLowerCase().includes(q)
    })
  }, [pus, puQuery, puLevelFilter])

  const basePus = filteredPus.filter((p) => p.level === 'base')
  const optPus = filteredPus.filter((p) => p.level === 'optional')

  const activeShiji = shiji.filter((e) => !e.deleted)
  const deletedShiji = shiji.filter((e) => e.deleted)
  const targetShijiDelete = shiji.find((e) => e.id === confirmShijiDeleteId) ?? null

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[960px] px-6 py-8 lg:px-10 space-y-6">
        <header className="flex flex-wrap lg:flex-nowrap items-end justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="font-serif-xs text-[28px] font-semibold leading-tight text-[var(--xs-text-primary)]">
              档案
            </h1>
            <p className="mt-1 text-[13.5px] text-[var(--xs-text-secondary)]">
              这里存放会进入对话理解的个人背景；本地私密文件请前往「藏库」。
            </p>
          </div>
          <SegmentedTabs<ArchiveTab>
            className="shrink-0"
            value={activeTab}
            onChange={(next) => navigate(`/archive/${next}`)}
            items={[
              { id: 'digao', label: '底稿' },
              { id: 'pu', label: '谱', count: pus.length },
              { id: 'shiji', label: '事记', count: activeShiji.length },
              { id: 'mingpan', label: '命盘' },
            ]}
          />
        </header>

        {/* ─────────── 底稿 Tab ─────────── */}
        {activeTab === 'digao' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge tone="digao"><Lock className="h-3 w-3" />纯派生 · 不可手改</Badge>
                <span className="text-[12.5px] text-[var(--xs-text-tertiary)]">
                  最近生成：{digaoUpdatedAt}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="xs" onClick={() => setRawMdOpen((p) => !p)}>
                  {rawMdOpen ? <Eye className="h-3.5 w-3.5" /> : <Code2 className="h-3.5 w-3.5" />}
                  {rawMdOpen ? '阅读视图' : '原始文档'}
                </Button>
                <Button
                  variant="primary"
                  size="xs"
                  onClick={async () => {
                    try {
                      await refreshDigao()
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '刷新底稿失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                  disabled={digaoRefreshing}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${digaoRefreshing ? 'animate-spin' : ''}`} />
                  {digaoRefreshing ? '正在刷新…' : '刷新底稿'}
                </Button>
              </div>
            </div>

            <Banner tone="info" title="要改就改源头">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-1">
                <button type="button" onClick={() => navigate('/archive/pu')} className="inline-flex items-center gap-1 underline underline-offset-2 cursor-pointer">
                  修改谱 <ArrowUpRight className="h-3 w-3" />
                </button>
                <button type="button" onClick={() => navigate('/settings/scan')} className="inline-flex items-center gap-1 underline underline-offset-2 cursor-pointer">
                  管理扫描目录 <ArrowUpRight className="h-3 w-3" />
                </button>
                <button type="button" onClick={() => navigate('/workshop')} className="inline-flex items-center gap-1 underline underline-offset-2 cursor-pointer">
                  调整配方 <ArrowUpRight className="h-3 w-3" />
                </button>
                <button type="button" onClick={() => navigate('/archive/shiji')} className="inline-flex items-center gap-1 underline underline-offset-2 cursor-pointer">
                  管理事记 <ArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            </Banner>

            {digaoNote && !rawMdOpen && (
              <Banner tone="warning" title="底稿提炼说明">
                {digaoNote}
              </Banner>
            )}

            {mode === 'loading' ? (
              <div className="space-y-3">
                <Skeleton className="h-28 w-full" />
                <Skeleton className="h-28 w-full" />
              </div>
            ) : digaoSegments.length === 0 ? (
              <EmptyState
                icon={<FileText className="h-5 w-5" />}
                title="目前只有规则骨架"
                description="还没有基础级谱或扫描出的事记材料，或者 AI 提炼暂不可用。先创建一份基础谱或配置扫描目录即可丰富底稿。"
                action={<Button variant="outline" size="sm" onClick={() => navigate('/archive/pu')}>去创建谱</Button>}
              />
            ) : rawMdOpen ? (
              <Card className="p-5 bg-[var(--xs-bg-inset)]">
                <pre className="whitespace-pre-wrap font-mono text-[13px] leading-relaxed text-[var(--xs-text-primary)]">
                  {digaoRawMd}
                </pre>
              </Card>
            ) : (
              <div className="grid grid-cols-1 gap-5">
                {(['recent', 'past'] as const).map((section) => {
                  const items = digaoSegments.filter((s) => s.section === section)
                  return (
                    <Card key={section} className="p-5 space-y-4">
                      <div className="flex items-center justify-between border-b border-[var(--xs-border)] pb-3">
                        <h2 className="text-[16px] font-semibold">
                          {section === 'recent' ? '最近在做什么' : '曾经做过什么'}
                        </h2>
                        <span className="text-[12px] text-[var(--xs-text-tertiary)]">
                          {section === 'recent' ? '当下状态与正在推进的主线' : '来自自动扫描的事记汇总'}
                        </span>
                      </div>
                      <div className="space-y-3.5">
                        {items.map((seg) => (
                          <div key={seg.id} className="rounded-[12px] bg-[var(--xs-bg-readonly)] border border-[var(--xs-border-subtle)] p-4 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Badge tone={seg.source === '谱' ? 'brand' : seg.source === '事记' ? 'baseplate' : 'nonpu'}>
                                  来源：{seg.source}
                                </Badge>
                                <span className="text-[12.5px] text-[var(--xs-text-tertiary)]">{seg.sourceLabel}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => navigate(seg.sourceHref)}
                                className="inline-flex items-center gap-0.5 text-[12px] text-[var(--xs-brand)] hover:underline cursor-pointer"
                              >
                                去源头查看
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            </div>
                            <p className="text-[14px] leading-relaxed text-[var(--xs-text-primary)]">{seg.text}</p>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ─────────── 谱 Tab ─────────── */}
        {activeTab === 'pu' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
                <div className="relative flex-1 max-w-[300px]">
                  <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--xs-text-muted)]" />
                  <Input
                    value={puQuery}
                    onChange={(e) => setPuQuery(e.target.value)}
                    placeholder="搜索谱名或摘要…"
                    className="pl-9"
                  />
                </div>
                <SegmentedTabs<'all' | 'base' | 'optional'>
                  value={puLevelFilter}
                  onChange={setPuLevelFilter}
                  items={[
                    { id: 'all', label: '全部' },
                    { id: 'base', label: '基础级' },
                    { id: 'optional', label: '可选级' },
                  ]}
                />
              </div>
              <Button variant="primary" size="sm" onClick={() => setOverlays((p) => ({ ...p, puCreateOpen: true }))}>
                <Plus className="h-4 w-4" />
                创建新谱
              </Button>
            </div>

            <Banner tone="readonly">
              谱是关于「你是什么」的信息型资料，不承担执行逻辑；外部工作区、配方与本地藏库都不列在这里。
            </Banner>

            {/* 恒在场的底座与底稿提示 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Card
                role="button"
                tabIndex={0}
                className="p-4 flex items-center justify-between gap-3 bg-[var(--xs-baseplate-bg)]/45 border-[var(--xs-baseplate-border)] cursor-pointer hover:shadow-[var(--xs-shadow-sm)] transition-all"
                onClick={() => navigate('/archive/mingpan')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    navigate('/archive/mingpan')
                  }
                }}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[14px]">八字底座</span>
                    <Badge tone="baseplate" className="shrink-0"><Lock className="h-3 w-3" />默认在场 · 不可删</Badge>
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--xs-text-secondary)] break-words">
                    {bazi.established ? `${bazi.dayMaster} · ${bazi.pattern}` : '尚未立盘，点击查看或录入'}
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 text-[var(--xs-baseplate-fg)] shrink-0" />
              </Card>

              <Card
                role="button"
                tabIndex={0}
                className="p-4 flex items-center justify-between gap-3 bg-[var(--xs-digao-bg)]/50 border-[var(--xs-digao-border)] cursor-pointer hover:shadow-[var(--xs-shadow-sm)] transition-all"
                onClick={() => navigate('/archive/digao')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    navigate('/archive/digao')
                  }
                }}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[14px]">底稿</span>
                    <Badge tone="digao" className="shrink-0"><Lock className="h-3 w-3" />默认在场 · 纯派生</Badge>
                  </div>
                  <div className="mt-1 text-[12.5px] text-[var(--xs-text-secondary)]">最近更新：{digaoUpdatedAt}</div>
                </div>
                <ArrowUpRight className="h-4 w-4 text-[var(--xs-digao-fg)] shrink-0" />
              </Card>
            </div>

            {mode === 'empty' || filteredPus.length === 0 ? (
              <EmptyState
                icon={<Sparkles className="h-5 w-5" />}
                title="没有找到匹配的谱"
                description="你可以点右上角「创建新谱」，由 AI 辅助整理出结构化草稿，经你确认后写入。"
                action={<Button variant="primary" size="sm" onClick={() => setOverlays((p) => ({ ...p, puCreateOpen: true }))}>创建新谱</Button>}
              />
            ) : (
              <div className="space-y-5">
                {basePus.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-[13.5px] font-semibold text-[var(--xs-text-secondary)]">
                      基础输入级（进底稿提炼源）
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {basePus.map((pu) => (
                        <Card
                          key={pu.slug}
                          role="button"
                          tabIndex={0}
                          className="p-4 hover:border-[var(--xs-brand-border)] hover:shadow-[var(--xs-shadow-sm)] transition-all cursor-pointer space-y-2"
                          onClick={() => setOverlays((p) => ({ ...p, puEditSlug: pu.slug }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setOverlays((p) => ({ ...p, puEditSlug: pu.slug }))
                            }
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="min-w-0 text-[15px] font-semibold text-[var(--xs-text-primary)] break-words">{pu.title}</h3>
                            <Badge tone="brand" className="shrink-0">基础</Badge>
                          </div>
                          <p className="text-[13px] leading-relaxed text-[var(--xs-text-secondary)] line-clamp-2">
                            {pu.summary}
                          </p>
                          <div className="pt-1 flex items-center justify-between text-[11.5px] text-[var(--xs-text-tertiary)]">
                            <span>来源：{pu.source}</span>
                            <span className="tabular-nums">{pu.charCount} 字 · {formatLocalTime(pu.updatedAt)}</span>
                          </div>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}

                {optPus.length > 0 && (
                  <section className="space-y-2.5">
                    <h2 className="text-[13.5px] font-semibold text-[var(--xs-text-secondary)]">
                      可选输入级（问事按需勾选）
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      {optPus.map((pu) => (
                        <Card
                          key={pu.slug}
                          role="button"
                          tabIndex={0}
                          className="p-4 hover:border-[var(--xs-border-strong)] hover:shadow-[var(--xs-shadow-sm)] transition-all cursor-pointer space-y-2"
                          onClick={() => setOverlays((p) => ({ ...p, puEditSlug: pu.slug }))}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setOverlays((p) => ({ ...p, puEditSlug: pu.slug }))
                            }
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="min-w-0 text-[15px] font-semibold text-[var(--xs-text-primary)] break-words">{pu.title}</h3>
                            <Badge tone="neutral" className="shrink-0">可选</Badge>
                          </div>
                          <p className="text-[13px] leading-relaxed text-[var(--xs-text-secondary)] line-clamp-2">
                            {pu.summary}
                          </p>
                          <div className="pt-1 flex items-center justify-between text-[11.5px] text-[var(--xs-text-tertiary)]">
                            <span>来源：{pu.source}</span>
                            <span className="tabular-nums">{pu.charCount} 字 · {formatLocalTime(pu.updatedAt)}</span>
                          </div>
                        </Card>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}

        {/* ─────────── 事记 Tab ─────────── */}
        {activeTab === 'shiji' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedTabs<'active' | 'deleted'>
                value={shijiView}
                onChange={setShijiView}
                items={[
                  { id: 'active', label: '活跃事记', count: activeShiji.length },
                  { id: 'deleted', label: '已删除（可恢复）', count: deletedShiji.length },
                ]}
              />
              <Button variant="outline" size="xs" onClick={() => navigate('/settings/scan')}>
                管理扫描目录
              </Button>
            </div>

            <Banner tone="readonly">
              每个项目一条短记录，只记录概况与日期区间，不读代码正文。原目录移除后会标为「已冻结」；手动删除后会阻止它再次自动生成，随时可从已删除视图恢复。
            </Banner>

            {(shijiView === 'active' ? activeShiji : deletedShiji).length === 0 ? (
              <EmptyState
                icon={<History className="h-5 w-5" />}
                title={shijiView === 'active' ? '还没有活跃事记' : '已删除列表为空'}
                description={shijiView === 'active' ? '前往「设置 → 扫描目录」添加本地项目目录后会自动生成。' : '被手动删除的事记会出现在这里并支持一键恢复。'}
              />
            ) : (
              <div className="space-y-3">
                {(shijiView === 'active' ? activeShiji : deletedShiji).map((entry) => (
                  <Card key={entry.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-mono text-[14.5px] font-semibold text-[var(--xs-text-primary)] break-words">
                          {entry.projectName}
                        </h3>
                        {entry.frozen && <Badge tone="warning">已冻结</Badge>}
                        {entry.deleted && <Badge tone="neutral">已删除 · 不再自动重生</Badge>}
                      </div>
                      <p className="text-[13.5px] leading-relaxed text-[var(--xs-text-secondary)] break-words">
                        {entry.summary}
                      </p>
                      <div className="text-[12px] text-[var(--xs-text-tertiary)] tabular-nums">
                        {entry.firstSeen} ～ {entry.lastActive} · 依据 {entry.evidenceCount} 处
                        {entry.deletedAt ? ` · 删除于 ${entry.deletedAt}` : ''}
                      </div>
                    </div>
                    <div className="shrink-0">
                      {entry.deleted ? (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={async () => {
                            try {
                              await restoreShiji(entry.id)
                              pushToast({ tone: 'success', title: `已恢复「${entry.projectName}」` })
                            } catch (err) {
                              pushToast({ tone: 'danger', title: '恢复失败', description: err instanceof Error ? err.message : String(err) })
                            }
                          }}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          恢复
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setConfirmShijiDeleteId(entry.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          删除
                        </Button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─────────── 命盘 Tab ─────────── */}
        {activeTab === 'mingpan' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Badge tone="readonly"><Lock className="h-3 w-3" />只读 · 由出生信息与玄学底座生成</Badge>
              {!bazi.established && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false }))}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  立即录入出生信息
                </Button>
              )}
            </div>

            {!bazi.established ? (
              <EmptyState
                icon={<Sparkles className="h-5 w-5" />}
                title="尚未立起先天命盘"
                description="录入出生时刻与出生地点后，系统会自动计算真太阳时并点亮你的四柱命盘。"
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false }))}
                  >
                    立即录入出生信息
                  </Button>
                }
              />
            ) : (
              <>
                <MingpanBoard
                  bazi={bazi}
                  profiles={baziProfiles}
                  onSwitchProfile={async (id) => {
                    try {
                      await switchBaziProfile(id)
                      pushToast({ tone: 'success', title: '已切换当前命盘档案' })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '切换失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                  onAddProfile={openAddBirthWizard}
                  onDeleteProfile={async (id) => {
                    try {
                      await deleteBaziProfile(id)
                      pushToast({ tone: 'info', title: '已删除命盘档案' })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                  onRecast={async () => {
                    pushToast({ tone: 'info', title: '正在启动玄学底座并出盘…', description: '首次启动可能需要 10–30 秒。' })
                    try {
                      const res: any = await recastBazi()
                      pushToast({
                        tone: res?.horosaUsed ? 'success' : 'warning',
                        title: res?.horosaUsed ? '命盘已生成' : '仍未完成出盘',
                        description: res?.message || '已更新四柱与真太阳时。',
                      })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '出盘失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                  onAskWithContext={(prompt) => {
                    createSessionFromPrompt(prompt)
                    navigate('/consult')
                  }}
                  onRelog={openEditBirthWizard}
                />
                <Banner tone="readonly" title="双时口径说明">
                  出生地点：{bazi.city}（{Math.abs(bazi.longitude)}°{bazi.longitude >= 0 ? 'E' : 'W'}, {Math.abs(bazi.latitude)}°{bazi.latitude >= 0 ? 'N' : 'S'}），时区 {bazi.timezone}，计算口径：{bazi.timeAlg}。录入层不做手动换算，以玄学底座返回的真太阳时为准。
                </Banner>
                <SynastryPanel
                  profiles={baziProfiles}
                  onAddProfile={openAddBirthWizard}
                  onFixProfile={async (profileId) => {
                    if (profileId === activeBaziProfileId) {
                      openEditBirthWizard()
                      return
                    }
                    try {
                      await switchBaziProfile(profileId)
                      openEditBirthWizard()
                    } catch (err) {
                      pushToast({
                        tone: 'warning',
                        title: '未找到可编辑的档案快照',
                        description: err instanceof Error ? err.message : '请重新补录该命盘信息。',
                      })
                      openAddBirthWizard()
                    }
                  }}
                  onStartConsult={async (profileIds) => {
                    const defaultPus = pus.filter((p) => p.level === 'base').map((p) => p.slug)
                    const res = await api.createSynastryConsult({
                      profileIds,
                      useHorosa: true,
                      checkedPus: defaultPus,
                    })
                    if (!res.ok) {
                      throw new Error(res.message)
                    }
                    registerCreatedSession(res.session)
                    pushToast({ tone: 'success', title: '已基于合盘创建新问事', description: '对照快照已独立置于「本次依据」胶囊中。' })
                    navigate(`/consult/${res.session.id}`)
                  }}
                />
              </>
            )}
          </div>
        )}

        {/* ─────────── 随记（独立只读区，不混入 底稿 / 谱 / 事记） ─────────── */}
        <section
          aria-label="随记（只读 · 与事记/谱/底稿独立）"
          className="pt-4 border-t border-[var(--xs-border)] space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <h2 className="text-[14.5px] font-semibold text-[var(--xs-text-primary)]">
                随记（只读 · 与事记/谱/底稿独立）
              </h2>
              <Badge tone="readonly">
                <Lock className="h-3 w-3" />
                仅主视角：自己
              </Badge>
            </div>
            <Button
              variant="ghost"
              size="xs"
              disabled={suijiLoading}
              onClick={() => void loadSuiji()}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${suijiLoading ? 'animate-spin' : ''}`} />
              刷新随记
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px] max-w-[260px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--xs-text-muted)]" />
              <Input
                type="search"
                aria-label="搜索随记关键词"
                value={suijiQuery}
                onChange={(e) => setSuijiQuery(e.target.value)}
                placeholder="搜索随记关键词…"
                className="pl-8 text-[13px]"
              />
            </div>
            <Input
              type="date"
              aria-label="随记起始日期"
              value={suijiFrom}
              onChange={(e) => setSuijiFrom(e.target.value)}
              className="w-[148px] text-[12.5px] tabular-nums"
            />
            <span className="text-[12px] text-[var(--xs-text-tertiary)]">至</span>
            <Input
              type="date"
              aria-label="随记结束日期"
              value={suijiTo}
              onChange={(e) => setSuijiTo(e.target.value)}
              className="w-[148px] text-[12.5px] tabular-nums"
            />
            {hasSuijiFilters && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  setSuijiFrom('')
                  setSuijiTo('')
                  setSuijiQuery('')
                  setSuijiDebouncedQuery('')
                }}
              >
                清空筛选
              </Button>
            )}
          </div>

          {suijiError ? (
            <Banner tone="warning" title="未能读取随记">
              {suijiError}
            </Banner>
          ) : suijiLoading && suijiEntries.length === 0 ? (
            <Skeleton className="h-16 w-full" />
          ) : suijiEntries.length === 0 ? (
            <Card className="px-4 py-3.5 bg-[var(--xs-bg-readonly)] border-[var(--xs-border-subtle)]">
              <p className="text-[13px] text-[var(--xs-text-tertiary)]">
                {hasSuijiFilters
                  ? '没有符合当前日期或关键词筛选条件的随记。'
                  : '暂无随记。通过无头 CLI 追加的日常记录会同步显示在这里，且不会混入底稿、谱或事记。'}
              </p>
            </Card>
          ) : (
            <div className="space-y-2">
              {suijiEntries.map((item) => (
                <Card
                  key={item.id}
                  className="px-4 py-3 bg-[var(--xs-bg-surface)] border-[var(--xs-border-subtle)] space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--xs-text-tertiary)] tabular-nums">
                    <span>{item.entryDate}</span>
                    {item.tags.map((tag) => (
                      <Badge key={tag} tone="neutral">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-[13.5px] leading-relaxed text-[var(--xs-text-primary)] whitespace-pre-wrap break-words">
                    {item.content}
                  </p>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(targetShijiDelete)}
        onClose={() => setConfirmShijiDeleteId(null)}
        onConfirm={async () => {
          if (!targetShijiDelete) return
          try {
            await deleteShiji(targetShijiDelete.id)
            pushToast({ tone: 'info', title: `已删除事记「${targetShijiDelete.projectName}」`, description: '后续不会再自动生成，可在「已删除」中恢复。' })
          } catch (err) {
            pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
          }
        }}
        title="确认删除这条事记？"
        description={
          <>
            删除「<strong>{targetShijiDelete?.projectName}</strong>」后，系统会记下不再自动重生；随时可以在「已删除（可恢复）」页签里恢复。
          </>
        }
        confirmLabel="确认删除"
        danger
      />
    </div>
  )
}
