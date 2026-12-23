import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from './primitives'

function splitFrontmatter(raw: string): { meta: Array<{ key: string; value: string }>; body: string } {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!match) return { meta: [], body: raw }
  const meta = match[1]
    .split(/\r?\n/)
    .map((line) => {
      const sep = line.indexOf(':')
      if (sep <= 0) return null
      return { key: line.slice(0, sep).trim(), value: line.slice(sep + 1).trim() }
    })
    .filter((entry): entry is { key: string; value: string } => Boolean(entry && entry.key))
  return { meta, body: match[2] }
}

export function MarkdownView({ content, className }: { content: string; className?: string }) {
  const { meta, body } = splitFrontmatter(content)
  return (
    <div className={cn('space-y-3', className)}>
      {meta.length > 0 && (
        <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-3.5 py-2.5 text-[12px] space-y-1">
          {meta.map((entry) => (
            <div key={entry.key} className="flex items-baseline gap-2">
              <span className="font-mono text-[var(--xs-text-tertiary)] shrink-0">{entry.key}:</span>
              <span className="text-[var(--xs-text-primary)]">{entry.value}</span>
            </div>
          ))}
        </div>
      )}
      <div className="xs-markdown">
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{body}</ReactMarkdown>
      </div>
    </div>
  )
}
