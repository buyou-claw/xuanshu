import React from 'react'

export type WuXingElement = '木' | '火' | '土' | '金' | '水'

const ORDER: WuXingElement[] = ['木', '火', '土', '金', '水']

const WX_META: Record<WuXingElement, { key: string; title: string; colorVar: string; glowVar: string; bgVar: string }> = {
  木: { key: 'wood', title: '青木 · 竹叶灵纹', colorVar: 'var(--xs-wx-wood)', glowVar: 'var(--xs-wx-wood-glow)', bgVar: 'var(--xs-wx-wood-bg)' },
  火: { key: 'fire', title: '赤火 · 烈焰灵纹', colorVar: 'var(--xs-wx-fire)', glowVar: 'var(--xs-wx-fire-glow)', bgVar: 'var(--xs-wx-fire-bg)' },
  土: { key: 'earth', title: '玄土 · 山岩灵纹', colorVar: 'var(--xs-wx-earth)', glowVar: 'var(--xs-wx-earth-glow)', bgVar: 'var(--xs-wx-earth-bg)' },
  金: { key: 'metal', title: '月金 · 锋刃灵纹', colorVar: 'var(--xs-wx-metal)', glowVar: 'var(--xs-wx-metal-glow)', bgVar: 'var(--xs-wx-metal-bg)' },
  水: { key: 'water', title: '湛水 · 寒波灵纹', colorVar: 'var(--xs-wx-water)', glowVar: 'var(--xs-wx-water-glow)', bgVar: 'var(--xs-wx-water-bg)' },
}

const CX = 150
const CY = 148
const RADIUS = 98

function nodePos(index: number) {
  const angle = (-Math.PI / 2) + (index * Math.PI * 2) / 5
  return {
    x: CX + Math.cos(angle) * RADIUS,
    y: CY + Math.sin(angle) * RADIUS,
  }
}

