import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from './primitives'

export function MarkdownView({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn('xs-markdown', className)}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  )
}
