import { useMemo, useState } from 'react'
import {
  Copy,
  ExternalLink,
  FileText,
  FolderOpen,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import { formatLocalTime } from '../lib/format'
import { useAppStore } from '../store/app-store'
import { useToast } from '../components/ui/ToastProvider'
import { useTheme } from '../theme'
import { CangBarrierBanner } from '../components/vfx/StageDecor'
import {
  Badge,
  Banner,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  SegmentedTabs,
  cn,
} from '../components/ui/primitives'

/**
 * SLOT(T04): 藏库 —— 独立「仅本地指针 · 永不上 AI」视觉区隔；
 * 按条去重（多签不重复出卡）；严禁出现任何 AI 动作按钮。
 */
export function CangPage() {
  const { mode, cang, removeCang, setOverlays } = useAppStore()
  const { pushToast } = useToast()
  const { visualStyle } = useTheme()

  const ALL_TAG_KEY = '__xs_all_tags__'
  const [query, setQuery] = useState('')
  const [selectedTag, setSelectedTag] = useState<string>(ALL_TAG_KEY)
  const [statusFilter, setStatusFilter] = useState<'all' | 'valid' | 'invalid'>('all')
  const [removeTargetId, setRemoveTargetId] = useState<string | null>(null)

  const allTags = useMemo(() => {
    const set = new Set<string>()
    for (const item of cang) {
      for (const tag of item.tags) set.add(tag)
    }
    return [{ key: ALL_TAG_KEY, label: '全部' }, ...Array.from(set).map((t) => ({ key: `tag:${t}`, label: t }))]
  }, [cang])

  // 按条目 id 天然唯一去重：挂多个签也不会重复出现卡片
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const tagName = selectedTag === ALL_TAG_KEY ? null : selectedTag.slice(4)
    return cang.filter((item) => {
      if (tagName !== null && !item.tags.includes(tagName)) return false
      if (statusFilter === 'valid' && !item.valid) return false
      if (statusFilter === 'invalid' && item.valid) return false
      if (!q) return true
      return `${item.name} ${item.path} ${item.tags.join(' ')} ${item.note ?? ''}`.toLowerCase().includes(q)
    })
  }, [cang, query, selectedTag, statusFilter])

  const removeTarget = cang.find((c) => c.id === removeTargetId) ?? null

  return (
    <div className="flex-1 overflow-y-auto bg-[var(--xs-bg-inset)]/45">
      <div className="mx-auto max-w-[960px] px-6 py-8 lg:px-10 space-y-6">
        <header className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-serif-xs text-[28px] font-semibold leading-tight text-[var(--xs-text-primary)]">
                藏库
              </h1>
              <Badge tone="noai">
                <Lock className="h-3 w-3" />
                仅本地指针 · 永不上 AI
              </Badge>
            </div>
            <p className="mt-1 text-[13.5px] text-[var(--xs-text-secondary)]">
              只存放你自己的本地文件与文件夹跳转入口；需要进入对话的资料请放到「档案 → 谱」。
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            className="shrink-0"
            onClick={() => setOverlays((p) => ({ ...p, cangDrawerOpen: true, cangEditId: null }))}
          >
            <Plus className="h-4 w-4" />
            登记指针
          </Button>
        </header>

        {visualStyle === 'astral' ? (
          <CangBarrierBanner count={cang.length} />
        ) : (
          <Banner tone="noai" title="藏库永不进入 AI 上下文">
            这里只记录路径、签与跳转入口。玄枢不读取文件内容、不建立内容索引、也不向任何模型发送这里的数据。
          </Banner>
        )}

        {/* 工具条 */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[180px] max-w-[340px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--xs-text-muted)]" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索名称、签或本地路径…"
                className="pl-9"
              />
            </div>
            <SegmentedTabs<'all' | 'valid' | 'invalid'>
              value={statusFilter}
              onChange={setStatusFilter}
              items={[
                { id: 'all', label: '全部', count: cang.length },
                { id: 'valid', label: '有效', count: cang.filter((x) => x.valid).length },
                { id: 'invalid', label: '路径失效', count: cang.filter((x) => !x.valid).length },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {allTags.map((tag) => {
              const active = selectedTag === tag.key
              return (
                <button
                  key={tag.key}
                  type="button"
                  onClick={() => setSelectedTag(tag.key)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[12px] transition-colors cursor-pointer',
                    active
                      ? 'bg-[var(--xs-noai-fg)] text-[var(--xs-bg-surface)] border-transparent font-medium'
                      : 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-secondary)] border-[var(--xs-noai-border)] hover:border-[var(--xs-text-tertiary)]',
                  )}
                >
                  {tag.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* 卡片列表（每条只渲染一次） */}
        {mode === 'empty' || filtered.length === 0 ? (
          <EmptyState
            icon={<Lock className="h-5 w-5" />}
            title="当前筛选下没有藏库指针"
            description="你可以点击右上角「登记指针」，通过「选择文件…」或「选择文件夹…」登记本地入口。"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => setOverlays((p) => ({ ...p, cangDrawerOpen: true, cangEditId: null }))}
              >
                登记第一条指针
              </Button>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {filtered.map((item) => (
              <Card
                key={item.id}
                className={cn(
                  'p-4 flex flex-col justify-between gap-3 border-[var(--xs-noai-border)] bg-[var(--xs-bg-surface)]',
                  !item.valid && 'opacity-85 border-dashed',
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--xs-noai-border)] bg-[var(--xs-noai-bg)] text-[var(--xs-noai-fg)]">
                        {item.kind === 'file' ? <FileText className="h-4 w-4" /> : <FolderOpen className="h-4 w-4" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[14.5px] font-semibold leading-snug text-[var(--xs-text-primary)] line-clamp-2 break-words" title={item.name}>
                          {item.name}
                        </h3>
                        <div className="mt-0.5 font-mono text-[11.5px] text-[var(--xs-text-tertiary)] break-words [overflow-wrap:anywhere] line-clamp-2" title={item.path}>
                          {item.path}
                        </div>
                      </div>
                    </div>
                    <Badge tone={item.valid ? 'success' : 'danger'} className="shrink-0">
                      {item.valid ? '有效' : '失效'}
                    </Badge>
                  </div>

                  {!item.valid && (item as any).reason && (
                    <p className="text-[12px] text-[var(--xs-danger-fg)]">{(item as any).reason}</p>
                  )}

                  {item.note && (
                    <p className="text-[12.5px] text-[var(--xs-text-secondary)] [text-wrap:pretty]">{item.note}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {item.tags.map((tag) => (
                      <Badge key={tag} tone="noai">{tag}</Badge>
                    ))}
                  </div>
                </div>

                <div className="pt-2.5 border-t border-[var(--xs-border)] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[var(--xs-text-tertiary)] tabular-nums">
                    校验于 {formatLocalTime(item.verifiedAt)}
                  </span>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!item.valid}
                      onClick={() => {
                        api.openCang(item.id, false)
                          .then(() => pushToast({ tone: 'success', title: '已调用系统打开', description: item.name }))
                          .catch((err) => pushToast({ tone: 'danger', title: '打开失败', description: err instanceof Error ? err.message : String(err) }))
                      }}
                    >
                      <ExternalLink className="h-3 w-3" />
                      打开
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={!item.valid}
                      onClick={() => {
                        api.openCang(item.id, true)
                          .then(() => pushToast({ tone: 'success', title: '已在文件管理器定位', description: item.name }))
                          .catch((err) => pushToast({ tone: 'danger', title: '定位失败', description: err instanceof Error ? err.message : String(err) }))
                      }}
                    >
                      定位
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`复制 ${item.name} 路径`}
                      onClick={() => {
                        navigator.clipboard?.writeText(item.path).catch(() => {})
                        pushToast({ tone: 'success', title: '已复制路径' })
                      }}
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`编辑 ${item.name}`}
                      onClick={() => setOverlays((p) => ({ ...p, cangDrawerOpen: true, cangEditId: item.id }))}
                    >
                      <Pencil className="h-3 w-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`移除 ${item.name}`}
                      onClick={() => setRemoveTargetId(item.id)}
                    >
                      <Trash2 className="h-3 w-3 text-[var(--xs-danger-fg)]" />
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTargetId(null)}
        onConfirm={async () => {
          if (!removeTarget) return
          try {
            await removeCang(removeTarget.id)
            pushToast({ tone: 'info', title: '已移除登记', description: '原文件未被删除，仍在磁盘原位。' })
          } catch (err) {
            pushToast({ tone: 'danger', title: '移除失败', description: err instanceof Error ? err.message : String(err) })
          }
        }}
        title="确认移除这条藏库登记？"
        description={
          <>
            仅从玄枢藏库中移除「<strong>{removeTarget?.name}</strong>」的指针记录，<strong>不会删除你的原文件或文件夹</strong>。
          </>
        }
        confirmLabel="仅移除登记"
        danger
      />
    </div>
  )
}