function sigilPath(el: WuXingElement): React.ReactNode {
  if (el === '木') {
    return (
      <>
        <path d="M0 -8 C5 -4 6 2 0 8 C-6 2 -5 -4 0 -8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M0 -6 V7 M0 0 L3 -2 M0 2 L-3 0" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </>
    )
  }
  if (el === '火') {
    return (
      <path d="M0 -8 C3 -3 6 -1 5 4 C4 7 2 8 0 8 C-2 8 -4 7 -5 4 C-6 0 -3 -2 -1 -5 C0 -3 1 -4 0 -8 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    )
  }
  if (el === '土') {
    return (
      <>
        <path d="M-7 5 L-1 -6 L5 5 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M-1 5 L4 -3 L8 5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </>
    )
  }
  if (el === '金') {
    return (
      <>
        <path d="M0 -8 L6 0 L0 8 L-6 0 Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M0 -4 V4 M-3 0 H3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </>
    )
  }
  return (
    <>
      <path d="M-7 -2 Q-3.5 -6 0 -2 T7 -2" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M-6 3 Q-3 -1 0 3 T6 3" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </>
  )
}

export function getWuXingRelations(el: WuXingElement) {
  const idx = ORDER.indexOf(el)
  const shengMe = ORDER[(idx + 4) % 5]
  const meSheng = ORDER[(idx + 1) % 5]
  const keMe = ORDER[(idx + 3) % 5]
  const meKe = ORDER[(idx + 2) % 5]
  return { shengMe, meSheng, keMe, meKe }
}

/**
 * 交互式「五行相生相克灵脉星图」（纯内联 SVG，零外链 CDN，遵循减动效）。
 * 悬停/点击任一五行节点时高亮「生我 / 我生 / 克我 / 我克」四条光轨，
 * 并通过 onSelectElement 联动下方六柱灵签点亮对应干支与藏干。
 */
export function WuXingStarMap({
  selected,
  onSelectElement,
}: {
  selected: WuXingElement
  onSelectElement: (el: WuXingElement) => void
}) {
  const rel = getWuXingRelations(selected)
  const meta = WX_META[selected]
  const activeIdx = ORDER.indexOf(selected)

  const shengEdges: Array<{ from: number; to: number; role: 'shengMe' | 'meSheng' | 'none' }> = ORDER.map((_, i) => {
    const to = (i + 1) % 5
    const role = to === activeIdx ? 'shengMe' : i === activeIdx ? 'meSheng' : 'none'
    return { from: i, to, role }
  })

  const keEdges: Array<{ from: number; to: number; role: 'keMe' | 'meKe' | 'none' }> = ORDER.map((_, i) => {
    const to = (i + 2) % 5
    const role = to === activeIdx ? 'keMe' : i === activeIdx ? 'meKe' : 'none'
    return { from: i, to, role }
  })

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 300 296"
        className="w-full max-w-[262px] select-none"
        role="img"
        aria-label={`五行相生相克灵脉星图，当前聚焦${selected}行`}
      >
        <defs>
          <radialGradient id="xs-star-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={meta.colorVar} stopOpacity="0.24" />
            <stop offset="100%" stopColor={meta.colorVar} stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* 24 刻度缓转星轨外环 */}
        <g className="xs-orbit-slow" style={{ transformOrigin: `${CX}px ${CY}px` }}>
          <circle cx={CX} cy={CY} r={134} fill="none" stroke="var(--xs-gilt-border)" strokeWidth="0.9" strokeDasharray="3 5" opacity="0.72" />
          {Array.from({ length: 24 }).map((_, i) => {
            const ang = (i * Math.PI * 2) / 24
            const r1 = i % 6 === 0 ? 123 : 128
            const r2 = 134
            return (
              <line
                key={i}
                x1={CX + Math.cos(ang) * r1}
                y1={CY + Math.sin(ang) * r1}
                x2={CX + Math.cos(ang) * r2}
                y2={CY + Math.sin(ang) * r2}
                stroke="var(--xs-gilt-border)"
                strokeWidth={i % 6 === 0 ? 1.5 : 0.8}
                opacity={i % 6 === 0 ? 0.9 : 0.55}
              />
            )
          })}
        </g>

        <circle cx={CX} cy={CY} r={116} fill="url(#xs-star-core-glow)" className="xs-aura-pulse" />
        <circle cx={CX} cy={CY} r={104} fill="none" stroke="var(--xs-border)" strokeWidth="0.8" />

        {/* 内五角星（相克） */}
        {keEdges.map(({ from, to, role }) => {
          const a = nodePos(from)
          const b = nodePos(to)
          const active = role !== 'none'
          const stroke = active ? 'var(--xs-seal-fg)' : 'var(--xs-border)'
          return (
            <line
              key={`ke-${from}-${to}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={stroke}
              strokeWidth={active ? 1.9 : 0.9}
              opacity={active ? 0.92 : 0.42}
              className={active ? 'xs-dash-animate-fast' : undefined}
            />
          )
        })}

        {/* 外五边形（相生） */}
        {shengEdges.map(({ from, to, role }) => {
          const a = nodePos(from)
          const b = nodePos(to)
          const active = role !== 'none'
          const stroke = active ? meta.colorVar : 'var(--xs-gilt-border)'
          return (
            <line
              key={`sheng-${from}-${to}`}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={stroke}
              strokeWidth={active ? 2.2 : 1.05}
              opacity={active ? 0.96 : 0.58}
              className={active ? 'xs-dash-animate' : undefined}
            />
          )
        })}

        {/* 中心灵印提示 */}
        <g transform={`translate(${CX}, ${CY})`}>
          <circle r={30} fill="var(--xs-bg-surface)" stroke={meta.colorVar} strokeWidth="1.2" opacity="0.92" />
          <text textAnchor="middle" y="-2" fill={meta.colorVar} style={{ fontFamily: 'var(--xs-font-serif)', fontSize: '13px', fontWeight: 600 }}>
            {selected}行灵脉
          </text>
          <text textAnchor="middle" y="13" fill="var(--xs-text-tertiary)" style={{ fontSize: '9.5px' }}>
            生克联动
          </text>
        </g>

        {/* 五行灵纹节点 */}
        {ORDER.map((el, i) => {
          const p = nodePos(i)
          const m = WX_META[el]
          const isActive = el === selected
          return (
            <g
              key={el}
              transform={`translate(${p.x}, ${p.y})`}
              role="button"
              tabIndex={0}
              aria-label={`聚焦${el}行`}
              aria-pressed={isActive}
              onClick={() => onSelectElement(el)}
              onMouseEnter={() => onSelectElement(el)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  onSelectElement(el)
                }
              }}
              className="cursor-pointer outline-none"
              style={{ color: m.colorVar }}
            >
              {isActive && (
                <circle r={27} fill={m.bgVar} stroke={m.colorVar} strokeWidth="1.2" opacity="0.6" className="xs-orbit-rev" strokeDasharray="4 4" />
              )}
              <circle
                r={21}
                fill={isActive ? m.bgVar : 'var(--xs-bg-surface)'}
                stroke={isActive ? m.colorVar : 'var(--xs-border-strong)'}
                strokeWidth={isActive ? 2 : 1.1}
              />
              <g transform="translate(0, -3) scale(0.95)">{sigilPath(el)}</g>
              <text
                textAnchor="middle"
                y="16"
                fill="var(--xs-text-primary)"
                style={{ fontFamily: 'var(--xs-font-serif)', fontSize: '10.5px', fontWeight: 600 }}
              >
                {el}
              </text>
            </g>
          )
        })}
      </svg>

      <div className="mt-1 text-center text-[11px] text-[var(--xs-text-tertiary)]">
        {meta.title} · 悬停或点选节点联动六柱灵签
      </div>
      <div className="sr-only">
        生我：{rel.shengMe}生{selected}；我生：{selected}生{rel.meSheng}；克我：{rel.keMe}克{selected}；我克：{selected}克{rel.meKe}。
      </div>
    </div>
  )
}

export const WUXING_STYLE_META = WX_META
