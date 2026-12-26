import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Check,
  GitCompareArrows,
  MessageSquarePlus,
  Plus,
  Sparkles,
} from 'lucide-react'
import { api } from '../lib/api'
import type {
  BaziProfileSummary,
  SynastryCompareResult,
  SynastrySnapshot,
} from '../types/domain'
import { Badge, Banner, Button, Card, cn } from './ui/primitives'
import { SynastryResonanceStage } from './vfx/StageDecor'

function formatBirthBasisSummary(p: SynastrySnapshot['participants'][number]) {
  const alg = p.birth.timeAlg === 1 ? '钟表时' : '真太阳时'
  const dst = p.birth.dstActive ? '夏令时' : '标准时'
  return `${alg} · ${p.birth.utcOffset} · ${dst}`
}

/**
 * 自足合盘对照摘要组件（供 SynastryPanel 与 ConsultPage「本次依据」胶囊复用）。
 */
export function SynastrySnapshotView({
  synastry,
  compact = false,
}: {
  synastry: SynastrySnapshot
  compact?: boolean
}) {
  const [horosaExpanded, setHorosaExpanded] = useState(false)

  return (
    <div className={cn('space-y-3', compact ? 'text-[12px]' : 'text-[13px]')}>
      {/* 引擎与分析依据徽标 */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={synastry.basis === 'horosa-relative' ? 'success' : 'baseplate'}>
          <Sparkles className="h-3 w-3" />
          {synastry.basisLabel}
        </Badge>
        <Badge tone="readonly">
          依据：{synastry.basis}
          {synastry.engine.version ? ` · v${synastry.engine.version}` : ''}
        </Badge>
        <span className="text-[11.5px] text-[var(--xs-text-tertiary)]">
          参与 {synastry.participants.length} 人 · 基准年 {synastry.nowYear}
        </span>
      </div>

      {/* 降级原因说明（诚实披露，不伪造底座结果） */}
      {synastry.fallbackReason && (
        <Banner tone="info" title="分析引擎说明">
          {synastry.fallbackReason}
        </Banner>
      )}

      {/* 口径差异提示 */}
      {synastry.basisDifferences.length > 0 && (
        <div className="space-y-1.5">
          {synastry.basisDifferences.map((diff, idx) => (
            <Banner
              key={`${diff.kind}-${idx}`}
              tone={diff.severity === 'warning' ? 'warning' : 'info'}
              title={diff.severity === 'warning' ? '出生口径差异提醒' : '口径补充说明'}
            >
              {diff.message}
            </Banner>
          ))}
        </div>
      )}

      {/* 星穹五行：双人命格共鸣弧（驱动自真实 synastry.dayMasterRelations） */}
      {!compact && synastry.participants.length === 2 && synastry.dayMasterRelations.length > 0 && (
        <SynastryResonanceStage
          leftLabel={`${synastry.participants[0].label} · ${synastry.participants[0].relation}`}
          leftStem={synastry.dayMasterRelations[0].fromDayMaster}
          rightLabel={`${synastry.participants[1].label} · ${synastry.participants[1].relation}`}
          rightStem={synastry.dayMasterRelations[0].toDayMaster}
          relation={synastry.dayMasterRelations[0].relation}
          summary={synastry.dayMasterRelations[0].summary}
        />
      )}

      {/* 并排对照表 */}
      <div className="overflow-x-auto rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)]">
        <table className="w-full min-w-[520px] border-collapse text-left">
          <thead>
            <tr className="border-b border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]">
              <th className="w-[104px] px-3 py-2 font-medium text-[var(--xs-text-tertiary)]">对照项</th>
              {synastry.participants.map((p) => (
                <th key={p.id} className="px-3 py-2 align-top">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-[var(--xs-text-primary)]">{p.label}</span>
                    <Badge tone="brand">{p.relation}</Badge>
                    <span className="text-[11px] font-normal text-[var(--xs-text-tertiary)]">{p.gender}</span>
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--xs-border-subtle)]">
            <tr>
              <td className="px-3 py-2 text-[var(--xs-text-tertiary)]">出生口径</td>
              {synastry.participants.map((p) => (
                <td key={p.id} className="px-3 py-2 space-y-0.5 text-[var(--xs-text-secondary)]">
                  <div className="tabular-nums text-[var(--xs-text-primary)]">
                    {p.birth.date} {p.birth.time}
                  </div>
                  <div className="text-[11.5px]">
                    {p.birth.place}（{p.birth.zone}）
                  </div>
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    <Badge tone={p.birth.timeAlg === 1 ? 'warning' : 'neutral'}>
                      {p.birth.timeAlg === 1 ? '钟表时' : '真太阳时'}
                    </Badge>
                    <Badge tone={p.birth.dstActive ? 'warning' : 'readonly'}>
                      {p.birth.dstActive ? `夏令时 ${p.birth.utcOffset}` : `标准时 ${p.birth.utcOffset}`}
                    </Badge>
                  </div>
                  {!compact && (
                    <div className="text-[11px] text-[var(--xs-text-tertiary)]">
                      历法：{p.birth.calendar}
                      {p.birth.lunar ? ` · ${p.birth.lunar}` : ''}
                      {p.birth.trueSolar ? ` · 真太阳时 ${p.birth.trueSolar}` : ' · 暂无真太阳时记录'}
                    </div>
                  )}
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 text-[var(--xs-text-tertiary)]">四柱原局</td>
              {synastry.participants.map((p) => (
                <td key={p.id} className="px-3 py-2 font-serif-xs text-[var(--xs-text-primary)] tracking-wide">
                  <span className="inline-flex flex-wrap gap-x-2 gap-y-0.5">
                    <span>年 <strong>{p.pillars.year}</strong></span>
                    <span>月 <strong>{p.pillars.month}</strong></span>
                    <span>日 <strong>{p.pillars.day}</strong></span>
                    <span>时 <strong>{p.pillars.hour}</strong></span>
                  </span>
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 text-[var(--xs-text-tertiary)]">日主与格局</td>
              {synastry.participants.map((p) => (
                <td key={p.id} className="px-3 py-2 text-[var(--xs-text-secondary)]">
                  <span className="font-medium text-[var(--xs-text-primary)]">
                    {p.dayMaster.stem}{p.dayMaster.element}
                  </span>
                  <span className="mx-1.5 text-[var(--xs-text-muted)]">·</span>
                  <span>{p.pattern}</span>
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 text-[var(--xs-text-tertiary)]">五行分布</td>
              {synastry.participants.map((p) => (
                <td key={p.id} className="px-3 py-2 space-y-1">
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums text-[var(--xs-text-secondary)]">
                    {p.elements.items.map((el) => (
                      <span key={el.element}>
                        {el.element} <strong className="text-[var(--xs-text-primary)]">{el.pct}%</strong>
                      </span>
                    ))}
                  </div>
                  <div className="text-[11px] text-[var(--xs-text-tertiary)]">
                    最旺 {p.elements.strongest} / 最弱 {p.elements.weakest}（{p.elements.source === 'detail' ? '底座统计' : '四柱计数'}）
                  </div>
                </td>
              ))}
            </tr>
            <tr>
              <td className="px-3 py-2 text-[var(--xs-text-tertiary)]">当前岁运</td>
              {synastry.participants.map((p) => (
                <td key={p.id} className="px-3 py-2 text-[var(--xs-text-secondary)] space-y-0.5">
                  <div>
                    大运：{p.dayun.currentStep
                      ? `${p.dayun.currentStep.gz}（${p.dayun.currentStep.startYear}–${p.dayun.currentStep.endYear}）`
                      : '快照未附大运'}
                  </div>
                  <div>
                    流年：{p.dayun.currentYear
                      ? `${p.dayun.currentYear.year} ${p.dayun.currentYear.gz}（虚岁 ${p.dayun.currentYear.age}）`
                      : '快照未附流年'}
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {/* 两两日主生克与日支对照 */}
      {synastry.dayMasterRelations.length > 0 && (
        <div className="grid grid-cols-1 gap-2">
          {synastry.dayMasterRelations.map((rel, idx) => {
            const branch = synastry.branchInteractions[idx]
            return (
              <div
                key={`${rel.fromId}-${rel.toId}`}
                className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/70 px-3 py-2 space-y-1"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-[var(--xs-text-primary)]">
                    {rel.fromLabel}（{rel.fromDayMaster}）× {rel.toLabel}（{rel.toDayMaster}）
                  </span>
                  <Badge tone="brand">{rel.relation}</Badge>
                </div>
                <div className="text-[var(--xs-text-secondary)]">{rel.summary}</div>
                {branch && (
                  <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">{branch.note}</div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* 底座 horosa_astro_relative 摘要 */}
      {synastry.horosaRelative && (
        <div className="rounded-[10px] border border-[var(--xs-success-border)] bg-[var(--xs-success-bg)]/35 px-3 py-2.5 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[var(--xs-success-fg)]">
              底座关系盘：{synastry.horosaRelative.tool}
              {synastry.horosaRelative.version ? ` v${synastry.horosaRelative.version}` : ''}
            </span>
            {!compact && (
              <button
                type="button"
                onClick={() => setHorosaExpanded((prev) => !prev)}
                className="text-[11.5px] text-[var(--xs-brand)] hover:underline cursor-pointer"
              >
                {horosaExpanded ? '收起摘要' : '展开原始摘要'}
              </button>
            )}
          </div>
          <div className="text-[var(--xs-text-secondary)]">{synastry.horosaRelative.summary}</div>
          {horosaExpanded && (
            <pre className="max-h-[220px] overflow-auto rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-2.5 font-mono text-[11.5px] whitespace-pre-wrap text-[var(--xs-text-secondary)]">
              {synastry.horosaRelative.excerpt}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

export function SynastryCapsulePillText(synastry: SynastrySnapshot) {
  const names = synastry.participants.map((p) => `${p.label}·${p.relation}`).join(' / ')
  const bases = [...new Set(synastry.participants.map((p) => (p.birth.timeAlg === 1 ? '钟表时' : '真太阳时')))].join('·')
  return `合盘对照 ${synastry.participants.length} 人（${names} · ${bases} · ${synastry.basis === 'horosa-relative' ? '底座关系盘' : '快照对照'}）`
}

export function formatSynastryBriefLine(synastry: SynastrySnapshot) {
  return synastry.participants
    .map((p) => `${p.label}（${p.relation} · ${formatBirthBasisSummary(p)}）`)
    .join(' / ')
}

/**
 * 档案 → 命盘：多人命盘合盘对照面板（只读生成，绝不改写任何原始命盘/谱/日课/晚省/底稿）。
 */
export function SynastryPanel({
  profiles,
  onAddProfile,
  onFixProfile,
  onStartConsult,
}: {
  profiles: BaziProfileSummary[]
  onAddProfile: () => void
  onFixProfile: (profileId: string) => void | Promise<void>
  onStartConsult: (profileIds: string[]) => Promise<void>
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [startingConsult, setStartingConsult] = useState(false)
  const [result, setResult] = useState<SynastryCompareResult | null>(null)
  const [consultError, setConsultError] = useState<string | null>(null)

  // 当档案列表更新时，移除已不存在的勾选项；首次出现多份档案时默认勾选前两份方便快速发起对照
  useEffect(() => {
    const validSet = new Set(profiles.map((p) => p.id))
    setSelectedIds((prev) => {
      const kept = prev.filter((id) => validSet.has(id))
      if (kept.length > 0) return kept
      if (profiles.length >= 2) return profiles.slice(0, 2).map((p) => p.id)
      return []
    })
  }, [profiles])

  const toggleId = (id: string) => {
    setResult(null)
    setConsultError(null)
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleCompare = async () => {
    if (selectedIds.length < 2) return
    setLoading(true)
    setConsultError(null)
    try {
      const res = await api.compareBaziProfiles(selectedIds, { useHorosa: true })
      setResult(res)
    } finally {
      setLoading(false)
    }
  }

  const handleStartConsult = async () => {
    if (!result?.ok) return
    setStartingConsult(true)
    setConsultError(null)
    try {
      await onStartConsult(selectedIds)
    } catch (err) {
      setConsultError(err instanceof Error ? err.message : String(err))
    } finally {
      setStartingConsult(false)
    }
  }

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--xs-border)] pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-[var(--xs-brand)]" />
            <h2 className="text-[16px] font-semibold text-[var(--xs-text-primary)]">多人命盘合盘对照</h2>
            <Badge tone="readonly">只读 · 不改写原始档案</Badge>
          </div>
          <p className="text-[12.5px] text-[var(--xs-text-secondary)]">
            选择两份及以上命盘生成并排对照，清楚标出关系、出生口径与分析依据；也可一键带入问事作为自足依据继续追问或多 AI 合参。
          </p>
        </div>
        {profiles.length < 2 && (
          <Button variant="outline" size="xs" onClick={onAddProfile}>
            <Plus className="h-3.5 w-3.5" />
            新增第二份命盘
          </Button>
        )}
      </div>

      {profiles.length < 2 ? (
        <div className="rounded-[12px] border border-dashed border-[var(--xs-border-strong)] bg-[var(--xs-bg-subtle)]/60 px-4 py-5 text-[13px] text-[var(--xs-text-secondary)] flex flex-wrap items-center justify-between gap-3">
          <span>当前只有 {profiles.length} 份命盘档案；至少录入 2 份命盘后即可发起多人合盘对照。</span>
          <Button variant="primary" size="xs" onClick={onAddProfile}>
            <Plus className="h-3.5 w-3.5" />
            新增命盘
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {profiles.map((p) => {
              const checked = selectedIds.includes(p.id)
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => toggleId(p.id)}
                  aria-pressed={checked}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-[10px] border px-3 py-2 text-[12.5px] transition-all cursor-pointer',
                    checked
                      ? 'border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)] text-[var(--xs-text-primary)] shadow-[var(--xs-shadow-xs)]'
                      : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-text-secondary)] hover:border-[var(--xs-border-strong)]',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-4 w-4 items-center justify-center rounded border text-[10px]',
                      checked
                        ? 'border-[var(--xs-brand)] bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)]'
                        : 'border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)]',
                    )}
                  >
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                  <span className="font-medium">{p.label}</span>
                  <Badge tone="neutral">{p.relation}</Badge>
                  {p.pillarsReady ? (
                    <span className="font-serif-xs text-[var(--xs-text-tertiary)]">{p.dayPillar}</span>
                  ) : (
                    <Badge tone="warning">未出盘</Badge>
                  )}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12px] text-[var(--xs-text-tertiary)]">
              已选 {selectedIds.length} 份档案（双人优先调用 horosa_astro_relative，不可用或 3 人及以上自动回退快照确定性对照）
            </span>
            <Button
              variant="primary"
              size="sm"
              disabled={selectedIds.length < 2 || loading}
              onClick={handleCompare}
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              {loading ? '正在对照…' : '生成合盘对照'}
            </Button>
          </div>
        </>
      )}

      {/* 缺盘 / 未出盘阻断提示（绝不静默输出残缺合盘） */}
      {result && !result.ok && (
        <div className="rounded-[12px] border border-[var(--xs-warning-border)] bg-[var(--xs-warning-bg)]/45 p-4 space-y-3">
          <div className="flex items-start gap-2 text-[var(--xs-warning-fg)]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-[13.5px] font-semibold">无法生成合盘对照</div>
              <div className="text-[12.5px] text-[var(--xs-text-primary)]">{result.message}</div>
            </div>
          </div>
          {Array.isArray(result.missing) && result.missing.length > 0 && (
            <div className="space-y-2">
              {result.missing.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 py-2 text-[12.5px]"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="font-semibold text-[var(--xs-text-primary)]">{m.label}</span>
                    <Badge tone="neutral">{m.relation}</Badge>
                    <span className="text-[var(--xs-text-secondary)]">{m.reason}</span>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onFixProfile(m.id)}
                  >
                    前往补录 / 出盘
                    <ArrowRight className="h-3 w-3" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 完整并排对照结果 */}
      {result?.ok && (
        <div className="space-y-4 border-t border-[var(--xs-border)] pt-4">
          <SynastrySnapshotView synastry={result.synastry} />
          {consultError && (
            <Banner tone="danger" title="创建合盘问事失败">
              {consultError}
            </Banner>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-[12px] text-[var(--xs-text-tertiary)]">
              开问时会将此对照快照作为「本次依据」独立带入新会话，不伪装成你的提问消息；后续删除原档案也不影响历史查阅。
            </span>
            <Button
              variant="primary"
              size="sm"
              disabled={startingConsult}
              onClick={handleStartConsult}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              {startingConsult ? '正在创建会话…' : '基于此合盘开问'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}
