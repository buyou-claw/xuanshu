import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CornerDownLeft, Search } from 'lucide-react'
import { cn } from '../ui/primitives'

export interface CommandItem {
  id: string
  group: string
  title: string
  subtitle?: string
  keywords?: string
  icon?: React.ReactNode
  onSelect: () => void
}

export function CommandPalette({
  open,
  onClose,
  items,
}: {
  open: boolean
  onClose: () => void
  items: CommandItem[]
}) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      window.setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [open])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((item) => {
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.group} ${item.keywords ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [items, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length))
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((prev) =>
          filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
        )
      } else if (event.key === 'Enter') {
        const picked = filtered[activeIndex]
        if (picked) {
          event.preventDefault()
          picked.onSelect()
          onClose()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, filtered, activeIndex, onClose])

  if (!open) return null

  const grouped = new Map<string, Array<{ item: CommandItem; index: number }>>()
  filtered.forEach((item, index) => {
    const list = grouped.get(item.group) ?? []
    list.push({ item, index })
    grouped.set(item.group, list)
  })

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center pt-[12vh] px-4 bg-[var(--xs-bg-mask)] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="命令面板"
    >
      <div className="w-full max-w-[560px] overflow-hidden rounded-[16px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-overlay)] shadow-[var(--xs-shadow-lg)]">
        <div className="flex items-center gap-2.5 border-b border-[var(--xs-border)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--xs-text-tertiary)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索页面、档案、藏库条目或动作…"
            className="w-full bg-transparent text-[14.5px] text-[var(--xs-text-primary)] placeholder:text-[var(--xs-text-muted)] focus:outline-none"
          />
          <kbd className="rounded-md border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--xs-text-tertiary)]">
            Esc
          </kbd>
        </div>

        <div className="max-h-[58vh] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-[var(--xs-text-tertiary)]">
              没有匹配「{query}」的入口或条目。
            </div>
          ) : (
            Array.from(grouped.entries()).map(([groupName, entries]) => (
              <div key={groupName} className="mb-2 last:mb-0">
                <div className="px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-[var(--xs-text-tertiary)]">
                  {groupName}
                </div>
                {entries.map(({ item, index }) => {
                  const selected = index === activeIndex
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => {
                        item.onSelect()
                        onClose()
                      }}
                      className={cn(
                        'w-full flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 text-left transition-colors cursor-pointer',
                        selected
                          ? 'bg-[var(--xs-bg-active)] text-[var(--xs-text-primary)]'
                          : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)]',
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {item.icon && (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-text-secondary)]">
                            {item.icon}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-[13.5px] font-medium text-[var(--xs-text-primary)]">
                            {item.title}
                          </div>
                          {item.subtitle && (
                            <div className="truncate text-[12px] text-[var(--xs-text-tertiary)]">
                              {item.subtitle}
                            </div>
                          )}
                        </div>
                      </div>
                      {selected && (
                        <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--xs-text-tertiary)]" />
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
