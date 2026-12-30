import { useMemo, useState } from 'react'
import { ChevronRight, Compass, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import type { BaziDayunStep, BaziDayunYear, BaziPillar, BaziProfileSummary, BaziSnapshot } from '../types/domain'
import { Badge, Button, Card, ConfirmDialog, cn } from './ui/primitives'
import { useTheme } from '../theme'
import { SpiritParticles } from './vfx/SpiritParticles'
import { WuXingStarMap, WUXING_STYLE_META, type WuXingElement } from './vfx/WuXingStarMap'
import { DayunEnergyArc } from './vfx/StageDecor'

const STEM_ELEMENT: Record<string, string> = {
  甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土', 己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水',
}
const BRANCH_ELEMENT: Record<string, string> = {
  子: '水', 丑: '土', 寅: '木', 卯: '木', 辰: '土', 巳: '火', 午: '火', 未: '土', 申: '金', 酉: '金', 戌: '土', 亥: '水',
}
const ELEMENT_TEXT_CLASS: Record<string, string> = {
  木: 'text-[var(--xs-wx-wood,#2b7a57)]',
  火: 'text-[var(--xs-wx-fire,#be4b3d)]',
  土: 'text-[var(--xs-wx-earth,#9d6f2b)]',
  金: 'text-[var(--xs-wx-metal,#525b6e)]',
  水: 'text-[var(--xs-wx-water,#2c638c)]',
}
const ELEMENT_BAR_CLASS: Record<string, string> = {
  木: 'bg-[var(--xs-wx-wood,#3d8d68)]',
  火: 'bg-[var(--xs-wx-fire,#c65b4c)]',
  土: 'bg-[var(--xs-wx-earth,#b58940)]',
  金: 'bg-[var(--xs-wx-metal,#748096)]',
  水: 'bg-[var(--xs-wx-water,#3d79a3)]',
}

const SHENSHA_HINTS: Record<string, string> = {
  国印贵人: '主稳重信用、掌印办事与公文凭据缘',
  文昌贵人: '主学业、书写、思维灵动与表达能力',
  天乙贵人: '传统第一吉神，主关键时刻得人帮衬解围',
  月德贵人: '主柔和化解、德行护持',
  天德贵人: '主逢凶化吉、贵人暗助',
  德秀贵人: '主气质清雅、才学见识与表达感',
  月德合: '主协调圆融、借势缓和冲突',
  学堂: '主好学钻研、技术或学问积累',
  金舆: '主安稳舒适、代步与生活保障',
  暗禄: '主隐性资源与暗中接济',
  驿马: '主走动、出差、迁徙与变动机会',
  红鸾: '主缘分、人际魅力与喜庆节点',
  天喜: '主欢愉、社交顺意与喜讯',
  亡神: '主筹谋城府，也提示慎防暗耗与心神过度紧绷',
  劫煞: '主决断果敢，也提示防范冲动与突发耗损',
  孤辰: '主独立自主、偏喜独处空间',
  寡宿: '主内省安静、感情上偏重边界感',
  大耗: '提示留意计划外开支与资源分散',
  血支: '提示日常起居与劳累防护',
  十恶大败: '传统神煞标签，提示财务节奏宜稳健留余',
  地医: '主医药养护与调理缘',
  月厌: '传统择日避忌神煞，原局仅作参考',
  吊客: '提示留意长辈健康与情绪调节',
  月破: '提示该宫位易有变动重构',
}

function charColor(ch: string) {
  const el = STEM_ELEMENT[ch] || BRANCH_ELEMENT[ch]
  return el ? ELEMENT_TEXT_CLASS[el] : 'text-[var(--xs-text-primary)]'
}

type DetailTab = 'dayun' | 'geju' | 'shensha' | 'mangpai'

const PILLAR_KEY_BY_LABEL: Record<string, string> = {
  年柱: 'year',
  月柱: 'month',
  日柱: 'day',
  时柱: 'hour',
}

/**
 * 先天命盘完整互动基底工作台（参考问真八字 / 星阙桌面端）：
 *   - 四柱原局 + 当前大运 / 流年并排动态推演；
 *   - 悬停柱位浮现星运/自坐/空亡/神煞/本卦详卡；
 *   - 悬停或点击大运/流年即时联动切换十年流年、小运与动态岁运列；
 *   - 可切换「大运流年 / 格局用神 / 神煞合冲 / 盲派卦释」四维面板。
 */
export function BaziProfileBar({
  profiles,
  onSwitchProfile,
  onAddProfile,
  onDeleteProfile,
}: {
  profiles: BaziProfileSummary[]
  onSwitchProfile?: (id: string) => void
  onAddProfile?: () => void
  onDeleteProfile?: (id: string) => void
}) {
  const [confirmDeleteProf, setConfirmDeleteProf] = useState<BaziProfileSummary | null>(null)
  if (profiles.length === 0 && !onAddProfile) return null
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--xs-border)]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          {profiles.map((p) => (
            <div
              key={p.id}
              className={cn(
                'inline-flex items-center rounded-full border text-[12px] transition-colors',
                p.active
                  ? 'border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)] text-[var(--xs-brand)] font-medium'
                  : 'border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] text-[var(--xs-text-secondary)] hover:border-[var(--xs-border-strong)]',
              )}
            >
              <button
                type="button"
                onClick={() => !p.active && onSwitchProfile?.(p.id)}
                className="px-2.5 py-1 cursor-pointer inline-flex items-center gap-1"
                aria-pressed={p.active}
              >
                <span>{p.label}</span>
                {p.dayPillar && <span className="opacity-70 font-serif-xs">{p.dayPillar}</span>}
              </button>
              {onDeleteProfile && profiles.length > 1 && (
                <button
                  type="button"
                  aria-label={`删除命盘 ${p.label}`}
                  onClick={() => setConfirmDeleteProf(p)}
                  className="mr-0.5 inline-flex h-6 w-6 items-center justify-center rounded-full opacity-70 hover:opacity-100 hover:bg-[var(--xs-danger-bg)] hover:text-[var(--xs-danger-fg)] cursor-pointer transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
        {onAddProfile && (
          <Button variant="ghost" size="xs" onClick={onAddProfile}>
            <Plus className="h-3 w-3" />
            新增命盘
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={Boolean(confirmDeleteProf)}
        onClose={() => setConfirmDeleteProf(null)}
        onConfirm={() => {
          if (confirmDeleteProf) onDeleteProfile?.(confirmDeleteProf.id)
        }}
        title="确认删除这份命盘档案？"
        description={
          <>
            删除「<strong>{confirmDeleteProf?.label}</strong>」后将从本地移除；若它是当前命盘，系统会自动切换回剩余的另一份档案。
          </>
        }
        confirmLabel="确认删除"
        danger
      />
    </>
  )
}

export function MingpanBoard({
  bazi,
  profiles = [],
  compact = false,
  onRecast,
  onAskWithContext,
  onOpenArchive,
  onRelog,
  onSwitchProfile,
  onAddProfile,
  onDeleteProfile,
}: {
  bazi: BaziSnapshot
  profiles?: BaziProfileSummary[]
  compact?: boolean
  onRecast?: () => void
  onAskWithContext?: (prompt: string) => void
  onOpenArchive?: () => void
  onRelog?: () => void
  onSwitchProfile?: (id: string) => void
  onAddProfile?: () => void
  onDeleteProfile?: (id: string) => void
}) {
  const { visualStyle } = useTheme()
  const isAstral = visualStyle === 'astral'
  const currentYear = new Date().getFullYear()
  const detail = bazi.detail
  const steps = detail?.dayun?.steps ?? []

  const defaultStepIdx = useMemo(() => {
    const found = steps.findIndex((s) => currentYear >= s.startYear && currentYear <= s.endYear)
    return found >= 0 ? found : 0
  }, [steps, currentYear])

  const defaultElement = useMemo<WuXingElement>(() => {
    const ch = (bazi.dayMaster || '').charAt(0)
    const el = STEM_ELEMENT[ch]
    return (el === '木' || el === '火' || el === '土' || el === '金' || el === '水') ? el : '木'
  }, [bazi.dayMaster])

  const [selectedStepIdx, setSelectedStepIdx] = useState<number>(defaultStepIdx)
  const [hoveredStepIdx, setHoveredStepIdx] = useState<number | null>(null)
  const [selectedYear, setSelectedYear] = useState<number>(currentYear)
  const [hoveredYearObj, setHoveredYearObj] = useState<BaziDayunYear | null>(null)
  const [hoveredPillarKey, setHoveredPillarKey] = useState<string | null>(null)
  const [hoveredShensha, setHoveredShensha] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<DetailTab>('dayun')
  const [selectedWx, setSelectedWx] = useState<WuXingElement | null>(null)
  const activeWx = selectedWx ?? defaultElement
  const wxActive = isAstral && selectedWx !== null

  const pillarMatchesElement = (stem?: string, branch?: string, hiddenStems?: string) => {
    if (!selectedWx) return false
    if (stem && STEM_ELEMENT[stem] === selectedWx) return true
    if (branch && BRANCH_ELEMENT[branch] === selectedWx) return true
    if (hiddenStems) {
      for (const ch of hiddenStems) {
        if (STEM_ELEMENT[ch] === selectedWx) return true
      }
    }
    return false
  }

  const effectiveStepIdx = hoveredStepIdx ?? (steps[selectedStepIdx] ? selectedStepIdx : defaultStepIdx)
  const activeStep: BaziDayunStep | undefined = steps[effectiveStepIdx]

  const effectiveYearObj: BaziDayunYear | undefined = useMemo(() => {
    if (hoveredYearObj) return hoveredYearObj
    const inActive = activeStep?.years.find((y) => y.year === selectedYear)
    if (inActive) return inActive
    const inCurrent = activeStep?.years.find((y) => y.year === currentYear)
    return inCurrent || activeStep?.years[0]
  }, [hoveredYearObj, activeStep, selectedYear, currentYear])

  const hoveredPillar: BaziPillar | undefined = hoveredPillarKey
    ? bazi.pillars.find((p) => PILLAR_KEY_BY_LABEL[p.label] === hoveredPillarKey)
    : undefined

  const hoveredGuashi = useMemo(() => {
    if (!hoveredPillar || !detail?.guashi?.length) return null
    return detail.guashi.find((g) => g.label.startsWith(hoveredPillar.label)) || null
  }, [hoveredPillar, detail])

  const hoveredPillarShensha = useMemo(() => {
    if (!hoveredPillarKey || !detail?.shensha?.byPillar) return []
    return detail.shensha.byPillar[hoveredPillarKey] || []
  }, [hoveredPillarKey, detail])

  const relatedRelations = useMemo(() => {
    if (!hoveredPillar || !detail?.relations?.length) return []
    const shortLabel = hoveredPillar.label.replace('柱', '')
    return detail.relations.filter(
      (r) => r.detail.includes(`（${shortLabel}）`) || r.detail.includes(hoveredPillar.branch),
    )
  }, [hoveredPillar, detail])

  const dayPillarGz = bazi.pillars.find((p) => PILLAR_KEY_BY_LABEL[p.label] === 'day')
  const dayMasterGz = dayPillarGz ? `${dayPillarGz.stem}${dayPillarGz.branch}` : bazi.dayMaster

  return (
    <Card
      className={cn(
        'relative overflow-hidden border-[var(--xs-baseplate-border)] bg-[var(--xs-bg-surface)] shadow-[var(--xs-shadow-sm)]',
        isAstral && 'xs-corner-frame',
        compact ? 'p-4 lg:p-5 space-y-4' : 'p-5 lg:p-6 space-y-5',
      )}
    >
      {/* 星穹五行：命盘舞台背景强化光尘粒子（42 粒，仅 astral 风格渲染） */}
      {isAstral && !compact && (
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[460px] opacity-85" aria-hidden="true">
          <SpiritParticles preset="mingpan" />
        </div>
      )}
      <div className={cn('relative z-10', compact ? 'space-y-4' : 'space-y-5')}>
      {/* 0. 多人命盘档案切换栏 */}
      <BaziProfileBar
        profiles={profiles}
        onSwitchProfile={onSwitchProfile}
        onAddProfile={onAddProfile}
        onDeleteProfile={onDeleteProfile}
      />

      {/* 1. 顶部身份与口径栏 */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge tone="baseplate">先天命盘 · 只读</Badge>
            <span className="text-[14.5px] font-semibold text-[var(--xs-text-primary)]">
              {detail?.meta?.mingzao || `${bazi.gender}命`} · 日主 {bazi.dayMaster}
            </span>
            <span className="text-[13.5px] font-medium text-[var(--xs-baseplate-fg)]">
              {bazi.pattern}
            </span>
            {bazi.horosaVersion && <Badge tone="neutral">底座 v{bazi.horosaVersion}</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--xs-text-secondary)] tabular-nums">
            {detail?.meta?.lunar && <span>农历：{detail.meta.lunar}</span>}
            {detail?.meta?.zodiac && <span>生肖：{detail.meta.zodiac}</span>}
            {detail?.meta?.solarTerm && <span>{detail.meta.solarTerm}</span>}
            {detail?.meta?.tiaohou && <span>调候：{detail.meta.tiaohou}</span>}
            {bazi.city && <span>出生地：{bazi.city}</span>}
            <span>钟表 {bazi.birthDate} {bazi.birthTime}</span>
            <span>
              真太阳时 <strong className="font-medium text-[var(--xs-text-primary)]">{bazi.trueSolarTime}</strong>
              （差 {bazi.clockDeltaMinutes >= 0 ? `+${bazi.clockDeltaMinutes}` : bazi.clockDeltaMinutes} 分）
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          {onAskWithContext && effectiveYearObj && activeStep && (
            <Button
              variant="outline"
              size="xs"
              onClick={() =>
                onAskWithContext(
                  `结合我的先天命盘（${bazi.pillars.map((p) => `${p.stem}${p.branch}`).join(' ')}，${bazi.pattern}），帮我分析 ${effectiveYearObj.year} 年（${effectiveYearObj.gz}，${effectiveYearObj.age}岁，大运 ${activeStep.gz}，小运 ${effectiveYearObj.xiaoyun || '无'}）的关键趋势与行动建议。`,
                )
              }
            >
              <Sparkles className="h-3 w-3" />
              问 {effectiveYearObj.year} 运势
            </Button>
          )}
          {onRecast && (
            <Button variant="ghost" size="xs" onClick={onRecast}>
              <RefreshCw className="h-3 w-3" />
              重新出盘
            </Button>
          )}
          {onRelog && (
            <Button variant="outline" size="xs" onClick={onRelog}>
              <Pencil className="h-3 w-3" />
              修改出生信息
            </Button>
          )}
          {onOpenArchive && (
            <Button variant="ghost" size="xs" onClick={onOpenArchive}>
              完整档案
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* 2. 原局四柱 + 动态「大运」「流年」六柱灵签推演区 */}
      <div className="space-y-2.5">
        <DayunEnergyArc
          dayunGz={activeStep?.gz}
          liunianGz={effectiveYearObj?.gz}
          dayMasterGz={dayMasterGz}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
          {bazi.pillars.map((pillar) => {
            const key = PILLAR_KEY_BY_LABEL[pillar.label]
            const isDay = key === 'day'
            const isHovered = hoveredPillarKey === key
            const lit = wxActive && pillarMatchesElement(pillar.stem, pillar.branch, pillar.hiddenStems)
            const dim = wxActive && !lit
            const wxMeta = selectedWx ? WUXING_STYLE_META[selectedWx] : null
            return (
              <div
                key={pillar.label}
                data-day-master={isDay ? 'true' : undefined}
                data-wx-lit={lit ? 'true' : undefined}
                data-wx-dim={dim ? 'true' : undefined}
                style={
                  lit && wxMeta
                    ? ({ '--xs-lit-color': wxMeta.colorVar, '--xs-lit-glow': wxMeta.glowVar } as React.CSSProperties)
                    : undefined
                }
                onMouseEnter={() => setHoveredPillarKey(key)}
                onMouseLeave={() => setHoveredPillarKey(null)}
                className={cn(
                  'rounded-[12px] border px-2.5 py-3 text-center transition-all cursor-default select-none',
                  isAstral && 'xs-pillar-card xs-corner-frame',
                  !isAstral && (isHovered
                    ? 'border-[var(--xs-brand)] bg-[var(--xs-brand-soft)]/55 shadow-[var(--xs-shadow-sm)] -translate-y-0.5'
                    : isDay
                      ? 'border-[var(--xs-brand-border)] bg-[var(--xs-baseplate-bg)]/80'
                      : 'border-[var(--xs-baseplate-border)] bg-[var(--xs-baseplate-bg)]/45'),
                  isAstral && isHovered && '-translate-y-0.5',
                )}
              >
                <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-[var(--xs-text-tertiary)]">
                  <span>{pillar.label}</span>
                  {isDay && <span className="text-[10px] text-[var(--xs-brand)]">· 日主</span>}
                </div>
                <div className="mt-1 font-serif-xs text-[29px] font-semibold leading-[1.15] tracking-wider">
                  <div className={charColor(pillar.stem)}>{pillar.stem}</div>
                  <div className={charColor(pillar.branch)}>{pillar.branch}</div>
                </div>
                <div className="mt-1.5 text-[11.5px] font-medium text-[var(--xs-baseplate-fg)]">{pillar.tenGod}</div>
                {pillar.hiddenStems && (
                  <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-secondary)] truncate" title={pillar.hiddenStems}>
                    {pillar.hiddenStems}
                  </div>
                )}
                {pillar.nayin && (
                  <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-muted)]">{pillar.nayin}</div>
                )}
                {(pillar.xingyun || pillar.kongwang) && (
                  <div className="mt-1.5 pt-1 border-t border-[var(--xs-border)]/70 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-[9.5px] leading-tight text-[var(--xs-text-tertiary)]">
                    {pillar.xingyun && <span className="whitespace-nowrap">运:{pillar.xingyun}</span>}
                    {pillar.zizuo && <span className="whitespace-nowrap">坐:{pillar.zizuo}</span>}
                    {pillar.kongwang && <span className="whitespace-nowrap">空:{pillar.kongwang}</span>}
                  </div>
                )}
              </div>
            )
          })}

          {/* 动态大运列 */}
          {activeStep && (() => {
            const lit = wxActive && pillarMatchesElement(activeStep.gz[0], activeStep.gz[1])
            const dim = wxActive && !lit
            const wxMeta = selectedWx ? WUXING_STYLE_META[selectedWx] : null
            return (
            <div
              data-wx-lit={lit ? 'true' : undefined}
              data-wx-dim={dim ? 'true' : undefined}
              style={
                lit && wxMeta
                  ? ({ '--xs-lit-color': wxMeta.colorVar, '--xs-lit-glow': wxMeta.glowVar } as React.CSSProperties)
                  : undefined
              }
              className={cn(
                'rounded-[12px] border px-2.5 py-3 text-center transition-all',
                isAstral ? 'xs-pillar-card xs-corner-frame border-[var(--xs-gilt-border)]' : 'border-dashed border-[var(--xs-brand-border)] bg-[var(--xs-bg-subtle)]/80',
              )}
            >
              <div className="text-[11px] font-medium text-[var(--xs-brand)]">
                大运 · {hoveredStepIdx !== null ? '预览' : '当前'}
              </div>
              <div className="mt-1 font-serif-xs text-[29px] font-semibold leading-[1.15] tracking-wider">
                <div className={charColor(activeStep.gz[0])}>{activeStep.gz[0]}</div>
                <div className={charColor(activeStep.gz[1])}>{activeStep.gz[1]}</div>
              </div>
              <div className="mt-1.5 text-[11.5px] font-medium text-[var(--xs-text-primary)]">{activeStep.order}</div>
              <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-secondary)] tabular-nums">
                {activeStep.startYear}–{activeStep.endYear}
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-muted)] tabular-nums">
                {activeStep.startAge} 岁起
              </div>
            </div>
            )
          })()}

          {/* 动态流年列 */}
          {effectiveYearObj && (() => {
            const lit = wxActive && pillarMatchesElement(effectiveYearObj.gz[0], effectiveYearObj.gz[1])
            const dim = wxActive && !lit
            const wxMeta = selectedWx ? WUXING_STYLE_META[selectedWx] : null
            return (
            <div
              data-wx-lit={lit ? 'true' : undefined}
              data-wx-dim={dim ? 'true' : undefined}
              style={
                lit && wxMeta
                  ? ({ '--xs-lit-color': wxMeta.colorVar, '--xs-lit-glow': wxMeta.glowVar } as React.CSSProperties)
                  : undefined
              }
              className={cn(
                'rounded-[12px] border px-2.5 py-3 text-center transition-all',
                isAstral ? 'xs-pillar-card xs-corner-frame border-[var(--xs-seal-border)]' : 'border-dashed border-[var(--xs-digao-border)] bg-[var(--xs-digao-bg)]/45',
              )}
            >
              <div className="text-[11px] font-medium text-[var(--xs-digao-fg)]">
                流年 · {hoveredYearObj ? '预览' : (effectiveYearObj.year === currentYear ? '今年' : '所选')}
              </div>
              <div className="mt-1 font-serif-xs text-[29px] font-semibold leading-[1.15] tracking-wider">
                <div className={charColor(effectiveYearObj.gz[0])}>{effectiveYearObj.gz[0]}</div>
                <div className={charColor(effectiveYearObj.gz[1])}>{effectiveYearObj.gz[1]}</div>
              </div>
              <div className="mt-1.5 text-[11.5px] font-medium text-[var(--xs-text-primary)] tabular-nums">
                {effectiveYearObj.year} 年
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-secondary)] tabular-nums">
                虚岁 {effectiveYearObj.age} 岁
              </div>
              {effectiveYearObj.xiaoyun && (
                <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-muted)]">
                  小运 {effectiveYearObj.xiaoyun}
                </div>
              )}
            </div>
            )
          })()}
        </div>

        {/* 悬浮详卡：鼠标移过四柱时动态展开 */}
        <div
          className={cn(
            'rounded-[10px] border px-3.5 py-2 text-[12px] transition-all min-h-[38px] flex flex-wrap items-center gap-x-4 gap-y-1',
            hoveredPillar
              ? 'border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/45 text-[var(--xs-text-primary)]'
              : 'border-[var(--xs-border)] bg-[var(--xs-bg-readonly)] text-[var(--xs-text-secondary)]',
          )}
        >
          {hoveredPillar ? (
            <>
              <span className="font-semibold text-[var(--xs-brand)]">
                {hoveredPillar.label}「{hoveredPillar.stem}{hoveredPillar.branch}」
              </span>
              {hoveredPillar.nayinPhase && <span>纳音长生：{hoveredPillar.nayinPhase}</span>}
              {hoveredPillarShensha.length > 0 && (
                <span>神煞：{hoveredPillarShensha.map((s) => s.name).join('、')}</span>
              )}
              {hoveredGuashi && (
                <span>卦释：本 {hoveredGuashi.ben} · 互 {hoveredGuashi.hu} · 旁 {hoveredGuashi.pangtong}</span>
              )}
              {relatedRelations.length > 0 && (
                <span className="text-[var(--xs-text-secondary)]">
                  合冲：{relatedRelations.map((r) => `${r.kind}`).join(' / ')}
                </span>
              )}
            </>
          ) : (
            <>
              <span className="text-[var(--xs-text-tertiary)] inline-flex items-center gap-1">
                <Compass className="h-3.5 w-3.5" />
                悬停四柱可查神煞/卦释/合冲
              </span>
              {detail?.sanyuan?.taiyuan && <span>胎元：{detail.sanyuan.taiyuan.split('，')[0]}</span>}
              {detail?.sanyuan?.minggong && <span>命宫：{detail.sanyuan.minggong.split('，')[0]}</span>}
              {detail?.sanyuan?.shengong && <span>身宫：{detail.sanyuan.shengong.split('，')[0]}</span>}
              {detail?.sanyuan?.shierChuangong && <span>十二串宫：{detail.sanyuan.shierChuangong}</span>}
            </>
          )}
        </div>
      </div>

      {/* 3. 五行力量分布条 + 交互式五行灵脉星图（仅 astral 非紧凑模式展开星图） */}
      {detail?.elements?.items?.length ? (
        <div
          className={cn(
            'rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/65 p-4',
            isAstral && !compact ? 'grid grid-cols-1 lg:grid-cols-[276px_1fr] gap-4 items-center' : 'space-y-2',
          )}
        >
          {isAstral && !compact && (
            <WuXingStarMap
              selected={activeWx}
              onSelectElement={(el) => setSelectedWx((prev) => (prev === el ? null : el))}
            />
          )}
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <div className="font-medium text-[var(--xs-text-primary)] [text-wrap:pretty]">
                {detail.elements.strengthLine || bazi.dayMasterDesc}
              </div>
              <div className="text-[12px] text-[var(--xs-text-secondary)] flex items-center gap-2 shrink-0">
                {detail.elements.strongest && <span>最旺：<strong className="text-[var(--xs-text-primary)]">{detail.elements.strongest}</strong></span>}
                {detail.elements.weakest && <span>最弱：<strong className="text-[var(--xs-text-primary)]">{detail.elements.weakest}</strong></span>}
                {isAstral && selectedWx && (
                  <button
                    type="button"
                    onClick={() => setSelectedWx(null)}
                    className="rounded border border-[var(--xs-gilt-border)] px-1.5 py-0.5 text-[11px] text-[var(--xs-gilt)] hover:bg-[var(--xs-gilt-soft)] cursor-pointer"
                  >
                    清除联动
                  </button>
                )}
              </div>
            </div>

            {isAstral && !compact ? (
              <div className="space-y-2">
                {detail.elements.items.map((item) => {
                  const isElSelected = activeWx === item.element
                  const isWeak = detail.elements.weakest === item.element || item.pct <= 14
                  return (
                    <button
                      key={item.element}
                      type="button"
                      onClick={() => setSelectedWx((prev) => (prev === item.element ? null : item.element as WuXingElement))}
                      className="flex w-full items-center gap-2.5 text-left text-[12px] tabular-nums cursor-pointer group"
                    >
                      <span
                        className={cn(
                          'w-[74px] shrink-0 font-medium transition-colors',
                          ELEMENT_TEXT_CLASS[item.element],
                          isElSelected && 'underline underline-offset-4',
                        )}
                      >
                        {item.element} · {item.element === detail.elements.strongest ? '最旺' : item.element === detail.elements.weakest ? '最弱' : item.pct >= 22 ? '偏旺' : '平和'}
                      </span>
                      <div className="xs-el-meter-track h-2.5 flex-1 rounded-full bg-[var(--xs-bg-inset)]">
                        <div
                          style={{ width: `${Math.max(4, item.pct)}%` }}
                          className={cn(
                            'xs-el-meter-fill h-full rounded-full transition-all',
                            ELEMENT_BAR_CLASS[item.element],
                            isWeak && 'xs-el-meter-weak opacity-75',
                          )}
                        />
                      </div>
                      <span className="w-[54px] shrink-0 text-right text-[var(--xs-text-secondary)]">
                        {item.pct}%
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--xs-bg-hover)] flex">
                {detail.elements.items.map((item) => (
                  <div
                    key={item.element}
                    style={{ width: `${item.pct}%` }}
                    title={`${item.element} ${item.label}`}
                    className={cn('h-full transition-all', ELEMENT_BAR_CLASS[item.element])}
                  />
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] tabular-nums">
              <div className="flex flex-wrap items-center gap-3">
                {detail.elements.items.map((item) => (
                  <span key={item.element} className="inline-flex items-center gap-1">
                    <span className={cn('h-2 w-2 rounded-full', ELEMENT_BAR_CLASS[item.element])} />
                    <span className="font-medium">{item.element}</span>
                    <span className="text-[var(--xs-text-tertiary)]">{item.label}</span>
                  </span>
                ))}
              </div>
              {detail.elements.threeDimLine && (
                <span
                  className="text-[var(--xs-text-tertiary)] cursor-help border-b border-dotted border-[var(--xs-border-strong)]"
                  title={detail.elements.threeDimDetails.join('\n')}
                >
                  {detail.elements.threeDimLine}
                </span>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-readonly)] px-4 py-2.5 text-[12.5px]">
          {bazi.dayMasterDesc}
        </div>
      )}

      {/* 4. 交互式四维深查 Tabs */}
      {detail && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--xs-border)] pb-2">
            <div className="flex items-center gap-1 flex-wrap">
              {([
                { id: 'dayun', label: '大运流年' },
                { id: 'geju', label: '格局用神' },
                { id: 'shensha', label: '神煞合冲' },
                { id: 'mangpai', label: '盲派卦释' },
              ] as Array<{ id: DetailTab; label: string }>).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={cn(
                    'rounded-[8px] px-3 py-1.5 text-[12.5px] font-medium transition-all cursor-pointer',
                    activeTab === t.id
                      ? 'bg-[var(--xs-brand-soft)] text-[var(--xs-brand)] border border-[var(--xs-brand-border)]'
                      : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)] border border-transparent',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {activeTab === 'dayun' && (
              <div className="flex items-center gap-2 text-[11.5px] text-[var(--xs-text-tertiary)]">
                {detail.dayun.startInfo && <span>{detail.dayun.startInfo}</span>}
                {(selectedStepIdx !== defaultStepIdx || selectedYear !== currentYear) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedStepIdx(defaultStepIdx)
                      setSelectedYear(currentYear)
                    }}
                    className="text-[var(--xs-brand)] hover:underline cursor-pointer"
                  >
                    回到今年
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Tab 1: 大运 ↔ 流年联动矩阵 */}
          {activeTab === 'dayun' && (
            <div className="space-y-3">
              {/* 大运横轴 */}
              <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5">
                {steps.map((step, idx) => {
                  const isActive = idx === effectiveStepIdx
                  const isCurrent = idx === defaultStepIdx
                  return (
                    <button
                      key={`${step.startYear}-${step.gz}`}
                      type="button"
                      onMouseEnter={() => setHoveredStepIdx(idx)}
                      onMouseLeave={() => setHoveredStepIdx(null)}
                      onClick={() => {
                        setSelectedStepIdx(idx)
                        if (step.years[0]) setSelectedYear(step.years[0].year)
                      }}
                      className={cn(
                        'rounded-[10px] border px-2 py-2 text-center transition-all cursor-pointer tabular-nums',
                        isActive
                          ? 'border-[var(--xs-brand)] bg-[var(--xs-brand-soft)] shadow-[var(--xs-shadow-xs)]'
                          : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] hover:border-[var(--xs-border-strong)] hover:bg-[var(--xs-bg-hover)]',
                      )}
                    >
                      <div className="text-[10px] text-[var(--xs-text-tertiary)]">
                        {step.startYear}{isCurrent ? '·今' : ''}
                      </div>
                      <div className="mt-0.5 font-serif-xs text-[15px] font-semibold">
                        <span className={charColor(step.gz[0])}>{step.gz[0]}</span>
                        <span className={charColor(step.gz[1])}>{step.gz[1]}</span>
                      </div>
                      <div className="text-[10px] text-[var(--xs-text-muted)]">{step.startAge}岁</div>
                    </button>
                  )
                })}
              </div>

              {/* 对应十年流年宫格 */}
              {activeStep && activeStep.years.length > 0 && (
                <div className="grid grid-cols-5 sm:grid-cols-10 gap-1.5">
                  {activeStep.years.map((yr) => {
                    const isSelected = effectiveYearObj?.year === yr.year
                    const isNow = yr.year === currentYear
                    return (
                      <button
                        key={yr.year}
                        type="button"
                        onMouseEnter={() => setHoveredYearObj(yr)}
                        onMouseLeave={() => setHoveredYearObj(null)}
                        onClick={() => {
                          setSelectedStepIdx(effectiveStepIdx)
                          setSelectedYear(yr.year)
                        }}
                        className={cn(
                          'rounded-[10px] border px-1.5 py-2 text-center transition-all cursor-pointer tabular-nums',
                          isSelected
                            ? 'border-[var(--xs-digao-border)] bg-[var(--xs-digao-bg)] shadow-[var(--xs-shadow-xs)]'
                            : isNow
                              ? 'border-[var(--xs-brand-border)] bg-[var(--xs-baseplate-bg)]/70'
                              : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] hover:bg-[var(--xs-bg-hover)]',
                        )}
                      >
                        <div className="text-[10.5px] font-medium text-[var(--xs-text-secondary)]">
                          {yr.year}
                        </div>
                        <div className="my-0.5 font-serif-xs text-[15px] font-semibold">
                          <span className={charColor(yr.gz[0])}>{yr.gz[0]}</span>
                          <span className={charColor(yr.gz[1])}>{yr.gz[1]}</span>
                        </div>
                        <div className="text-[9.5px] text-[var(--xs-text-tertiary)]">
                          {yr.age}岁{yr.xiaoyun ? `·${yr.xiaoyun}` : ''}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
              <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">
                提示：鼠标移到大运或流年上即可在上方原局右侧实时预览对应岁运柱；点击锁定，便于结合今年流年发问。
              </div>
            </div>
          )}

          {/* Tab 2: 格局·用神（四大流派对照） */}
          {activeTab === 'geju' && (
            <div className="space-y-3">
              <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/70 p-3 text-[12.5px] space-y-1">
                <div><strong>格局：</strong>{detail.geju.pattern}</div>
                {detail.geju.outcome && <div className="text-[var(--xs-text-secondary)]">{detail.geju.outcome}</div>}
              </div>
              {detail.geju.schools.length > 0 && (
                <div className="overflow-x-auto rounded-[10px] border border-[var(--xs-border)]">
                  <table className="w-full text-left text-[12px]">
                    <thead className="bg-[var(--xs-bg-subtle)] text-[var(--xs-text-tertiary)]">
                      <tr>
                        <th className="px-3 py-2 font-medium whitespace-nowrap">流派</th>
                        <th className="px-3 py-2 font-medium whitespace-nowrap">喜用</th>
                        <th className="px-3 py-2 font-medium whitespace-nowrap">忌</th>
                        <th className="px-3 py-2 font-medium">备注</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--xs-border)]">
                      {detail.geju.schools.map((sc) => (
                        <tr key={sc.name}>
                          <td className="px-3 py-2 font-medium whitespace-nowrap">{sc.name}</td>
                          <td className="px-3 py-2 text-[var(--xs-success-fg)] whitespace-nowrap">{sc.favor}</td>
                          <td className="px-3 py-2 text-[var(--xs-danger-fg)] whitespace-nowrap">{sc.avoid}</td>
                          <td className="px-3 py-2 text-[var(--xs-text-secondary)]">{sc.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {(detail.geju.variants.length > 0 || detail.geju.misc.length > 0) && (
                <div className="space-y-1 text-[12px] text-[var(--xs-text-secondary)]">
                  {detail.geju.variants.map((v) => <div key={v}>• 变格参考：{v}</div>)}
                  {detail.geju.misc.map((m) => <div key={m}>• 杂格参考：{m}</div>)}
                </div>
              )}
            </div>
          )}

          {/* Tab 3: 神煞与干支合冲 */}
          {activeTab === 'shensha' && (
            <div className="space-y-3">
              {hoveredShensha && (
                <div className="rounded-[10px] border border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/50 px-3 py-2 text-[12px]">
                  <strong className="text-[var(--xs-brand)]">{hoveredShensha}：</strong>
                  <span>{SHENSHA_HINTS[hoveredShensha] || '传统神煞参考项（具体吉凶须结合原局用神与岁运）。'}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {([
                  ['year', '年柱'], ['month', '月柱'], ['day', '日柱'], ['hour', '时柱'],
                  ['taiyuan', '胎元'], ['minggong', '命宫'], ['shengong', '身宫'],
                ] as const).map(([key, label]) => {
                  const list = detail.shensha.byPillar[key] || []
                  if (list.length === 0) return null
                  return (
                    <div key={key} className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/50 p-2.5 space-y-1.5">
                      <div className="text-[11.5px] font-medium text-[var(--xs-text-tertiary)]">{label}</div>
                      <div className="flex flex-wrap gap-1">
                        {list.map((s) => (
                          <span
                            key={`${key}-${s.name}-${s.scope}`}
                            onMouseEnter={() => setHoveredShensha(s.name)}
                            onMouseLeave={() => setHoveredShensha(null)}
                            className="rounded-md border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-1.5 py-0.5 text-[11px] text-[var(--xs-text-primary)] hover:border-[var(--xs-brand-border)] hover:text-[var(--xs-brand)] cursor-help transition-colors"
                          >
                            {s.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
              {detail.relations.length > 0 && (
                <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-readonly)] p-3 space-y-1.5 text-[12px]">
                  <div className="font-medium text-[var(--xs-text-primary)]">干支合冲刑穿破</div>
                  {detail.relations.map((r) => (
                    <div key={r.kind} className="flex items-start gap-2">
                      <Badge tone="neutral" className="shrink-0">{r.kind}</Badge>
                      <span className="text-[var(--xs-text-secondary)]">{r.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab 4: 盲派结构、月令司令与卦释 */}
          {activeTab === 'mangpai' && (
            <div className="space-y-3 text-[12.5px]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/60 p-3 space-y-1.5">
                  <div className="font-semibold text-[var(--xs-text-primary)]">盲派结构（象法参考）</div>
                  {detail.mangpai.binzhu && <div>宾主：{detail.mangpai.binzhu}</div>}
                  {detail.mangpai.routes.map((rt) => <div key={rt} className="text-[var(--xs-text-secondary)]">• {rt}</div>)}
                  {detail.mangpai.feishen && <div className="text-[var(--xs-text-tertiary)]">废神：{detail.mangpai.feishen}</div>}
                </div>
                <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)]/60 p-3 space-y-1.5">
                  <div className="font-semibold text-[var(--xs-text-primary)]">月令司令（分野）</div>
                  <div>{detail.siling.summary}</div>
                  <div className="text-[var(--xs-text-secondary)]">{detail.siling.rotation}</div>
                  {detail.siling.version && <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">口径：{detail.siling.version}</div>}
                </div>
              </div>
              {detail.guashi.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {detail.guashi.map((g) => (
                    <div key={g.label} className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 py-2 space-y-0.5 text-[12px]">
                      <div className="font-medium text-[var(--xs-text-primary)]">{g.label}</div>
                      <div className="text-[var(--xs-text-secondary)]">本卦 {g.ben} · 互卦 {g.hu}</div>
                      <div className="text-[var(--xs-text-tertiary)]">旁通 {g.pangtong}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      </div>
    </Card>
  )
}
