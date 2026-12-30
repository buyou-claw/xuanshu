import React, { useEffect } from 'react'
import { AlertCircle, CheckCircle2, Info, Lock, ShieldAlert, X } from 'lucide-react'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

/* ─────────────────────────── Button ─────────────────────────── */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] hover:bg-[var(--xs-brand-hover)] border border-transparent shadow-[var(--xs-shadow-xs)]',
  secondary:
    'bg-[var(--xs-bg-subtle)] text-[var(--xs-text-primary)] hover:bg-[var(--xs-bg-active)] border border-[var(--xs-border)]',
  outline:
    'bg-transparent text-[var(--xs-text-primary)] hover:bg-[var(--xs-bg-hover)] border border-[var(--xs-border-strong)]',
  ghost:
    'bg-transparent text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] hover:bg-[var(--xs-bg-hover)] border border-transparent',
  danger:
    'bg-[var(--xs-danger-bg)] text-[var(--xs-danger-fg)] hover:brightness-95 border border-[var(--xs-danger-border)]',
}

const BUTTON_SIZES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs rounded-lg gap-1',
  sm: 'h-8 px-3 text-[13px] rounded-lg gap-1.5',
  md: 'h-9 px-3.5 text-sm rounded-[10px] gap-1.5',
  lg: 'h-10 px-4.5 text-sm rounded-[10px] gap-2',
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', className, type = 'button', disabled, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled}
      className={cn(
        'inline-flex items-center justify-center font-medium transition-all duration-150 cursor-pointer select-none whitespace-nowrap',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...props}
    />
  )
})

/* ─────────────────────────── Badge / Tag ─────────────────────────── */

export type BadgeTone =
  | 'neutral'
  | 'brand'
  | 'baseplate'
  | 'digao'
  | 'nonpu'
  | 'noai'
  | 'readonly'
  | 'locked'
  | 'success'
  | 'warning'
  | 'danger'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-[var(--xs-bg-subtle)] text-[var(--xs-text-secondary)] border-[var(--xs-border)]',
  brand: 'bg-[var(--xs-brand-soft)] text-[var(--xs-brand)] border-[var(--xs-brand-border)]',
  baseplate: 'bg-[var(--xs-baseplate-bg)] text-[var(--xs-baseplate-fg)] border-[var(--xs-baseplate-border)]',
  digao: 'bg-[var(--xs-digao-bg)] text-[var(--xs-digao-fg)] border-[var(--xs-digao-border)]',
  nonpu: 'bg-[var(--xs-nonpu-bg)] text-[var(--xs-nonpu-fg)] border-[var(--xs-nonpu-border)]',
  noai: 'bg-[var(--xs-noai-bg)] text-[var(--xs-noai-fg)] border-[var(--xs-noai-border)]',
  readonly: 'bg-[var(--xs-bg-readonly)] text-[var(--xs-text-secondary)] border-[var(--xs-border)]',
  locked: 'bg-[var(--xs-bg-locked)] text-[var(--xs-text-tertiary)] border-[var(--xs-border-strong)]',
  success: 'bg-[var(--xs-success-bg)] text-[var(--xs-success-fg)] border-[var(--xs-success-border)]',
  warning: 'bg-[var(--xs-warning-bg)] text-[var(--xs-warning-fg)] border-[var(--xs-warning-border)]',
  danger: 'bg-[var(--xs-danger-bg)] text-[var(--xs-danger-fg)] border-[var(--xs-danger-border)]',
}

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: BadgeTone
  className?: string
  children: React.ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11.5px] font-medium leading-[1.35] whitespace-nowrap',
        BADGE_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

/* ─────────────────────────── Card ─────────────────────────── */

