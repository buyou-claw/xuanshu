import { useEffect, useState } from 'react'
import { Check, Sparkles } from 'lucide-react'
import { usePrototype } from '../../store/prototype-store'
import { useRouter } from '../../router'
import { useToast } from '../ui/ToastProvider'
import { DiffViewer } from '../ui/DiffViewer'
import type { DiffLine } from '../../types/prototype'
import { Badge, Banner, Button, Modal } from '../ui/primitives'

const ADDITION_TEXT = `## 2027 节奏锚点（来自问事沉淀）

- 承接重项目前先书面明确范围与每周至少两天的深度留白。
- 明年 6 月以「是否跑通首个付费样板」作为是否转向半自由顾问的复盘节点。`

/**
 * SLOT(T10): 沉淀到谱确认弹窗（人工确认硬门：目标谱选择 + 段落统计 + 字数变化 + diff 预览）。
 */
export function SedimentModal() {
  const { pus, sessions, appendSedimentToPu, overlays, setOverlays } = usePrototype()
  const { navigate } = useRouter()
  const { pushToast } = useToast()
  const [targetSlug, setTargetSlug] = useState(pus[0]?.slug ?? 'principles')

  const sourceSession = sessions.find((s) => s.id === overlays.sedimentSessionId) ?? null
  useEffect(() => {
    if (overlays.sedimentSessionId && pus.length > 0 && !pus.some((p) => p.slug === targetSlug)) {
      setTargetSlug(pus[0].slug)
    }
  }, [overlays.sedimentSessionId, pus, targetSlug])

  const targetPu = pus.find((p) => p.slug === targetSlug) ?? pus[0]
  const beforeLen = targetPu?.charCount ?? 0
  const afterLen = beforeLen + ADDITION_TEXT.length

  const diffLines: DiffLine[] = [
    { type: 'context', text: `目标谱：${targetPu?.title ?? '—'}` },
    { type: 'context', text: '## 当前关注' },
    { type: 'remove', text: '- 未来两年优先积累可携带的独立作品与现金流缓冲，不盲目换赛道。' },
    { type: 'add', text: '- 未来两年优先积累可携带的独立作品与现金流缓冲，先借位收口再半步试水。' },
    { type: 'add', text: '' },
    { type: 'add', text: '## 2027 节奏锚点（来自问事沉淀）' },
    { type: 'add', text: '- 承接重项目前先书面明确范围与每周至少两天的深度留白。' },
    { type: 'add', text: '- 明年 6 月以「是否跑通首个付费样板」作为是否转向半自由顾问的复盘节点。' },
  ]

  const close = () => setOverlays((prev) => ({ ...prev, sedimentSessionId: null }))

  return (
    <Modal
      open={Boolean(overlays.sedimentSessionId)}
      onClose={close}
      widthClass="max-w-[620px]"
      title="沉淀到谱（确认写入）"
      subtitle={
        sourceSession
          ? `来源问事：「${sourceSession.title}」 · 取消或关闭不会改动任何本地文件。`
          : '只有点击「确认写入」后才会更新目标谱，取消或关闭不会改动任何本地文件。'
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>
            取消，不写入
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              if (!targetPu) return
              appendSedimentToPu(targetPu.slug, ADDITION_TEXT)
              close()
              pushToast({
                tone: 'success',
                title: `已沉淀至「${targetPu.title}」`,
                description: `本次新增 ${ADDITION_TEXT.length} 字（原型内存中已即时更新）。`,
                action: {
                  label: '去档案查看',
                  onClick: () => navigate('/archive/pu'),
                },
              })
            }}
          >
            <Check className="h-3.5 w-3.5" />
            确认写入目标谱
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="info" title="人工确认闸门">
          玄枢绝不会自动改写你的谱。请先核对目标谱与下方差异内容。
        </Banner>

        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">选择目标谱</label>
          <select
            value={targetSlug}
            onChange={(e) => setTargetSlug(e.target.value)}
            className="h-9 w-full rounded-[10px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3 text-sm text-[var(--xs-text-primary)] focus:border-[var(--xs-brand)] focus:outline-none"
          >
            {pus.map((p) => (
              <option key={p.slug} value={p.slug}>
                {p.title}（{p.level === 'base' ? '基础输入级' : '可选输入级'}）
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success"><Sparkles className="h-3 w-3" />新增 2 段</Badge>
          <Badge tone="warning">替换 1 行</Badge>
          <Badge tone="neutral">未变 3 段</Badge>
          <Badge tone="brand">
            字数 {beforeLen} → {afterLen}（+{afterLen - beforeLen}）
          </Badge>
        </div>

        <DiffViewer lines={diffLines} />
      </div>
    </Modal>
  )
}
