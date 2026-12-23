import { useState } from 'react'
import { ChevronDown, ChevronUp, SlidersHorizontal } from 'lucide-react'
import { usePrototype } from '../../store/prototype-store'
import { useRouter } from '../../router'
import type { PrototypeMode } from '../../types/prototype'
import { cn } from '../ui/primitives'

const MODES: Array<{ id: PrototypeMode; label: string }> = [
  { id: 'normal', label: '日常已立底座' },
  { id: 'coldStart', label: '首次冷启动' },
  { id: 'noModel', label: '未配 AI 模型' },
  { id: 'bestOf', label: '合参对比中' },
  { id: 'empty', label: '空态' },
  { id: 'loading', label: '加载态' },
  { id: 'error', label: '错误态' },
]

/**
 * 仅 dev / 原型走查模式可见的状态切换器（停靠侧栏底部，零内容遮挡）。
 */
export function PrototypeSwitcher() {
  const { mode, setMode, showSwitcher, setOverlays, activeSessionId, reopenApprovalDemo } = usePrototype()
  const { navigate } = useRouter()
  const [expanded, setExpanded] = useState(false)

  if (!showSwitcher) return null

  const currentLabel = MODES.find((m) => m.id === mode)?.label ?? mode

  return (
    <div className="relative">
      {expanded && (
        <div className="absolute bottom-10 left-0 z-50 w-[264px] rounded-[14px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-overlay)] p-3 shadow-[var(--xs-shadow-lg)] space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--xs-brand)]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              原型状态预览
            </span>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="rounded-md p-0.5 text-[var(--xs-text-tertiary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
              aria-label="收起状态切换器"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setMode(m.id)
                  if (m.id === 'bestOf') navigate('/consult')
                  if (m.id === 'coldStart') navigate('/')
                }}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors cursor-pointer',
                  mode === m.id
                    ? 'bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] border-transparent'
                    : 'bg-[var(--xs-bg-subtle)] text-[var(--xs-text-secondary)] border-[var(--xs-border)] hover:border-[var(--xs-brand-border)]',
                )}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="pt-2 border-t border-[var(--xs-border)] flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false }))
              }}
              className="rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2 py-1 text-[11px] text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
            >
              打开八字向导
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                reopenApprovalDemo()
                navigate('/consult')
              }}
              className="rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2 py-1 text-[11px] text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
            >
              打开审批演示
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                setOverlays((p) => ({ ...p, sedimentSessionId: activeSessionId || 'demo' }))
              }}
              className="rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2 py-1 text-[11px] text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
            >
              沉淀确认预览
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false)
                setOverlays((p) => ({ ...p, mountDrawerOpen: true }))
              }}
              className="rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2 py-1 text-[11px] text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] cursor-pointer"
            >
              打开挂载抽屉
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setExpanded((p) => !p)}
        className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-dashed border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/55 px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--xs-brand)] hover:bg-[var(--xs-brand-soft)] transition-colors cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          <SlidersHorizontal className="h-3 w-3 shrink-0" />
          <span className="truncate">原型：{currentLabel}</span>
        </span>
        <ChevronUp className={cn('h-3.5 w-3.5 shrink-0 transition-transform', expanded && 'rotate-180')} />
      </button>
    </div>
  )
}