export function Card({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-[14px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] shadow-[var(--xs-shadow-xs)]',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

/* ─────────────────────────── Input / Textarea ─────────────────────────── */

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...props }, ref) {
    return (
      <input
        ref={ref}
        className={cn(
          'h-9 w-full rounded-[10px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3 text-sm text-[var(--xs-text-primary)]',
          'placeholder:text-[var(--xs-text-muted)] transition-colors',
          'hover:border-[var(--xs-text-tertiary)] focus:border-[var(--xs-brand)] focus:outline-none',
          className,
        )}
        {...props}
      />
    )
  },
)

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...props }, ref) {
  return (
    <textarea
      ref={ref}
      className={cn(
        'w-full rounded-[12px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3.5 py-2.5 text-sm leading-relaxed text-[var(--xs-text-primary)]',
        'placeholder:text-[var(--xs-text-muted)] transition-colors resize-none',
        'hover:border-[var(--xs-text-tertiary)] focus:border-[var(--xs-brand)] focus:outline-none',
        className,
      )}
      {...props}
    />
  )
})

/* ─────────────────────────── Tabs ─────────────────────────── */

export interface TabOption<T extends string> {
  id: T
  label: string
  count?: number
  icon?: React.ReactNode
}

export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: TabOption<T>[]
  value: T
  onChange: (id: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={cn(
        'inline-flex items-center gap-1 rounded-[11px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-1',
        className,
      )}
    >
      {items.map((item) => {
        const active = item.id === value
        return (
          <button
            key={item.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-all cursor-pointer whitespace-nowrap',
              active
                ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                : 'text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] border border-transparent',
            )}
          >
            {item.icon}
            <span>{item.label}</span>
            {typeof item.count === 'number' && (
              <span
                className={cn(
                  'ml-0.5 tabular-nums text-[11px] px-1.5 py-0.2 rounded-full',
                  active
                    ? 'bg-[var(--xs-brand-soft)] text-[var(--xs-brand)]'
                    : 'bg-[var(--xs-bg-inset)] text-[var(--xs-text-tertiary)]',
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/* ─────────────────────────── Notice / Banner ─────────────────────────── */

export type NoticeTone = 'info' | 'warning' | 'danger' | 'success' | 'noai' | 'readonly'

const NOTICE_STYLES: Record<NoticeTone, { wrap: string; icon: React.ReactNode }> = {
  info: {
    wrap: 'bg-[var(--xs-digao-bg)] border-[var(--xs-digao-border)] text-[var(--xs-digao-fg)]',
    icon: <Info className="h-4 w-4 shrink-0" />,
  },
  warning: {
    wrap: 'bg-[var(--xs-warning-bg)] border-[var(--xs-warning-border)] text-[var(--xs-warning-fg)]',
    icon: <AlertCircle className="h-4 w-4 shrink-0" />,
  },
  danger: {
    wrap: 'bg-[var(--xs-danger-bg)] border-[var(--xs-danger-border)] text-[var(--xs-danger-fg)]',
    icon: <ShieldAlert className="h-4 w-4 shrink-0" />,
  },
  success: {
    wrap: 'bg-[var(--xs-success-bg)] border-[var(--xs-success-border)] text-[var(--xs-success-fg)]',
    icon: <CheckCircle2 className="h-4 w-4 shrink-0" />,
  },
  noai: {
    wrap: 'bg-[var(--xs-noai-bg)] border-[var(--xs-noai-border)] text-[var(--xs-noai-fg)]',
    icon: <Lock className="h-4 w-4 shrink-0" />,
  },
  readonly: {
    wrap: 'bg-[var(--xs-bg-readonly)] border-[var(--xs-border)] text-[var(--xs-text-secondary)]',
    icon: <Info className="h-4 w-4 shrink-0" />,
  },
}

export function Banner({
  tone = 'info',
  title,
  action,
  className,
  children,
}: {
  tone?: NoticeTone
  title?: React.ReactNode
  action?: React.ReactNode
  className?: string
  children?: React.ReactNode
}) {
  const style = NOTICE_STYLES[tone]
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 rounded-[12px] border px-3.5 py-2.5 text-[13px] leading-relaxed',
        style.wrap,
        className,
      )}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span className="mt-0.5">{style.icon}</span>
        <div className="min-w-0">
          {title && <div className="font-medium">{title}</div>}
          {children && <div className={cn(Boolean(title) && 'mt-0.5 opacity-90')}>{children}</div>}
        </div>
      </div>
      {action && <div className="shrink-0 flex items-center">{action}</div>}
    </div>
  )
}

/* ─────────────────────────── Top-most Escape stack ─────────────────────────── */

interface DialogEntry {
  token: symbol
  priority: number
}

const dialogStack: DialogEntry[] = []

function isTopDialog(token: symbol): boolean {
  if (dialogStack.length === 0) return false
  let top = dialogStack[0]
  for (let i = 1; i < dialogStack.length; i += 1) {
    if (dialogStack[i].priority >= top.priority) {
      top = dialogStack[i]
    }
  }
  return top.token === token
}

export function useDialogEscape(open: boolean, onClose: () => void, priority = 0) {
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const token = Symbol('dialog')
    dialogStack.push({ token, priority })
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isTopDialog(token)) {
        event.preventDefault()
        event.stopPropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      const idx = dialogStack.findIndex((entry) => entry.token === token)
      if (idx !== -1) dialogStack.splice(idx, 1)
    }
  }, [open, priority])
}

/* ─────────────────────────── Modal & ConfirmDialog ─────────────────────────── */

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-[520px]',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  subtitle?: React.ReactNode
  widthClass?: string
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  useDialogEscape(open, onClose)

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--xs-bg-mask)] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'w-full max-h-[88vh] flex flex-col rounded-[16px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-overlay)] shadow-[var(--xs-shadow-lg)] overflow-hidden',
          widthClass,
        )}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--xs-border)] shrink-0">
          <div className="min-w-0">
            <h2 className="text-[16px] font-semibold text-[var(--xs-text-primary)] leading-snug">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 text-[12.5px] text-[var(--xs-text-tertiary)] leading-relaxed">{subtitle}</p>
            )}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="关闭弹窗">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
}: {
  open: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  description: React.ReactNode
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      widthClass="max-w-[440px]"
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            size="sm"
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-[13.5px] leading-relaxed text-[var(--xs-text-secondary)]">{description}</div>
    </Modal>
  )
}

