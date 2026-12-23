import { useState } from 'react'
import { Check, Mic, Paperclip, Sparkles } from 'lucide-react'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'
import type { PuLevel } from '../../types/prototype'
import { Badge, Banner, Button, Input, Modal, Textarea } from '../ui/primitives'

/**
 * SLOT(T05): AI 辅助创建新谱分步向导（文字/附件输入 → 结构化预览 → 人确认后落盘）。
 */
export function PuCreateWizardModal() {
  const { savePu, overlays, setOverlays } = usePrototype()
  const { pushToast } = useToast()

  const [step, setStep] = useState<1 | 2>(1)
  const [title, setTitle] = useState('')
  const [level, setLevel] = useState<PuLevel>('optional')
  const [rawInput, setRawInput] = useState('')

  const close = () => {
    setStep(1)
    setTitle('')
    setRawInput('')
    setOverlays((prev) => ({ ...prev, puCreateOpen: false }))
  }

  const previewTitle = title.trim() || '新建个人专题谱'
  const previewSummary = rawInput.trim()
    ? `提炼自你的素材：${rawInput.trim().slice(0, 56)}${rawInput.trim().length > 56 ? '…' : ''}`
    : '围绕该主题的关键偏好、约束与阶段观察。'
  const previewBody = `## 核心脉络\n\n${rawInput.trim() || '- 在此补充你长期稳定的偏好与事实依据。'}\n\n## 适用边界\n\n- 仅作为问事背景信息提供给 AI 参考，不含执行动作。`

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
              <Button variant="primary" size="sm" onClick={() => setStep(2)}>
                <Sparkles className="h-3.5 w-3.5" />
                生成结构化预览
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  const slug = `pu-${Date.now()}`
                  savePu({
                    slug,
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
                }}
              >
                <Check className="h-3.5 w-3.5" />
                确认创建并落盘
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => pushToast({ tone: 'info', title: '附件选择（原型占位）', description: 'T05 将支持导入本地文本与文档。' })}
            >
              <Paperclip className="h-3.5 w-3.5" />
              添加参考附件
            </Button>
            <Button variant="ghost" size="sm" disabled title="语音输入将在后续版本开放">
              <Mic className="h-3.5 w-3.5" />
              语音输入（后续预留）
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <Banner tone="info" title="以下为拟写入预览（尚未落盘）">
            确认无误后再点击「确认创建并落盘」。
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
