import { useRef, useState } from 'react'
import { Check, Mic, Paperclip, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'
import type { PuLevel } from '../../types/prototype'
import { Badge, Banner, Button, Input, Modal, Textarea } from '../ui/primitives'

/**
 * T05: AI 辅助创建新谱分步向导（文字/文本附件输入 → AI 结构化预览 → 人确认后落盘）。
 */
export function PuCreateWizardModal() {
  const { savePu, overlays, setOverlays } = usePrototype()
  const { pushToast } = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const previewAbortRef = useRef<AbortController | null>(null)

  const [step, setStep] = useState<1 | 2>(1)
  const [title, setTitle] = useState('')
  const [level, setLevel] = useState<PuLevel>('optional')
  const [rawInput, setRawInput] = useState('')
  const [generating, setGenerating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewSummary, setPreviewSummary] = useState('')
  const [previewBody, setPreviewBody] = useState('')
  const [aiUsed, setAiUsed] = useState(false)

  const close = () => {
    previewAbortRef.current?.abort()
    previewAbortRef.current = null
    setGenerating(false)
    setStep(1)
    setTitle('')
    setLevel('optional')
    setRawInput('')
    setPreviewSummary('')
    setPreviewBody('')
    setAiUsed(false)
    setOverlays((prev) => ({ ...prev, puCreateOpen: false }))
  }

  const previewTitle = title.trim() || '新建个人专题谱'

  const handleGeneratePreview = async () => {
    previewAbortRef.current?.abort()
    const ctrl = new AbortController()
    previewAbortRef.current = ctrl
    setGenerating(true)
    try {
      const res = await api.generatePuPreview({ title: previewTitle, rawInput: rawInput.trim() }, ctrl.signal)
      if (ctrl.signal.aborted) return
      setPreviewSummary(res.summary)
      setPreviewBody(res.body)
      setAiUsed(res.aiUsed)
      setStep(2)
    } catch (err) {
      if ((err as any)?.name === 'AbortError') return
      pushToast({ tone: 'danger', title: '生成预览失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      if (previewAbortRef.current === ctrl) {
        previewAbortRef.current = null
        setGenerating(false)
      }
    }
  }

  const handleConfirm = async () => {
    setSaving(true)
    try {
      await savePu({
        slug: '',
        title: previewTitle,
        level,
        source: '用户维护',
        description: previewSummary,
        summary: previewSummary,
        body: previewBody,
        updatedAt: '刚刚',
        charCount: previewBody.length + previewSummary.length,
      })
      pushToast({ tone: 'success', title: `已创建谱「${previewTitle}」` })
      close()
    } catch (err) {
      pushToast({ tone: 'danger', title: '创建失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={overlays.puCreateOpen}
      onClose={close}
      widthClass="max-w-[580px]"
      title="创建新谱"
      subtitle="谱是关于「你是什么」的信息型资料；由 AI 辅助整理，经你确认后才写入。"
      footer={
        <div className="flex w-full items-center justify-between">
          <span className="text-[12px] text-[var(--xs-text-tertiary)]">
            第 {step} / 2 步
          </span>
          <div className="flex items-center gap-2">
            {step === 2 && (
              <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                返回修改素材
              </Button>
            )}
            {step === 1 ? (
              <Button variant="primary" size="sm" disabled={generating} onClick={handleGeneratePreview}>
                <Sparkles className="h-3.5 w-3.5" />
                {generating ? '正在整理预览…' : '生成结构化预览'}
              </Button>
            ) : (
              <Button variant="primary" size="sm" disabled={saving} onClick={handleConfirm}>
                <Check className="h-3.5 w-3.5" />
                {saving ? '写入中…' : '确认创建并落盘'}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {step === 1 ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">谱名称</label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：家庭协作边界"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">谱级别</label>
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
            <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">粘贴原始笔记或自述</label>
            <Textarea
              rows={6}
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              placeholder="把你的想法、既往观察、原则红线随意贴进来，下一步会整理为结构化预览…"
            />
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".md,.txt,.json,.csv"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0]
                if (!file) return
                try {
                  const text = await file.text()
                  setRawInput((prev) => (prev ? `${prev}\n\n${text.slice(0, 4000)}` : text.slice(0, 4000)))
                  if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ''))
                  pushToast({ tone: 'success', title: `已读入附件「${file.name}」` })
                } catch {
                  pushToast({ tone: 'danger', title: '读取附件失败' })
                } finally {
                  e.target.value = ''
                }
              }}
            />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <Paperclip className="h-3.5 w-3.5" />
              导入文本附件
            </Button>
            <Button variant="ghost" size="sm" disabled title="语音输入将在后续版本开放">
              <Mic className="h-3.5 w-3.5" />
              语音输入（后续预留）
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Banner tone="info" title={`以下为拟写入预览（尚未落盘${aiUsed ? ' · 已由 AI 整理' : ' · 规则整理'}）`}>
            确认无误后再点击「确认创建并落盘」，取消或关闭不会创建任何文件。
          </Banner>
          <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-[16px] font-semibold">{previewTitle}</span>
              <Badge tone={level === 'base' ? 'brand' : 'neutral'}>
                {level === 'base' ? '基础输入级' : '可选输入级'}
              </Badge>
            </div>
            <div>
              <div className="text-[11.5px] font-medium text-[var(--xs-text-tertiary)]">汇总</div>
              <p className="mt-0.5 text-[13.5px] text-[var(--xs-text-secondary)]">{previewSummary}</p>
            </div>
            <div>
              <div className="text-[11.5px] font-medium text-[var(--xs-text-tertiary)]">分节正文</div>
              <pre className="mt-1 whitespace-pre-wrap rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-3 font-mono text-[12.5px] leading-relaxed text-[var(--xs-text-primary)]">
                {previewBody}
              </pre>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}
