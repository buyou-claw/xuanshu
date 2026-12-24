import React, { createContext, useCallback, useContext, useState } from 'react'
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react'
import { cn } from './primitives'

export type ToastTone = 'info' | 'success' | 'warning' | 'danger'

interface ToastItem {
  id: number
  title: string
  description?: string
  tone: ToastTone
  action?: { label: string; onClick: () => void }
}

interface ToastContextValue {
  pushToast: (toast: Omit<ToastItem, 'id'>) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

let nextId = 1

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const pushToast = useCallback(
    (toast: Omit<ToastItem, 'id'>) => {
      const id = nextId++
      setItems((prev) => [...prev.slice(-2), { ...toast, id }])
      window.setTimeout(() => dismiss(id), 3200)
    },
    [dismiss],
  )

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[min(360px,calc(100vw-32px))]"
      >
        {items.map((item) => (
          <div
            key={item.id}
            className={cn(
              'pointer-events-auto flex items-start gap-2.5 rounded-[12px] border px-3.5 py-2.5 shadow-[var(--xs-shadow-lg)] bg-[var(--xs-bg-overlay)] text-[var(--xs-text-primary)]',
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
              <div className="text-[13px] font-medium leading-snug">{item.title}</div>
              {item.description && (
                <div className="mt-0.5 text-[12px] text-[var(--xs-text-secondary)] leading-relaxed">
                  {item.description}
                </div>
              )}
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick()
                    dismiss(item.id)
                  }}
                  className="mt-1.5 text-[12px] font-medium text-[var(--xs-brand)] hover:underline cursor-pointer"
                >
                  {item.action.label}
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              className="shrink-0 rounded-md p-0.5 text-[var(--xs-text-muted)] hover:text-[var(--xs-text-primary)] cursor-pointer"
              aria-label="关闭提示"
            >
              <X className="h-3.5 w-3.5" />
            </button>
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
