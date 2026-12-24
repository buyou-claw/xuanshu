import { useState } from 'react'
import { Lock, RefreshCw } from 'lucide-react'
import { Badge, Banner, Button, ConfirmDialog, Drawer } from '../ui/primitives'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'

/**
 * SLOT(T03): 命盘只读详情抽屉（唯一写操作为「重新录制出生信息」，须二次确认）。
 */
export function MingpanDrawer() {
  const { pushToast } = useToast()
  const {
    bazi,
    recastBazi,
    overlays,
    setOverlays,
  } = usePrototype()
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [recasting, setRecasting] = useState(false)

  const close = () => setOverlays((prev) => ({ ...prev, mingpanOpen: false }))

  return (
    <>
      <Drawer
        open={overlays.mingpanOpen}
        onClose={close}
        title="命盘详情"
        badge={<Badge tone="readonly"><Lock className="h-3 w-3" />只读 · 由出生信息与底座生成</Badge>}
        subtitle={`${bazi.city} · 真太阳时 ${bazi.trueSolarTime} · 更新于 ${bazi.updatedAt}`}
        footer={
          <>
            <span className="text-[12px] text-[var(--xs-text-tertiary)]">命盘不可手改，仅可重算或重录出生信息</span>
            <div className="flex items-center gap-2">
              {bazi.established && (
                <Button
                  variant={bazi.pillarsReady === false ? 'primary' : 'outline'}
                  size="sm"
                  disabled={recasting}
                  onClick={async () => {
                    setRecasting(true)
                    pushToast({ tone: 'info', title: '正在启动玄学底座并出盘…', description: '首次启动可能需要 10–30 秒。' })
                    try {
                      const res: any = await recastBazi()
                      pushToast({
                        tone: res?.horosaUsed ? 'success' : 'warning',
                        title: res?.horosaUsed ? '命盘已生成' : '仍未完成出盘',
                        description: res?.message || '已更新四柱与真太阳时。',
                      })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '出盘失败', description: err instanceof Error ? err.message : String(err) })
                    } finally {
                      setRecasting(false)
                    }
                  }}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${recasting ? 'animate-spin' : ''}`} />
                  {recasting ? '出盘中…' : bazi.pillarsReady === false ? '立即出盘' : '重新出盘'}
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)}>
                <RefreshCw className="h-3.5 w-3.5" />
                重新录制出生信息
              </Button>
            </div>
          </>
        }
      >
        <div className="space-y-5">
          {/* 四柱展示 */}
          <div className="grid grid-cols-4 gap-2.5">
            {bazi.pillars.map((pillar) => (
              <div
                key={pillar.label}
                className="rounded-[12px] border border-[var(--xs-baseplate-border)] bg-[var(--xs-baseplate-bg)]/55 p-3 text-center"
              >
                <div className="text-[11px] font-medium text-[var(--xs-text-tertiary)]">{pillar.label}</div>
                <div className="mt-1.5 font-serif-xs text-[26px] font-semibold leading-tight text-[var(--xs-text-primary)]">
                  <div>{pillar.stem}</div>
                  <div>{pillar.branch}</div>
                </div>
                <div className="mt-2 text-[11px] font-medium text-[var(--xs-baseplate-fg)]">{pillar.tenGod}</div>
                <div className="mt-1 text-[10.5px] text-[var(--xs-text-tertiary)]">{pillar.hiddenStems}</div>
                <div className="mt-0.5 text-[10.5px] text-[var(--xs-text-muted)]">{pillar.nayin}</div>
              </div>
            ))}
          </div>

          <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-readonly)] p-4 space-y-2.5 text-[13.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--xs-text-tertiary)]">日主与格局</span>
              <span className="font-medium text-[var(--xs-text-primary)]">
                {bazi.dayMaster} · {bazi.pattern}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--xs-text-tertiary)]">当前大运 / 流年</span>
              <span className="font-medium text-[var(--xs-text-primary)]">
                {bazi.currentDayun} · {bazi.currentLiunian}
              </span>
            </div>
            <p className="pt-2 border-t border-[var(--xs-border)] text-[13px] leading-relaxed text-[var(--xs-text-secondary)]">
              {bazi.dayMasterDesc}
            </p>
          </div>

          <Banner tone="readonly" title="双时口径说明">
            出生钟表时间 <strong>{bazi.birthDate} {bazi.birthTime}</strong>，按 {bazi.city} 经度 {bazi.longitude}° 与「{bazi.timeAlg}」折算，真太阳时为 <strong>{bazi.trueSolarTime || '待底座计算'}</strong>{bazi.trueSolarTime ? `（相差约 ${bazi.clockDeltaMinutes >= 0 ? `+${bazi.clockDeltaMinutes}` : bazi.clockDeltaMinutes} 分钟）` : ''}。系统时区：{bazi.timezone}{bazi.dstApplied ? '（已考虑夏令时）' : '（无夏令时）'}。
          </Banner>
        </div>
      </Drawer>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => {
          setOverlays((prev) => ({
            ...prev,
            mingpanOpen: false,
            baziWizardOpen: true,
            baziWizardPrefill: true,
          }))
        }}
        title="确认重新录制出生信息？"
        description={
          <>
            重录后会以当前值预填向导，确认出盘后将更新你的先天命盘与底座快照；旧盘面会被新盘面替换。
          </>
        }
        confirmLabel="继续重录"
      />
    </>
  )
}
