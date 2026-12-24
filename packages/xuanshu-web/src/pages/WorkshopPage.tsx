import { useState } from 'react'
import { Check, FlaskConical, Plus, Send } from 'lucide-react'
import { usePrototype } from '../store/prototype-store'
import { formatLocalTime } from '../lib/format'
import { useRouter } from '../router'
import { useToast } from '../components/ui/ToastProvider'
import { MarkdownView } from '../components/ui/MarkdownView'
import { Badge, Banner, Button, Input, Textarea, cn } from '../components/ui/primitives'

/**
 * SLOT(T13): 工坊 · 配方（次级折叠入口）—— 统一对话创建试跑布局 + 右侧 SKILL.md 实时预览
 * + 显式人工判定「我认为跑通了 → 导出配方」。
 */
export function WorkshopPage() {
  const { recipes, activeRecipeId, setActiveRecipeId, exportRecipe, addRecipeMessage, createDraftRecipe } =
    usePrototype()
  const { navigate } = useRouter()
  const { pushToast } = useToast()

  const [chatInput, setChatInput] = useState('')
  const [newName, setNewName] = useState('')
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState(false)
  const [exporting, setExporting] = useState(false)

  const active = recipes.find((r) => r.id === activeRecipeId) ?? recipes[0]

  const sendRecipePrompt = async () => {
    const clean = chatInput.trim()
    if (!active || !clean || sending) return
    setSending(true)
    try {
      await addRecipeMessage(active.id, clean)
      setChatInput('')
    } catch (err) {
      pushToast({ tone: 'danger', title: '配方对话失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* 左侧配方列表 */}
      <aside className="flex w-[228px] lg:w-[252px] shrink-0 flex-col border-r border-[var(--xs-border)] bg-[var(--xs-bg-sidebar)]/55">
        <div className="p-3 border-b border-[var(--xs-border)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-[15px] font-semibold flex items-center gap-1.5">
              <FlaskConical className="h-4 w-4 text-[var(--xs-brand)]" />
              配方列表
            </h1>
            <Button variant="primary" size="xs" onClick={() => setAdding((p) => !p)}>
              <Plus className="h-3.5 w-3.5" />
              新建
            </Button>
          </div>
          {adding && (
            <div className="flex gap-1.5 pt-1">
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="配方名称…"
                className="h-8 text-[12.5px]"
              />
              <Button
                variant="secondary"
                size="xs"
                onClick={async () => {
                  const clean = newName.trim() || '新工作流配方'
                  try {
                    await createDraftRecipe(clean)
                    setNewName('')
                    setAdding(false)
                  } catch (err) {
                    pushToast({ tone: 'danger', title: '创建配方失败', description: err instanceof Error ? err.message : String(err) })
                  }
                }}
              >
                建
              </Button>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {recipes.map((recipe) => {
            const isActive = recipe.id === active?.id
            return (
              <button
                key={recipe.id}
                type="button"
                onClick={() => setActiveRecipeId(recipe.id)}
                className={cn(
                  'w-full text-left rounded-[10px] border p-3 transition-all cursor-pointer space-y-1.5',
                  isActive
                    ? 'bg-[var(--xs-bg-surface)] border-[var(--xs-border-strong)] shadow-[var(--xs-shadow-xs)]'
                    : 'bg-transparent border-transparent hover:bg-[var(--xs-bg-hover)]',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-medium text-[var(--xs-text-primary)] truncate">
                    {recipe.name}
                  </span>
                  <Badge tone={recipe.status === 'exported' ? 'success' : 'neutral'}>
                    {recipe.status === 'exported' ? '已导出' : '草稿'}
                  </Badge>
                </div>
                <p className="text-[12px] text-[var(--xs-text-tertiary)] line-clamp-2">{recipe.summary}</p>
                <div className="flex items-center gap-2 text-[11px] text-[var(--xs-text-muted)]">
                  <span>{recipe.stepCount} 步</span>
                  {recipe.usesMcp && <span>· 调用玄学底座</span>}
                </div>
              </button>
            )
          })}
        </div>
      </aside>

      {/* 右侧：对话创建试跑 + SKILL.md 预览 + 人工判定栏 */}
      {active ? (
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-5 py-3 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[15.5px] font-semibold truncate">{active.name}</h2>
                <Badge tone={active.status === 'exported' ? (active.exportedDirty ? 'warning' : 'success') : 'warning'}>
                  {active.status === 'exported'
                    ? (active.exportedDirty ? '已导出 · 草稿有未导出改动' : '已导出 · 可在问事挂载')
                    : '草稿 · 待你判定'}
                </Badge>
              </div>
              <p className="text-[12px] text-[var(--xs-text-tertiary)]">
                工坊配方与「谱」并列独立，导出后即可在问事的「临时挂载」里调用。
              </p>
            </div>
            <Button
              variant={active.status === 'exported' ? 'outline' : 'primary'}
              size="sm"
              disabled={exporting}
              onClick={async () => {
                setExporting(true)
                try {
                  await exportRecipe(active.id)
                  pushToast({
                    tone: 'success',
                    title: `已导出配方「${active.name}」`,
                    description: '现在可以在「问事 → 临时挂载」中选择它了。',
                    action: { label: '去问事挂载', onClick: () => navigate('/consult') },
                  })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '导出失败', description: err instanceof Error ? err.message : String(err) })
                } finally {
                  setExporting(false)
                }
              }}
            >
              <Check className="h-4 w-4" />
              {exporting ? '正在导出…' : '我认为跑通了 → 导出配方'}
            </Button>
          </header>

          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--xs-border)]">
            {/* 对话创建与试跑 */}
            <div className="flex flex-col min-h-0">
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                <Banner tone="readonly">
                  是否跑通永远由你判定，系统不设自动通过或打分。
                </Banner>
                {active.messages.map((m) => (
                  <div
                    key={m.id}
                    className={cn(
                      'rounded-[12px] px-3.5 py-2.5 text-[13.5px] leading-relaxed',
                      m.role === 'user'
                        ? 'ml-auto max-w-[85%] bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)]'
                        : 'mr-auto max-w-[92%] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)]',
                    )}
                  >
                    {m.text}
                  </div>
                ))}
              </div>
              <div className="border-t border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-3 flex gap-2 items-end">
                <Textarea
                  rows={2}
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      sendRecipePrompt()
                    }
                  }}
                  placeholder="继续调整步骤、约束或试跑样例…"
                  className="flex-1"
                />
                <Button variant="primary" size="md" aria-label="发送配方指令" disabled={!chatInput.trim() || sending} onClick={sendRecipePrompt}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {/* 实时 SKILL.md 预览 */}
            <div className="flex flex-col min-h-0 bg-[var(--xs-bg-inset)]/50">
              <div className="px-4 py-2.5 border-b border-[var(--xs-border)] flex items-center justify-between text-[12px] text-[var(--xs-text-tertiary)]">
                <span className="font-mono">SKILL.md 实时预览</span>
                <span>更新于 {formatLocalTime(active.updatedAt)}</span>
              </div>
              <div className="flex-1 overflow-y-auto p-5">
                <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-5">
                  <MarkdownView content={active.skillMarkdown} />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="max-w-[360px] space-y-2">
            <FlaskConical className="mx-auto h-7 w-7 text-[var(--xs-text-muted)]" />
            <div className="text-[15px] font-medium text-[var(--xs-text-primary)]">还没有工作流配方</div>
            <p className="text-[13px] text-[var(--xs-text-tertiary)]">点左上角「新建」创建配方草稿，试跑确认后导出即可在问事挂载复用。</p>
          </div>
        </div>
      )}
    </div>
  )
}
