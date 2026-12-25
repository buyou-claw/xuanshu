import { useEffect, useRef, useState } from 'react'
import { Check, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { useAppStore } from '../../store/app-store'
import { useRouter } from '../../router'
import { useToast } from '../ui/ToastProvider'
import { DiffViewer } from '../ui/DiffViewer'
import type { DiffLine } from '../../types/domain'
import { Badge, Banner, Button, Modal } from '../ui/primitives'

/**
 * T10: 沉淀到谱确认弹窗（真实生成草稿 + 差异预览 + 人工确认后原子落盘）。
 */
export function SedimentModal() {
  const { pus, sessions, overlays, setOverlays, refreshAll } = useAppStore()
  const { navigate } = useRouter()
  const { pushToast } = useToast()
  const [targetSlug, setTargetSlug] = useState('')
  const [planning, setPlanning] = useState(false)
  const [committing, setCommitting] = useState(false)
  const planAbortRef = useRef<AbortController | null>(null)
  const [plan, setPlan] = useState<{
    draftId: string
    beforeChars: number
    afterChars: number
    addedSections: number
    replacedLines: number
    unchangedSections: number
    diffLines: DiffLine[]
  } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const sessionId = overlays.sedimentSessionId
  const sourceSession = sessions.find((s) => s.id === sessionId) ?? null
  const targetPu = pus.find((p) => p.slug === targetSlug) ?? pus[0]

  useEffect(() => {
    if (!sessionId) {
      planAbortRef.current?.abort()
      planAbortRef.current = null
      setPlanning(false)
      setPlan(null)
      setError(null)
      return
    }
    if (pus.length > 0 && (!targetSlug || !pus.some((p) => p.slug === targetSlug))) {
      setTargetSlug(pus[0].slug)
    }
  }, [sessionId, pus, targetSlug])

  const close = () => {
    planAbortRef.current?.abort()
    planAbortRef.current = null
    setPlanning(false)
    setPlan(null)
    setError(null)
    setOverlays((prev) => ({ ...prev, sedimentSessionId: null }))
  }

  const cancelPlanning = () => {
    planAbortRef.current?.abort()
    planAbortRef.current = null
    setPlanning(false)
    setError('已取消生成变更预览，未改动任何本地文件。')
  }

  const generateDraft = async () => {
    if (!sessionId || !targetPu) return
    planAbortRef.current?.abort()
    const ctrl = new AbortController()
    planAbortRef.current = ctrl
    setPlanning(true)
    setError(null)
    try {
      const res: any = await api.planSediment(sessionId, targetPu.slug, ctrl.signal)
      if (ctrl.signal.aborted) return
      setPlan(res)
    } catch (err) {
      if ((err as any)?.name === 'AbortError') return
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (planAbortRef.current === ctrl) {
        planAbortRef.current = null
        setPlanning(false)
      }
    }
  }

  return (
    <Modal
      open={Boolean(sessionId)}
      onClose={close}
      widthClass="max-w-[640px]"
      title="沉淀到谱（确认写入）"
      subtitle={
        sourceSession ? (
          <span className="block space-y-0.5">
            <span className="block break-words">来源问事：「{sourceSession.title}」</span>
            <span className="block">
              取消或关闭不会改动任何<span className="whitespace-nowrap">本地文件。</span>
            </span>
          </span>
        ) : (
          <span>
            点击「确认写入」后才会更新目标谱，取消或关闭不会改动<span className="whitespace-nowrap">本地文件。</span>
          </span>
        )
      }
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={planning ? cancelPlanning : close}>
            {planning ? '停止生成' : '取消，不写入'}
          </Button>
          {!plan ? (
            <Button
              variant="primary"
              size="sm"
              disabled={!targetPu || planning}
              onClick={generateDraft}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {planning ? '正在生成预览…' : '生成变更预览'}
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              disabled={committing}
              onClick={async () => {
                if (committing) return
                setCommitting(true)
                try {
                  await api.commitSediment(plan.draftId)
                  await refreshAll()
                  close()
                  pushToast({
                    tone: 'success',
                    title: `已沉淀至「${targetPu?.title ?? ''}」`,
                    description: `字数 ${plan.beforeChars} → ${plan.afterChars}`,
                    action: {
                      label: '去档案查看',
                      onClick: () => navigate('/archive/pu'),
                    },
                  })
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err))
                } finally {
                  setCommitting(false)
                }
              }}
            >
              <Check className="h-3.5 w-3.5" />
              {committing ? '正在写入…' : '确认写入目标谱'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="info" title="人工确认闸门">
          玄枢绝不会自动改写你的谱。先选择目标谱生成差异预览，核对无误后再确认写入。
        </Banner>

        {error && <Banner tone="danger" title="操作未完成">{error}</Banner>}

        {pus.length === 0 ? (
          <Banner tone="warning" title="还没有可写入的用户谱">
            请先前往「档案 → 谱」创建至少一份谱后再沉淀。
          </Banner>
        ) : (
          <div>
            <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">选择目标谱</label>
            <select
              value={targetPu?.slug ?? ''}
              onChange={(e) => {
                setTargetSlug(e.target.value)
                setPlan(null)
              }}
              className="h-9 w-full rounded-[10px] border border-[var(--xs-border-strong)] bg-[var(--xs-bg-surface)] px-3 text-sm text-[var(--xs-text-primary)] focus:border-[var(--xs-brand)]"
            >
              {pus.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.title}（{p.level === 'base' ? '基础输入级' : '可选输入级'}）
                </option>
              ))}
            </select>
          </div>
        )}

        {plan && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success"><Sparkles className="h-3 w-3" />新增 {plan.addedSections} 段</Badge>
              <Badge tone="warning">替换 {plan.replacedLines} 行</Badge>
              <Badge tone="neutral">未变 {plan.unchangedSections} 段</Badge>
              <Badge tone="brand">
                字数 {plan.beforeChars} → {plan.afterChars}（+{plan.afterChars - plan.beforeChars}）
              </Badge>
            </div>
            <DiffViewer lines={plan.diffLines} />
          </>
        )}
      </div>
    </Modal>
  )
}