/* ─────────────────────────── Drawer ─────────────────────────── */

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  badge,
  widthClass = 'max-w-[520px]',
  footer,
  children,
}: {
  open: boolean
  onClose: () => void
  title: React.ReactNode
  subtitle?: React.ReactNode
  badge?: React.ReactNode
  widthClass?: string
  footer?: React.ReactNode
  children: React.ReactNode
}) {
  useDialogEscape(open, onClose)

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[var(--xs-bg-mask)] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={cn(
          'h-full w-full flex flex-col border-l border-[var(--xs-border-strong)] bg-[var(--xs-bg-overlay)] shadow-[var(--xs-shadow-lg)]',
          widthClass,
        )}
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[var(--xs-border)] shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[16px] font-semibold text-[var(--xs-text-primary)] leading-snug">{title}</h2>
              {badge}
            </div>
            {subtitle && (
              <p className="mt-1 text-[12.5px] text-[var(--xs-text-tertiary)] leading-relaxed">{subtitle}</p>
            )}
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="关闭抽屉">
            <X className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] shrink-0">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/* ─────────────────────────── EmptyState & Skeleton ─────────────────────────── */

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ReactNode
  title: string
  description: string
  action?: React.ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center rounded-[14px] border border-dashed border-[var(--xs-border-strong)] bg-[var(--xs-bg-subtle)]/60 px-6 py-12',
        className,
      )}
    >
      {icon && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--xs-bg-surface)] border border-[var(--xs-border)] text-[var(--xs-text-tertiary)]">
          {icon}
        </div>
      )}
      <div className="text-[15px] font-medium text-[var(--xs-text-primary)]">{title}</div>
      <p className="mt-1.5 max-w-[380px] text-[13px] leading-relaxed text-[var(--xs-text-secondary)]">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('xs-skeleton', className)} aria-hidden="true" />
}
