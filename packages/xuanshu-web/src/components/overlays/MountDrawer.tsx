import { FolderGit2, FlaskConical } from 'lucide-react'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'
import { Badge, Banner, Button, Drawer, cn } from '../ui/primitives'

export function MountDrawer() {
  const { mounts, mountBudget, activeSessionId, getDraft, updateDraft, overlays, setOverlays } = usePrototype()
  const { pushToast } = useToast()

  const budgetLimit = mountBudget > 0 ? mountBudget : 8000
  const draft = getDraft(activeSessionId)
  const close = () => setOverlays((prev) => ({ ...prev, mountDrawerOpen: false }))

  const selectedMounts = mounts.filter((m) => draft.mountedIds.includes(m.id))
  const totalOriginal = selectedMounts.reduce((sum, m) => sum + m.totalChars, 0)
  const rawKeptSum = selectedMounts.reduce((sum, m) => sum + m.keptChars, 0)
  const totalKept = Math.min(budgetLimit, rawKeptSum)
  const ratio = Math.min(100, Math.round((totalKept / budgetLimit) * 100))
  const overCombinedCap = rawKeptSum > budgetLimit

  const toggleMount = (id: string) => {
    const exists = draft.mountedIds.includes(id)
    const next = exists ? draft.mountedIds.filter((x) => x !== id) : [...draft.mountedIds, id]
    updateDraft(activeSessionId, { mountedIds: next })
  }

  return (
    <Drawer
      open={overlays.mountDrawerOpen}
      onClose={close}
      widthClass="max-w-[560px]"
      title="临时挂载"
      badge={<Badge tone="nonpu">工作区 / 配方</Badge>}
      subtitle="只在当前问事会话里临时引入外部上下文，与「勾选谱」彼此独立。"
      footer={
        <>
          <div className="text-[12.5px] tabular-nums text-[var(--xs-text-secondary)]">
            挂载 <strong>{totalKept}</strong> 字 / 预算 {budgetLimit} 字
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              pushToast({
                tone: 'success',
                title: '已更新本轮挂载',
                description: selectedMounts.length ? `下一轮将带入 ${selectedMounts.length} 项（保留 ${totalKept} 字）` : '本轮不携带外部挂载',
              })
              close()
            }}
          >
            确认挂载并应用
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="info" title="这里只做「挂载」，不混入谱与藏库">
          想常驻个人资料请去「勾选谱」；藏库文件永远不出现在这里，也不进入 AI。
        </Banner>

        {/* 预算占用条 */}
        <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[12.5px]">
            <span className="font-medium text-[var(--xs-text-primary)]">本轮挂载预算占用</span>
            <span className="tabular-nums text-[var(--xs-text-secondary)]">
              预计保留 {totalKept} 字（原始 {totalOriginal} 字） / 上限 {budgetLimit} 字{overCombinedCap ? ' · 多项合并时将按顺序继续裁剪' : ''}
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--xs-bg-inset)]">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${ratio}%`,
                backgroundColor: ratio > 90 ? 'var(--xs-warning-fg)' : 'var(--xs-digao-fg)',
              }}
            />
          </div>
        </div>

        {/* 挂载条目列表 + 分层裁剪预览 */}
        <div className="space-y-3">
          {mounts.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-[var(--xs-border-strong)] bg-[var(--xs-bg-subtle)] p-6 text-center text-[13px] text-[var(--xs-text-secondary)]">
              暂无可挂载的外部工作区或已导出配方。先在「设置 → 扫描目录」添加项目目录，或在「工坊 · 配方」导出一条配方即可在此挂载。
            </div>
          ) : mounts.map((item) => {
            const active = draft.mountedIds.includes(item.id)
            return (
              <div
                key={item.id}
                className={cn(
                  'rounded-[14px] border p-4 transition-all',
                  active
                    ? 'border-[var(--xs-nonpu-border)] bg-[var(--xs-nonpu-bg)]/35'
                    : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)]',
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-nonpu-fg)]">
                      {item.kind === '工作区' ? <FolderGit2 className="h-4 w-4" /> : <FlaskConical className="h-4 w-4" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-medium text-[var(--xs-text-primary)]">{item.name}</span>
                        <Badge tone="nonpu">{item.kind}</Badge>
                      </div>
                      <div className="mt-0.5 font-mono text-[11.5px] text-[var(--xs-text-tertiary)] truncate">
                        {item.path}
                      </div>
                      <div className="mt-1 text-[12.5px] text-[var(--xs-text-secondary)]">{item.summary}</div>
                    </div>
                  </div>
                  <Button
                    variant={active ? 'primary' : 'outline'}
                    size="xs"
                    onClick={() => toggleMount(item.id)}
                  >
                    {active ? '已挂载' : '挂载'}
                  </Button>
                </div>

                {/* 分层裁剪明细 */}
                <div className="mt-3 pt-3 border-t border-[var(--xs-border)] space-y-1.5">
                  {item.layers.map((layer) => (
                    <div key={layer.name} className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="min-w-0 truncate text-[var(--xs-text-secondary)]">
                        {layer.name}
                        {layer.reason && (
                          <span className="ml-1.5 text-[var(--xs-text-muted)]">· {layer.reason}</span>
                        )}
                      </div>
                      <div className="shrink-0">
                        {layer.status === 'kept' && (
                          <Badge tone="success">保留 · {layer.keptChars} 字</Badge>
                        )}
                        {layer.status === 'trimmed' && (
                          <Badge tone="warning">
                            已裁剪 {layer.originalChars}→{layer.keptChars} 字
                          </Badge>
                        )}
                        {layer.status === 'dropped' && (
                          <Badge tone="danger">超预算未纳入</Badge>
                        )}
                        {layer.status === 'empty' && (
                          <Badge tone="neutral">空层</Badge>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </Drawer>
  )
}
