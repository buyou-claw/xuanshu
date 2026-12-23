import { useState } from 'react'
import { MessageSquareText, RefreshCw } from 'lucide-react'
import { usePrototype } from '../../store/prototype-store'
import { useRouter } from '../../router'
import { useToast } from '../ui/ToastProvider'
import { Badge, Banner, Button, ConfirmDialog, Drawer } from '../ui/primitives'

/**
 * SLOT(T11): 日课 / 晚省时间轴详情抽屉（含「补」徽章、投递记录与重新生成确认弹窗）。
 */
export function TouchDetailDrawer() {
  const { touchEntries, overlays, setOverlays, regenerateTouch, createSessionFromPrompt } = usePrototype()
  const { navigate } = useRouter()
  const { pushToast } = useToast()
  const [confirmRegen, setConfirmRegen] = useState(false)

  const entry = touchEntries.find((e) => e.id === overlays.touchDetailId) ?? null
  const close = () => setOverlays((prev) => ({ ...prev, touchDetailId: null }))

  return (
    <>
      <Drawer
        open={Boolean(entry)}
        onClose={close}
        title={entry?.title ?? '触达详情'}
        badge={
          entry && (
            <div className="flex items-center gap-1.5">
              <Badge tone={entry.kind === 'rikke' ? 'baseplate' : 'digao'}>
                {entry.kind === 'rikke' ? '早间日课' : '晚间晚省'}
              </Badge>
              {entry.isCatchup && <Badge tone="warning">补</Badge>}
            </div>
          )
        }
        subtitle={entry ? `${entry.date} ${entry.timeLabel} · ${entry.deliveryDetail}` : undefined}
        footer={
          entry && (
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirmRegen(true)}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新生成
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  const seed =
                    entry.kind === 'rikke'
                      ? `结合今天（${entry.date}）的日课「${entry.skeleton.liuri ?? ''}」，帮我理一下今天的推进顺序。`
                      : `根据晚省里的事实（${entry.skeleton.facts?.map((f) => `${f.label}${f.value}`).join('，') ?? ''}），我想复盘一下接下来该收束什么。`
                  createSessionFromPrompt(seed)
                  close()
                  navigate('/consult')
                }}
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                带着这些事实去问事
              </Button>
            </>
          )
        }
      >
        {entry && (
          <div className="space-y-5">
            {entry.kind === 'rikke' ? (
              <>
                <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-medium text-[var(--xs-text-secondary)]">确定性骨架（永远在场）</span>
                    <Badge tone="neutral">{entry.skeleton.lunar}</Badge>
                  </div>
                  <p className="text-[14px] leading-relaxed text-[var(--xs-text-primary)]">{entry.skeleton.liuri}</p>
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--xs-border)]">
                    <div>
                      <div className="text-[12px] font-medium text-[var(--xs-success-fg)] mb-1.5">宜</div>
                      <div className="flex flex-wrap gap-1.5">
                        {entry.skeleton.yi?.map((x) => <Badge key={x} tone="success">{x}</Badge>)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[12px] font-medium text-[var(--xs-danger-fg)] mb-1.5">忌</div>
                      <div className="flex flex-wrap gap-1.5">
                        {entry.skeleton.ji?.map((x) => <Badge key={x} tone="danger">{x}</Badge>)}
                      </div>
                    </div>
                  </div>
                </div>

                {entry.aiStatus === 'ok' && entry.aiNote ? (
                  <div className="rounded-[12px] border border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)]/50 p-4 space-y-1.5">
                    <div className="text-[12.5px] font-medium text-[var(--xs-brand)]">今天注意什么</div>
                    <p className="text-[13.5px] leading-relaxed text-[var(--xs-text-primary)]">{entry.aiNote}</p>
                  </div>
                ) : (
                  <Banner tone="warning" title="本次只保留确定性骨架">
                    {entry.aiFallbackReason || 'AI 提示段已关闭或暂时不可用，未假装生成建议。'}
                  </Banner>
                )}
              </>
            ) : (
              <>
                <Banner tone="readonly" title="晚省只摆事实，不替你下结论">
                  下面汇总当天真实发生过的问事、项目活动与谱变更，点底部按钮可带着这些事实开启问事。
                </Banner>
                <div className="grid grid-cols-1 gap-2.5">
                  {entry.skeleton.facts?.map((fact) => (
                    <div
                      key={fact.label}
                      className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-4 py-3 flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium text-[var(--xs-text-primary)]">{fact.label}</div>
                        {fact.hint && (
                          <div className="mt-0.5 text-[12px] text-[var(--xs-text-tertiary)] truncate">{fact.hint}</div>
                        )}
                      </div>
                      <div className="text-[16px] font-semibold tabular-nums text-[var(--xs-brand)] shrink-0">
                        {fact.value}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </Drawer>

      <ConfirmDialog
        open={confirmRegen}
        onClose={() => setConfirmRegen(false)}
        onConfirm={async () => {
          if (!entry) return
          try {
            await regenerateTouch(entry.id)
            pushToast({ tone: 'success', title: '已重新生成', description: entry.title })
          } catch (err) {
            pushToast({ tone: 'danger', title: '重新生成失败', description: err instanceof Error ? err.message : String(err) })
          }
        }}
        title="确认重新生成这条记录？"
        description="重新生成会用最新时间基准与当前档案内容覆盖本条记录的展示文本。"
        confirmLabel="重新生成"
      />
    </>
  )
}
