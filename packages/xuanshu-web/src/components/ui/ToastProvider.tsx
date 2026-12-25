import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from './primitives'

export type ToastTone = 'info' | 'success' | 'warning' | 'danger'

export const MAX_TOAST_STACK = 2

export interface ToastItem {
  id: number
  title: string
  description?: string
  tone: ToastTone
  action?: { label: string; onClick: () => void }
  routeKey?: string
  persistAcrossRoutes?: boolean
}

export type ToastInput = Omit<ToastItem, 'id'>

interface ToastContextValue {
  pushToast: (toast: ToastInput) => void
  dismissToast: (id: number) => void
  clearToasts: () => void
  syncRoute: (routeKey: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

let nextId = 1

export function getTopLevelRoute(pathname: string): string {
  const seg = (pathname || '/').split('/').filter(Boolean)[0]
  if (!seg) return 'today'
  return seg
}

export function getToastDurationMs(tone: ToastTone, hasAction: boolean): number {
  const base = tone === 'danger' ? 6000 : tone === 'warning' ? 4500 : 3200
  return hasAction ? Math.max(base, 6000) : base
}

export function enqueueToast(
  list: ToastItem[],
  toast: ToastItem,
  max: number = MAX_TOAST_STACK,
): ToastItem[] {
  const deduped = list.filter(
    (item) =>
      !(
        item.tone === toast.tone &&
        item.title === toast.title &&
        (item.description ?? '') === (toast.description ?? '')
      ),
  )
  return [...deduped, toast].slice(-Math.max(1, max))
}

export function pruneToastsForRoute(list: ToastItem[], nextRoute: string): ToastItem[] {
  return list.filter(
    (item) =>
      Boolean(item.persistAcrossRoutes) ||
      !item.routeKey ||
      item.routeKey === nextRoute,
  )
}

export function ToastProvider({
  children,
  routeKey,
}: {
  children: React.ReactNode
  routeKey?: string
}) {
  const [items, setItems] = useState<ToastItem[]>([])
  const activeRouteRef = useRef<string>(routeKey ?? 'today')
  const timersRef = useRef<Map<number, number>>(new Map())

  const clearTimer = useCallback((id: number) => {
    const handle = timersRef.current.get(id)
    if (handle !== undefined) {
      window.clearTimeout(handle)
      timersRef.current.delete(id)
    }
  }, [])

  const dismissToast = useCallback(
    (id: number) => {
      clearTimer(id)
      setItems((prev) => prev.filter((item) => item.id !== id))
    },
    [clearTimer],
  )

  const scheduleDismiss = useCallback(
    (item: ToastItem) => {
      clearTimer(item.id)
      const ms = getToastDurationMs(item.tone, Boolean(item.action))
      const handle = window.setTimeout(() => dismissToast(item.id), ms)
      timersRef.current.set(item.id, handle)
    },
    [clearTimer, dismissToast],
  )

  const clearToasts = useCallback(() => {
    for (const handle of timersRef.current.values()) {
      window.clearTimeout(handle)
    }
    timersRef.current.clear()
    setItems([])
  }, [])

  const syncRoute = useCallback(
    (nextRoute: string) => {
      const prevRoute = activeRouteRef.current
      activeRouteRef.current = nextRoute
      if (prevRoute === nextRoute) return
      setItems((prev) => {
        const kept = pruneToastsForRoute(prev, nextRoute)
        const keptIds = new Set(kept.map((t) => t.id))
        for (const item of prev) {
          if (!keptIds.has(item.id)) clearTimer(item.id)
        }
        return kept
      })
    },
    [clearTimer],
  )

  useEffect(() => {
    if (routeKey) syncRoute(routeKey)
  }, [routeKey, syncRoute])

  useEffect(() => {
    return () => {
      for (const handle of timersRef.current.values()) {
        window.clearTimeout(handle)
      }
      timersRef.current.clear()
    }
  }, [])

  const pushToast = useCallback(
    (toast: ToastInput) => {
      const id = nextId++
      const nextItem: ToastItem = {
        ...toast,
        id,
        routeKey: toast.routeKey ?? activeRouteRef.current,
      }
      setItems((prev) => {
        const nextList = enqueueToast(prev, nextItem, MAX_TOAST_STACK)
        const nextIds = new Set(nextList.map((t) => t.id))
        for (const existing of prev) {
          if (!nextIds.has(existing.id)) clearTimer(existing.id)
        }
        return nextList
      })
      scheduleDismiss(nextItem)
    },
    [clearTimer, scheduleDismiss],
  )

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast, clearToasts, syncRoute }}>
      {children}
      {/* 顶部主区居中轻提示：避开右下角发送 / 保存密钥 / 确认写入等主按钮，并避免遮挡左栏与页头标题 */}
      <div
        aria-live="polite"
        aria-label="操作提示"
        className="pointer-events-none fixed top-2.5 left-1/2 -translate-x-1/2 md:left-[calc(50%+128px)] z-[70] flex flex-col items-center gap-1.5 w-[min(340px,calc(100vw-32px))] xl:w-[min(360px,calc(100vw-32px))]"
      >
        {items.map((item, idx) => (
          <div
            key={item.id}
            data-toast-item="true"
            role={item.tone === 'danger' ? 'alert' : 'status'}
            onMouseEnter={() => clearTimer(item.id)}
            onMouseLeave={() => scheduleDismiss(item)}
            onFocus={() => clearTimer(item.id)}
            onBlur={() => scheduleDismiss(item)}
            className={cn(
              'pointer-events-auto w-full flex items-start gap-2 rounded-[11px] border px-3 py-1.5 shadow-[var(--xs-shadow-lg)] bg-[var(--xs-bg-overlay)] text-[var(--xs-text-primary)]',
              item.tone === 'success' && 'border-[var(--xs-success-border)]',
              item.tone === 'warning' && 'border-[var(--xs-warning-border)]',
              item.tone === 'danger' && 'border-[var(--xs-danger-border)]',
              item.tone === 'info' && 'border-[var(--xs-border-strong)]',
            )}
          >
            <span className="mt-0.5 shrink-0">
              {item.tone === 'success' && <CheckCircle2 className="h-4 w-4 text-[var(--xs-success-fg)]" />}
              {item.tone === 'warning' && <AlertCircle className="h-4 w-4 text-[var(--xs-warning-fg)]" />}
              {item.tone === 'danger' && <AlertCircle className="h-4 w-4 text-[var(--xs-danger-fg)]" />}
              {item.tone === 'info' && <Info className="h-4 w-4 text-[var(--xs-brand)]" />}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium leading-snug break-words">{item.title}</div>
              {item.description && (
                <div className="mt-0.5 text-[11.5px] text-[var(--xs-text-secondary)] leading-relaxed break-words">
                  {item.description}
                </div>
              )}
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick()
                    dismissToast(item.id)
                  }}
                  className="mt-1 rounded text-[11.5px] font-medium text-[var(--xs-brand)] hover:underline cursor-pointer"
                >
                  {item.action.label}
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {items.length > 1 && idx === 0 && (
                <button
                  type="button"
                  onClick={clearToasts}
                  className="rounded px-1.5 py-0.5 text-[11px] text-[var(--xs-text-tertiary)] hover:text-[var(--xs-text-primary)] hover:bg-[var(--xs-bg-hover)] cursor-pointer whitespace-nowrap"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="rounded-md p-0.5 text-[var(--xs-text-muted)] hover:text-[var(--xs-text-primary)] cursor-pointer"
                aria-label="关闭提示"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast 必须在 ToastProvider 内使用')
  return ctx
}
