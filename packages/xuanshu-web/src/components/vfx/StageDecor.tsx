import React from 'react'
import { Lock } from 'lucide-react'
import { useTheme } from '../../theme'
import { SpiritParticles } from './SpiritParticles'

/**
 * 大运/流年 → 日主 SVG 贝塞尔能量弧（仅星穹五行风格渲染）。
 */
export function DayunEnergyArc({
  dayunGz,
  liunianGz,
  dayMasterGz,
}: {
  dayunGz?: string
  liunianGz?: string
  dayMasterGz?: string
}) {
  const { visualStyle } = useTheme()
  if (visualStyle !== 'astral' || (!dayunGz && !liunianGz) || !dayMasterGz) return null
  const label = dayunGz ? `大运 ${dayunGz} → 日主 ${dayMasterGz}` : `流年 ${liunianGz} → 日主 ${dayMasterGz}`
  return (
    <div className="relative hidden lg:block h-[38px] -mb-1 pointer-events-none select-none" aria-hidden="true">
      <svg viewBox="0 0 1200 44" preserveAspectRatio="none" className="h-full w-full overflow-visible">
        {/* 日主中心在 6 栏第 3 栏 (≈500)，大运在第 5 栏 (≈900)，流年在第 6 栏 (≈1100) */}
        {dayunGz && (
          <path
            d="M 900 42 Q 700 2 500 42"
            fill="none"
            stroke="var(--xs-gilt-bright)"
            strokeWidth="1.9"
            opacity="0.88"
            className="xs-dash-animate"
          />
        )}
        {liunianGz && (
          <path
            d="M 1100 42 Q 800 -6 500 42"
            fill="none"
            stroke="var(--xs-seal-fg)"
            strokeWidth="1.35"
            opacity="0.62"
            className="xs-dash-animate-fast"
          />
        )}
        <circle cx="500" cy="40" r="4" fill="var(--xs-gilt-bright)" />
        {dayunGz && <circle cx="900" cy="40" r="3.5" fill="var(--xs-gilt-bright)" />}
        {liunianGz && <circle cx="1100" cy="40" r="3" fill="var(--xs-seal-fg)" />}
      </svg>
      <span
        className="absolute top-0 left-[58%] -translate-x-1/2 rounded-full border border-[var(--xs-gilt-border)] bg-[var(--xs-bg-surface)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--xs-gilt)] shadow-[var(--xs-shadow-xs)] whitespace-nowrap"
      >
        {label}
      </span>
    </div>
  )
}

/**
 * 双人合盘「命格共鸣弧」舞台（100% 驱动自真实 synastry.dayMasterRelations 数据）。
 */
export function SynastryResonanceStage({
  leftLabel,
  leftStem,
  rightLabel,
  rightStem,
  relation,
  summary,
}: {
  leftLabel: string
  leftStem: string
  rightLabel: string
  rightStem: string
  relation: string
  summary: string
}) {
  const { visualStyle } = useTheme()
  if (visualStyle !== 'astral') return null
  const isConflict = relation.includes('克') || relation.includes('冲')
  const arcColor = isConflict ? 'var(--xs-seal-fg)' : 'var(--xs-wx-wood)'
  const arcGlow = isConflict ? 'var(--xs-wx-fire-glow)' : 'var(--xs-wx-wood-glow)'

  return (
    <div className="xs-corner-frame relative overflow-hidden rounded-[12px] border border-[var(--xs-gilt-border)] px-4 py-3.5" style={{ background: 'var(--xs-stage-bg)' }}>
      <div className="relative z-10 grid grid-cols-[1fr_minmax(120px,1.5fr)_1fr] items-center gap-3">
        <div className="rounded-[10px] border border-[var(--xs-gilt-border)] bg-[var(--xs-bg-surface)]/92 px-3 py-2 text-center shadow-[var(--xs-shadow-xs)]">
          <div className="text-[11px] text-[var(--xs-text-tertiary)] truncate">{leftLabel}</div>
          <div className="mt-0.5 font-serif-xs text-[20px] font-semibold text-[var(--xs-text-primary)]">{leftStem}</div>
        </div>

        <div className="relative flex flex-col items-center justify-center">
          <svg viewBox="0 0 260 56" className="h-[46px] w-full overflow-visible" aria-hidden="true">
            <path d="M 8 42 Q 130 -6 252 42" fill="none" stroke={arcColor} strokeWidth="2.2" opacity="0.9" className="xs-dash-animate" />
            <path d="M 8 42 Q 130 72 252 42" fill="none" stroke="var(--xs-gilt-bright)" strokeWidth="1.2" opacity="0.55" className="xs-dash-animate-fast" />
            <circle cx="8" cy="42" r="4" fill={arcColor} />
            <circle cx="252" cy="42" r="4" fill={arcColor} />
          </svg>
          <span
            className="absolute top-1/2 -translate-y-1/2 rounded-full border bg-[var(--xs-bg-surface)] px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap"
            style={{
              borderColor: arcColor,
              color: arcColor,
              boxShadow: `0 0 14px -4px ${arcGlow}`,
            }}
          >
            {relation}
          </span>
        </div>

        <div className="rounded-[10px] border border-[var(--xs-gilt-border)] bg-[var(--xs-bg-surface)]/92 px-3 py-2 text-center shadow-[var(--xs-shadow-xs)]">
          <div className="text-[11px] text-[var(--xs-text-tertiary)] truncate">{rightLabel}</div>
          <div className="mt-0.5 font-serif-xs text-[20px] font-semibold text-[var(--xs-text-primary)]">{rightStem}</div>
        </div>
      </div>
      <div className="relative z-10 mt-2 text-center text-[12px] text-[var(--xs-text-secondary)]">
        {summary}
      </div>
    </div>
  )
}

