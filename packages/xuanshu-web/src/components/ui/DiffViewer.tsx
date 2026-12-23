import type { DiffLine } from '../../types/prototype'
import { cn } from './primitives'

export function DiffViewer({ lines, className }: { lines: DiffLine[]; className?: string }) {
  return (
    <div
      className={cn(
        'overflow-x-auto rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-inset)] font-mono text-[12.5px] leading-[1.65]',
        className,
      )}
    >
      {lines.map((line, index) => (
        <div
          key={index}
          className={cn(
            'flex gap-3 px-3 py-0.5 whitespace-pre-wrap break-words',
            line.type === 'add' && 'bg-[var(--xs-diff-add-bg)] text-[var(--xs-diff-add-fg)]',
            line.type === 'remove' && 'bg-[var(--xs-diff-del-bg)] text-[var(--xs-diff-del-fg)] line-through decoration-current/40',
            line.type === 'context' && 'text-[var(--xs-text-secondary)]',
          )}
        >
          <span className="w-3 shrink-0 select-none opacity-75">
            {line.type === 'add' ? '+' : line.type === 'remove' ? '−' : ' '}
          </span>
          <span className="min-w-0 flex-1">{line.text}</span>
        </div>
      ))}
    </div>
  )
}
