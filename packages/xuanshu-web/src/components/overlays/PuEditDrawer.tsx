import { useEffect, useState } from 'react'
import { Check, RefreshCw, Save, Trash2 } from 'lucide-react'
import { api } from '../../lib/api'
import { formatLocalTime } from '../../lib/format'
import { useAppStore } from '../../store/app-store'
import { useToast } from '../ui/ToastProvider'
import { DiffViewer } from '../ui/DiffViewer'
import { MarkdownView } from '../ui/MarkdownView'
import type { PuLevel } from '../../types/domain'
import { Badge, Button, ConfirmDialog, Drawer, Input, SegmentedTabs, Textarea } from '../ui/primitives'

/**
 * SLOT(T05): 谱侧滑编辑抽屉（含未保存离开拦截 + 重建汇总 diff 对比）。
 */
export function PuEditDrawer() {
  const { pus, savePu, deletePu, overlays, setOverlays, registerPuEditGuard } = useAppStore()
  const { pushToast } = useToast()

  const item = pus.find((p) => p.slug === overlays.puEditSlug) ?? null
  const [title, setTitle] = useState('')
  const [level, setLevel] = useState<PuLevel>('base')
  const [description, setDescription] = useState('')
  const [summary, setSummary] = useState('')
  const [body, setBody] = useState('')
  const [bodyTab, setBodyTab] = useState<'edit' | 'preview'>('edit')
  const [candidateSummary, setCandidateSummary] = useState<string | null>(null)
  const [currentSlug, setCurrentSlug] = useState<string | null>(null)
  const [rebuilding, setRebuilding] = useState(false)
  const [unsavedConfirmOpen, setUnsavedConfirmOpen] = useState(false)
  const [pendingAction, setPendingAction] = useState<(() => void) | null>(null)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  useEffect(() => {
    if (!item) {
      setCurrentSlug(null)
      return
    }
    if (currentSlug === item.slug) return
    setCurrentSlug(item.slug)
    setTitle(item.title)
    setLevel(item.level)
    setDescription(item.description)
    setSummary(item.summary)
    setBody(item.body)
    setBodyTab('edit')
    setCandidateSummary(null)
  }, [item, currentSlug])

  const dirty =
    Boolean(item) &&
    (title !== item!.title ||
      level !== item!.level ||
      description !== item!.description ||
      summary !== item!.summary ||
      body !== item!.body ||
      candidateSummary !== null)

  const closeDirectly = () => {
    setOverlays((prev) => ({ ...prev, puEditSlug: null }))
    setUnsavedConfirmOpen(false)
    setPendingAction(null)
  }

  const requestClose = () => {
    if (dirty) {
      setPendingAction(null)
      setUnsavedConfirmOpen(true)
    } else {
      closeDirectly()
    }
  }

  useEffect(() => {
    if (!item) {
      registerPuEditGuard(null)
      return
    }
    registerPuEditGuard((proceed) => {
      if (!dirty) return false
      setPendingAction(() => proceed)
      setUnsavedConfirmOpen(true)
      return true
    })
    return () => registerPuEditGuard(null)
  }, [dirty, item, registerPuEditGuard])

  const handleSave = async () => {
    if (!item) return
    try {
      await savePu({ ...item, title: title.trim() || item.title, level, description, summary, body })
      pushToast({ tone: 'success', title: `已保存「${title.trim() || item.title}」`, description: '已原子写入本地谱文件。' })
      closeDirectly()
    } catch (err) {
      pushToast({ tone: 'danger', title: '保存失败', description: err instanceof Error ? err.message : String(err) })
    }
  }

  return (
    <>
      <Drawer
        open={Boolean(item)}
        onClose={requestClose}
        widthClass="max-w-[600px]"
        title={item?.title ?? '编辑谱'}
        badge={
          <div className="flex items-center gap-1.5">
            <Badge tone={level === 'base' ? 'brand' : 'neutral'}>
              {level === 'base' ? '基础输入级' : '可选输入级'}
            </Badge>
            {dirty && <Badge tone="warning">未保存</Badge>}
          </div>
        }
        subtitle={item ? `最后更新：${formatLocalTime(item.updatedAt)} · 来源：${item.source}` : undefined}
        footer={
          item && (
            <>
              <Button variant="danger" size="sm" onClick={() => setDeleteConfirmOpen(true)}>
                <Trash2 className="h-3.5 w-3.5" />
                删除谱
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={requestClose}>
                  关闭
                </Button>
                <Button variant="primary" size="sm" onClick={handleSave} disabled={!dirty}>
                  <Save className="h-3.5 w-3.5" />
                  保存改动
                </Button>
              </div>
            </>
          )
        }
      >
        {item && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">谱名称</label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">级别</label>
                <select
                  value={level}
                  onChange={(e) => setLevel(e.target.value as PuLevel)}
                  className="h-9 w-full rounded-[10px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3 text-sm text-[var(--xs-text-primary)]"
                >
                  <option value="base">基础输入级（进底稿提炼源）</option>
                  <option value="optional">可选输入级（问事按需勾选）</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">简短描述</label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>

            <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--xs-text-secondary)]">汇总（AI 快速理解锚点）</span>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={rebuilding}
                  onClick={async () => {
                    setRebuilding(true)
                    try {
                      const res = await api.rebuildPuSummary({ summary, body })
                      setCandidateSummary(res.candidateSummary)
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '生成汇总失败', description: err instanceof Error ? err.message : String(err) })
                    } finally {
                      setRebuilding(false)
                    }
                  }}
                >
                  <RefreshCw className={`h-3 w-3 ${rebuilding ? 'animate-spin' : ''}`} />
                  {rebuilding ? '生成中…' : '重建汇总'}
                </Button>
              </div>
              <Textarea rows={2} value={summary} onChange={(e) => setSummary(e.target.value)} />

              {candidateSummary && (
                <div className="pt-2 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium text-[var(--xs-brand)]">候选汇总对比（采用后仍需点「保存改动」）</span>
                    <div className="flex items-center gap-1.5">
                      <Button variant="ghost" size="xs" onClick={() => setCandidateSummary(null)}>丢弃</Button>
                      <Button
                        variant="primary"
                        size="xs"
                        onClick={() => {
                          setSummary(candidateSummary)
                          setCandidateSummary(null)
                          pushToast({ tone: 'info', title: '已填入草稿', description: '请确认后点击底部「保存改动」写入。' })
                        }}
                      >
                        <Check className="h-3 w-3" />
                        采用到草稿
                      </Button>
                    </div>
                  </div>
                  <DiffViewer
                    lines={[
                      { type: 'remove', text: summary },
                      { type: 'add', text: candidateSummary },
                    ]}
                  />
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-medium text-[var(--xs-text-secondary)]">正文内容</span>
                <SegmentedTabs
                  items={[
                    { id: 'edit', label: '编辑' },
                    { id: 'preview', label: '排版预览' },
                  ]}
                  value={bodyTab}
                  onChange={setBodyTab}
                />
              </div>

              {bodyTab === 'edit' ? (
                <Textarea
                  rows={12}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  className="font-mono text-[13px] leading-relaxed"
                />
              ) : (
                <div className="min-h-[240px] rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-4">
                  <MarkdownView content={body} />
                </div>
              )}
            </div>
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={unsavedConfirmOpen}
        onClose={() => {
          setUnsavedConfirmOpen(false)
          setPendingAction(null)
        }}
        onConfirm={() => {
          const next = pendingAction
          setUnsavedConfirmOpen(false)
          setPendingAction(null)
          if (next) next()
          else closeDirectly()
        }}
        title="还有未保存的修改"
        description="现在关闭抽屉或切换谱会丢弃你刚才编辑但未保存的内容。确认要放弃改动并离开吗？"
        confirmLabel="放弃改动"
        cancelLabel="继续编辑"
        danger
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        onConfirm={async () => {
          if (!item) return
          try {
            await deletePu(item.slug)
            closeDirectly()
            pushToast({ tone: 'info', title: `已删除「${item.title}」` })
          } catch (err) {
            pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
          }
        }}
        title="确认删除这份谱？"
        description={
          <>
            删除「<strong>{item?.title}</strong>」后，后续底稿与问事将不再引用它。
          </>
        }
        confirmLabel="确认删除"
        danger
      />
    </>
  )
}