/**
 * 今日页昼夜天空水墨山影 Hero 舞台（星穹五行风格渲染，素雅笺纸保持纯文本页头）。
 */
export function TodaySkyStage({
  dateHeader,
  ganzhiBadge,
  dayMasterText,
  children,
}: {
  dateHeader: string
  ganzhiBadge?: string
  dayMasterText?: string
  children?: React.ReactNode
}) {
  const { visualStyle, resolved } = useTheme()
  if (visualStyle !== 'astral') {
    return <>{children}</>
  }
  const isDark = resolved === 'dark'

  return (
    <div className="xs-today-stage xs-corner-frame relative overflow-hidden rounded-[16px] px-6 py-5 lg:px-7">
      {/* 新海诚式昼夜水墨山影（100% 纯离线 SVG） */}
      <svg
        viewBox="0 0 960 150"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[112px] w-full opacity-45"
      >
        <path
          d="M0 112 Q160 66 320 96 T640 78 T960 94 L960 150 L0 150 Z"
          fill={isDark ? '#1a2f59' : '#c7ddf3'}
        />
        <path
          d="M0 124 Q220 92 430 118 T860 98 L960 108 L960 150 L0 150 Z"
          fill={isDark ? '#111d3a' : '#dce9f7'}
        />
        <path
          d="M0 134 Q300 116 600 130 T960 122 L960 150 L0 150 Z"
          fill={isDark ? '#0e172e' : '#f1e7d2'}
          opacity="0.7"
        />
      </svg>

      {/* 强化版轻量粒子层（today 36 粒） */}
      <SpiritParticles preset="today" />

      <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-[12.5px] font-medium tracking-wide text-[var(--xs-text-secondary)]">
            {dateHeader}
          </div>
          <div className="flex flex-wrap items-baseline gap-3">
            <h1 className="font-serif-xs text-[30px] font-semibold leading-tight tracking-tight text-[var(--xs-text-primary)]">
              今日
            </h1>
            {ganzhiBadge && (
              <span className="rounded-full border border-[var(--xs-gilt-border)] bg-[var(--xs-gilt-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--xs-gilt)]">
                {ganzhiBadge}
              </span>
            )}
          </div>
          <p className="text-[12.5px] text-[var(--xs-text-secondary)]">
            先看定数，再定今日取舍
          </p>
        </div>

        {/* 右侧缓转日主灵环 */}
        {dayMasterText && (
          <div className="relative flex h-[84px] w-[84px] shrink-0 items-center justify-center select-none" aria-hidden="true">
            <svg viewBox="0 0 92 92" className="absolute inset-0 h-full w-full xs-orbit-slow">
              <circle cx="46" cy="46" r="41" fill="none" stroke="var(--xs-gilt-border)" strokeWidth="1.2" strokeDasharray="4 4" />
              <circle cx="46" cy="5" r="2.6" fill="var(--xs-gilt-bright)" />
              <circle cx="46" cy="87" r="2" fill="var(--xs-wx-wood)" />
            </svg>
            <div className="flex h-[62px] w-[62px] flex-col items-center justify-center rounded-full border border-[var(--xs-gilt-border)] bg-[var(--xs-bg-surface)]/92 shadow-[var(--xs-shadow-xs)]">
              <span className="font-serif-xs text-[17px] font-semibold leading-none text-[var(--xs-text-primary)]">
                {dayMasterText}
              </span>
              <span className="mt-1 text-[9.5px] text-[var(--xs-text-tertiary)]">日主</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 藏库玄铁结界隔离横幅（保持「仅本地 · AI 不可读」单一权威声明）。
 */
export function CangBarrierBanner({ count }: { count: number }) {
  const { visualStyle } = useTheme()
  if (visualStyle !== 'astral') return null
  return (
    <div className="xs-cang-barrier rounded-[12px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--xs-noai-border)] bg-[var(--xs-bg-surface)]/80 text-[var(--xs-noai-fg)]">
          <Lock className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--xs-text-primary)]">
            <span>藏库永不进入 AI 上下文 · 玄铁结界隔离（仅本地 · AI 不可读）</span>
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--xs-text-secondary)]">
            只记录本地路径、签与跳转入口；玄枢不读取文件内容、不建索引、绝不向任何模型发送。
          </div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 text-[11.5px] text-[var(--xs-noai-fg)]">
        <span className="rounded border border-[var(--xs-noai-border)] bg-[var(--xs-bg-surface)]/75 px-2 py-0.5">零模型通道</span>
        <span className="rounded border border-[var(--xs-noai-border)] bg-[var(--xs-bg-surface)]/75 px-2 py-0.5 tabular-nums">指针 {count} 条</span>
      </div>
    </div>
  )
}

/**
 * Layer 1 古铜星轨罗盘微徽章（用于 HecanCard 证据层区分）。
 */
export function CompassOrbBadge() {
  const { visualStyle } = useTheme()
  if (visualStyle !== 'astral') return null
  return (
    <svg viewBox="0 0 28 28" className="h-5 w-5 shrink-0 text-[var(--xs-baseplate-fg)] xs-orbit-slow" aria-hidden="true">
      <circle cx="14" cy="14" r="11.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="2.5 2.5" opacity="0.8" />
      <path d="M14 4 L16.2 14 L14 24 L11.8 14 Z" fill="currentColor" opacity="0.72" />
      <circle cx="14" cy="14" r="2" fill="var(--xs-bg-surface)" stroke="currentColor" strokeWidth="1" />
    </svg>
  )
}
