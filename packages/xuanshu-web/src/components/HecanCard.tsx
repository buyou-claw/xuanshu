import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  GitCompareArrows,
  Layers,
  ShieldAlert,
  Wrench,
} from 'lucide-react'
import { api } from '../lib/api'
import { Badge, Banner, Button, Input, Modal, Textarea, cn } from './ui/primitives'
import { CompassOrbBadge } from './vfx/StageDecor'
import type { BaziProfileSummary, HecanLane, HecanResult } from '../types/domain'

function laneStatusBadge(lane: HecanLane): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  if (lane.status === 'done') return { label: '完成', tone: 'success' }
  if (lane.status === 'timeout') return { label: '超时缺席', tone: 'warning' }
  if (lane.status === 'gate') return { label: '待澄清口径', tone: 'warning' }
  if (lane.status === 'blocked') return { label: '已拦截', tone: 'danger' }
  return { label: '失败缺席', tone: 'danger' }
}

function HecanLaneRow({ lane }: { lane: HecanLane }) {
  const [open, setOpen] = useState(false)
  const meta = laneStatusBadge(lane)
  const card = lane.evidenceCard
  return (
    <div
      className={cn(
        'rounded-[10px] border overflow-hidden text-[12.5px]',
        lane.status === 'blocked'
          ? 'border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/20'
          : lane.status !== 'done'
            ? 'border-[var(--xs-warning-border)] bg-[var(--xs-warning-bg)]/20'
            : 'border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]',
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-[var(--xs-bg-hover)] cursor-pointer transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          <Wrench className="h-3.5 w-3.5 shrink-0 text-[var(--xs-text-tertiary)]" />
          <span className="font-medium text-[var(--xs-text-primary)] truncate">{lane.label}</span>
          <Badge tone={meta.tone}>{meta.label}</Badge>
          <span className="font-mono text-[11px] text-[var(--xs-text-tertiary)] truncate hidden sm:inline">
            {lane.tool}
          </span>
        </span>
        <span className="flex items-center gap-2 shrink-0 text-[var(--xs-text-tertiary)]">
          <span className="tabular-nums">{lane.durationMs}ms</span>
          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </span>
      </button>

      {lane.status !== 'done' && !open && (
        <div className="border-t border-[var(--xs-border)]/70 px-3 py-1.5 text-[11.5px] text-[var(--xs-text-secondary)]">
          <span className="block truncate">{lane.errorMessage || lane.summary || '该路未返回有效结果'}</span>
        </div>
      )}

      {open && (
        <div className="border-t border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 py-2.5 space-y-1.5 text-[12px] text-[var(--xs-text-secondary)]">
          <div className="text-[11px] font-medium text-[var(--xs-text-tertiary)]">技法依据卡</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <strong className="text-[var(--xs-text-primary)]">来源工具：</strong>
              <span className="font-mono text-[11.5px]">{card?.name || lane.tool}</span>
            </span>
            {card?.version && (
              <span>
                <strong className="text-[var(--xs-text-primary)]">版本：</strong>v{card.version}
              </span>
            )}
            <span>
              <strong className="text-[var(--xs-text-primary)]">来源层：</strong>{card?.source || 'horosa-skill'}
            </span>
          </div>
          {card?.paramsSummary && (
            <div>
              <strong className="text-[var(--xs-text-primary)]">口径参数：</strong>{card.paramsSummary}
            </div>
          )}
          <div>
            <strong className="text-[var(--xs-text-primary)]">关键结果：</strong>
            {card?.resultSummary || lane.summary || lane.errorMessage || '（无摘要）'}
          </div>
          {card?.keyPoints && card.keyPoints.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-[11.5px]">
              {card.keyPoints.map((pt, idx) => (
                <li key={`${lane.tool}-kp-${idx}`}>{pt}</li>
              ))}
            </ul>
          )}
          {(lane.recoveryHint || card?.recoveryHint) && (
            <div className="rounded-md bg-[var(--xs-bg-subtle)] px-2.5 py-1.5 text-[11.5px] text-[var(--xs-text-primary)]">
              <strong>恢复提示：</strong>{lane.recoveryHint || card?.recoveryHint}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function HecanCard({ hecan }: { hecan: HecanResult }) {
  const convergenceMeta =
    hecan.convergenceState === 'converged'
      ? { tone: 'success' as const, icon: <CheckCircle2 className="h-3.5 w-3.5" /> }
      : hecan.convergenceState === 'divergent' || hecan.convergenceState === 'partial'
        ? { tone: 'warning' as const, icon: <AlertTriangle className="h-3.5 w-3.5" /> }
        : hecan.convergenceState === 'offline'
          ? { tone: 'warning' as const, icon: <ShieldAlert className="h-3.5 w-3.5" /> }
          : { tone: 'danger' as const, icon: <ShieldAlert className="h-3.5 w-3.5" /> }

  const synthLabel =
    hecan.synthesisMode === 'ai'
      ? 'AI 仅据真实结果汇总'
      : hecan.synthesisMode === 'deterministic'
        ? '确定性摘录（未调用 AI 汇总）'
        : '未生成汇总'

  return (
    <section
      aria-label="底座多技法合参依据卡"
      className={cn(
        'w-full rounded-[14px] border p-4 shadow-[var(--xs-shadow-xs)] space-y-3',
        hecan.convergenceState === 'degraded'
          ? 'border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/20'
          : hecan.convergenceState === 'divergent' || hecan.convergenceState === 'partial' || hecan.convergenceState === 'offline'
            ? 'border-[var(--xs-warning-border)] bg-[var(--xs-bg-surface)]'
            : 'border-[var(--xs-baseplate-border)] bg-[var(--xs-bg-surface)]',
      )}
    >
      {/* 顶栏：明确标注证据层 / 术数并行，区分于输出层「多 AI 合参」 */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[var(--xs-border)]">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <CompassOrbBadge />
            <Badge tone="baseplate">
              <Compass className="h-3 w-3" />
              {hecan.layerLabel || '底座 · 证据层'}
            </Badge>
            <h3 className="text-[14px] font-semibold text-[var(--xs-text-primary)]">
              多技法合参（术数并行）
            </h3>
            <Badge tone={convergenceMeta.tone}>
              {convergenceMeta.icon}
              {hecan.convergenceLabel}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--xs-text-tertiary)]">
            <span className="tabular-nums">
              参与 {hecan.totalCount} 路 · 成功 {hecan.succeededCount} 路 · 缺席 {hecan.absentCount} 路
            </span>
            <span>{synthLabel}</span>
            {hecan.birthBasis?.used ? (
              <span>命盘：{hecan.birthBasis.label || '当前命盘'}（{hecan.birthBasis.date}）</span>
            ) : (
              <span>无出生参数调用</span>
            )}
            {hecan.version && <span>horosa-skill v{hecan.version}</span>}
          </div>
        </div>
      </div>

      {/* 收敛判断 */}
      <div className="space-y-1.5">
        <div className="text-[12px] font-semibold text-[var(--xs-text-primary)] flex items-center gap-1.5">
          <Layers className="h-3.5 w-3.5 text-[var(--xs-baseplate-fg)]" />
          收敛判断
        </div>
        <p className="text-[13.5px] leading-relaxed text-[var(--xs-text-primary)]">
          {hecan.convergenceSummary}
        </p>
        {hecan.absentCount > 0 && hecan.status !== 'offline' && (
          <Banner tone="warning" title={`本轮有 ${hecan.absentCount} 路技法缺席，未宣称全路收敛`}>
            成功返回的 {hecan.succeededCount} 路依据已完整保留；请结合下方缺席路原因审慎参考。
          </Banner>
        )}
        {hecan.fallbackReason && (
          <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">
            执行说明：{hecan.fallbackReason}
          </div>
        )}
        {hecan.synthesisNote && (
          <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">
            汇总说明：{hecan.synthesisNote}
          </div>
        )}
        {hecan.recoveryHint && (
          <Banner tone={hecan.status === 'offline' ? 'warning' : 'info'} title="恢复提示">
            {hecan.recoveryHint}
          </Banner>
        )}
      </div>

      {/* 共识 / 分歧 / 口径冲突披露 */}
      {(hecan.agreements.length > 0 || hecan.divergences.length > 0 || hecan.caliberConflicts.length > 0) && (
        <div className="grid gap-2.5 md:grid-cols-3">
          {hecan.agreements.length > 0 && (
            <div className="rounded-[10px] border border-[var(--xs-success-border)] bg-[var(--xs-success-bg)]/30 p-2.5 space-y-1">
              <div className="text-[11.5px] font-semibold text-[var(--xs-success-fg)]">收敛共识</div>
              <ul className="list-disc pl-4 space-y-1 text-[12px] text-[var(--xs-text-primary)] leading-snug">
                {hecan.agreements.map((item, idx) => <li key={`ag-${idx}`}>{item}</li>)}
              </ul>
            </div>
          )}
          {hecan.divergences.length > 0 && (
            <div className="rounded-[10px] border border-[var(--xs-warning-border)] bg-[var(--xs-warning-bg)]/35 p-2.5 space-y-1">
              <div className="text-[11.5px] font-semibold text-[var(--xs-warning-fg)]">分歧披露</div>
              <ul className="list-disc pl-4 space-y-1 text-[12px] text-[var(--xs-text-primary)] leading-snug">
                {hecan.divergences.map((item, idx) => <li key={`dv-${idx}`}>{item}</li>)}
              </ul>
            </div>
          )}
          {hecan.caliberConflicts.length > 0 && (
            <div className="rounded-[10px] border border-[var(--xs-danger-border)] bg-[var(--xs-danger-bg)]/30 p-2.5 space-y-1">
              <div className="text-[11.5px] font-semibold text-[var(--xs-danger-fg)]">口径冲突披露</div>
              <ul className="list-disc pl-4 space-y-1 text-[12px] text-[var(--xs-text-primary)] leading-snug">
                {hecan.caliberConflicts.map((item, idx) => <li key={`cc-${idx}`}>{item}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* 各路技法依据卡 */}
      {hecan.lanes.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[12px] font-semibold text-[var(--xs-text-primary)] flex items-center gap-1.5">
            <GitCompareArrows className="h-3.5 w-3.5 text-[var(--xs-text-tertiary)]" />
            参与技法与依据卡（点击展开）
          </div>
          <div className="space-y-1.5">
            {hecan.lanes.map((lane, idx) => (
              <HecanLaneRow key={`${hecan.id}-${lane.tool}-${idx}`} lane={lane} />
            ))}
          </div>
        </div>
      )}

      {/* 分层说明 */}
      <div className="pt-2 border-t border-[var(--xs-border)]/70 text-[11px] text-[var(--xs-text-tertiary)]">
        此卡片属于<strong>底座「多技法合参」（证据层 / 术数并行）</strong>。如需让多个 AI 模型/视角对同一回复并排作答并由你拍板，请使用输出层<strong>「多 AI 合参」</strong>。
      </div>
    </section>
  )
}

interface CatalogToolOption {
  name: string
  description: string
  categoryLabel: string
  readOnly: boolean
}

export function HecanLaunchModal({
  open,
  onClose,
  defaultQuery,
  horosaReady,
  profiles,
  activeProfileId,
  submitting,
  onSubmit,
}: {
  open: boolean
  onClose: () => void
  defaultQuery: string
  horosaReady: boolean
  profiles: BaziProfileSummary[]
  activeProfileId: string | null
  submitting: boolean
  onSubmit: (payload: { query: string; tools?: string[]; maxTools: number; profileId?: string }) => void
}) {
  const [query, setQuery] = useState(defaultQuery)
  const [customTools, setCustomTools] = useState('')
  const [selectedTools, setSelectedTools] = useState<string[]>([])
  const [maxTools, setMaxTools] = useState(5)
  const [profileId, setProfileId] = useState<string>(activeProfileId || '')
  const [catalogTools, setCatalogTools] = useState<CatalogToolOption[]>([])
  const [loadingTools, setLoadingTools] = useState(false)

  useEffect(() => {
    if (!open) return
    setQuery(defaultQuery)
    setProfileId(activeProfileId || '')
    setLoadingTools(true)
    api
      .getHorosaTools()
      .then((res: any) => {
        if (res?.connected && Array.isArray(res.tools)) {
          setCatalogTools(
            res.tools.filter((t: CatalogToolOption) => t.readOnly && t.name !== 'horosa_hecan'),
          )
        } else {
          setCatalogTools([])
        }
      })
      .catch(() => setCatalogTools([]))
      .finally(() => setLoadingTools(false))
  }, [open, defaultQuery, activeProfileId])

  const parsedCustomTools = useMemo(
    () =>
      customTools
        .split(/[,，、;\s]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    [customTools],
  )

  const toggleTool = (name: string) => {
    setSelectedTools((prev) => (prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name]))
  }

  const handleConfirm = () => {
    const clean = query.trim()
    if (!clean || submitting) return
    const merged = Array.from(new Set([...selectedTools, ...parsedCustomTools]))
    onSubmit({
      query: clean,
      ...(merged.length > 0 ? { tools: merged } : {}),
      maxTools,
      ...(profileId ? { profileId } : {}),
    })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="发起底座「多技法合参」"
      subtitle="证据层 · 术数并行（调用玄学底座只读技法交叉校验，区别于输出层「多 AI 合参」的多模型并行）"
      widthClass="max-w-[580px]"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose} disabled={submitting}>
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!query.trim() || submitting}
            onClick={handleConfirm}
          >
            <Compass className="h-3.5 w-3.5" />
            {submitting ? '正在调用底座…' : '发起多技法合参'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {!horosaReady && (
          <Banner tone="warning" title="玄学底座当前未就绪">
            现在提交仍会诚实记录「底座离线」依据卡与恢复提示（不会编造结果）；你也可先前往「设置 → 玄学底座」启动服务。
          </Banner>
        )}

        <div className="space-y-1.5">
          <label className="block text-[12.5px] font-medium text-[var(--xs-text-primary)]">
            合参问题
          </label>
          <Textarea
            rows={3}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="例如：接下来半年适合换方向吗？请交叉对比多路技法与口径差异…"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="block text-[12.5px] font-medium text-[var(--xs-text-primary)]">
              最大参与技法数
            </label>
            <div className="flex items-center gap-1 rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-1">
              {[2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMaxTools(n)}
                  className={cn(
                    'flex-1 rounded px-2 py-1 text-[12px] tabular-nums cursor-pointer transition-colors',
                    maxTools === n
                      ? 'bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] font-medium'
                      : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)]',
                  )}
                >
                  {n} 路
                </button>
              ))}
            </div>
          </div>

          {profiles.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-[12.5px] font-medium text-[var(--xs-text-primary)]">
                命盘口径
              </label>
              <select
                value={profileId}
                onChange={(e) => setProfileId(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3 text-[13px] text-[var(--xs-text-primary)] focus:border-[var(--xs-brand)] focus:outline-none"
              >
                <option value="">当前活动命盘（默认）</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}（{p.relation}{p.dayPillar ? ` · ${p.dayPillar}` : ''}）
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[12.5px] font-medium text-[var(--xs-text-primary)]">
              指定只读技法（可选，留空则由底座自动挑选）
            </label>
            {selectedTools.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedTools([])}
                className="text-[11.5px] text-[var(--xs-brand)] hover:underline cursor-pointer"
              >
                清空已选（{selectedTools.length}）
              </button>
            )}
          </div>
          {loadingTools ? (
            <div className="text-[12px] text-[var(--xs-text-tertiary)]">正在读取底座实时只读技法目录…</div>
          ) : catalogTools.length > 0 ? (
            <div className="max-h-[168px] overflow-y-auto rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-2 grid gap-1.5 sm:grid-cols-2">
              {catalogTools.slice(0, 40).map((tool) => {
                const checked = selectedTools.includes(tool.name)
                return (
                  <label
                    key={tool.name}
                    className={cn(
                      'flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[11.5px] cursor-pointer transition-colors',
                      checked
                        ? 'border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/50'
                        : 'border-transparent bg-[var(--xs-bg-surface)] hover:bg-[var(--xs-bg-hover)]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleTool(tool.name)}
                      className="mt-0.5 accent-[var(--xs-brand)]"
                    />
                    <span className="min-w-0">
                      <span className="block font-mono text-[11px] text-[var(--xs-text-primary)] truncate">
                        {tool.name}
                      </span>
                      <span className="block text-[10.5px] text-[var(--xs-text-tertiary)] truncate">
                        {tool.categoryLabel}{tool.description ? ` · ${tool.description}` : ''}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          ) : (
            <div className="text-[12px] text-[var(--xs-text-tertiary)]">
              当前未读取到在线技法目录；你也可直接留空自动选择，或手动输入只读技法名（如 horosa_cn_huangli, horosa_cn_bazi_birth）。
            </div>
          )}
          <Input
            value={customTools}
            onChange={(e) => setCustomTools(e.target.value)}
            placeholder="可选手动输入（逗号分隔，仅放行只读白名单技法）"
            className="h-8 text-[12px]"
          />
        </div>
      </div>
    </Modal>
  )
}
