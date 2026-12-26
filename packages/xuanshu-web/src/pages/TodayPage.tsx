import {
  ArrowRight,
  ChevronRight,
  Compass,
  MoonStar,
  Send,
  Sparkles,
  SunMedium,
} from 'lucide-react'
import { api } from '../lib/api'
import { useAppStore } from '../store/app-store'
import { useRouter } from '../router'
import { useToast } from '../components/ui/ToastProvider'
import { BaziProfileBar, MingpanBoard } from '../components/MingpanBoard'
import { TodaySkyStage } from '../components/vfx/StageDecor'
import { Badge, Banner, Button, Card, EmptyState, Skeleton, Textarea, cn } from '../components/ui/primitives'

/**
 * T03/T06/T11: 今日首页 —— 精炼命盘条 / 冷启动柔和引导 / 一句开问 / 合并早晚时间轴。
 */
export function TodayPage() {
  const {
    mode,
    setMode,
    bazi,
    baziProfiles,
    recastBazi,
    switchBaziProfile,
    deleteBaziProfile,
    coldStartSkipped,
    skipColdStart,
    touchEntries,
    markTouchRead,
    todayDraft,
    setTodayDraft,
    createSessionFromPrompt,
    setOverlays,
    refreshAll,
  } = useAppStore()
  const { navigate } = useRouter()
  const { pushToast } = useToast()

  const showColdStartCard = (mode === 'coldStart' || !bazi.established) && !coldStartSkipped

  const now = new Date()
  const weekdayLabel = `星期${'日一二三四五六'[now.getDay()]}`
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const todayRikke = touchEntries.find((e) => e.kind === 'rikke' && e.date === todayIso)
  const liuriRaw = todayRikke?.skeleton?.liuri?.split(' · ')[0]?.split(/[：:]/)[0]?.replace(/流日$/, '').trim()
  const ganzhiLabel = liuriRaw && !/^\d{4}-\d{2}-\d{2}$/.test(liuriRaw) && liuriRaw.length <= 20 ? ` · ${liuriRaw}` : ''
  const todayDateHeader = `${now.getFullYear()} 年 ${now.getMonth() + 1} 月 ${now.getDate()} 日 · ${weekdayLabel}${ganzhiLabel}`

  const openEditBirthWizard = () =>
    setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: true, baziWizardIsNew: false }))

  const openCreateBirthWizard = () =>
    setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false, baziWizardIsNew: false }))

  const openAddBirthWizard = () =>
    setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false, baziWizardIsNew: true }))

  const submitQuickAsk = () => {
    const clean = todayDraft.trim()
    if (!clean) return
    createSessionFromPrompt(clean)
    setTodayDraft('')
    navigate('/consult')
  }

  const dayPillarObj = bazi.pillars.find((p) => p.label === '日柱')
  const dayMasterRingText = dayPillarObj ? `${dayPillarObj.stem}${dayPillarObj.branch}` : (bazi.dayMaster || '').slice(0, 2)

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[920px] px-6 py-6 lg:px-10 space-y-5">
        {/* 页头：星穹五行显示昼夜天空舞台与强化粒子，素雅笺纸保持纯文本页头 */}
        <TodaySkyStage
          dateHeader={todayDateHeader}
          ganzhiBadge={liuriRaw && !/^\d{4}-\d{2}-\d{2}$/.test(liuriRaw) && liuriRaw.length <= 20 ? liuriRaw : undefined}
          dayMasterText={bazi.established && bazi.pillarsReady !== false ? (dayMasterRingText || undefined) : undefined}
        >
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-[12.5px] font-medium tracking-wide text-[var(--xs-text-tertiary)]">
                {todayDateHeader}
              </div>
              <h1 className="mt-1.5 font-serif-xs text-[30px] font-semibold leading-tight tracking-tight text-[var(--xs-text-primary)]">
                今日
              </h1>
            </div>
            <div className="flex items-center gap-2 text-[12.5px] text-[var(--xs-text-tertiary)]">
              <Compass className="h-4 w-4 text-[var(--xs-brand)]" />
              <span>先看定数，再定今日取舍</span>
            </div>
          </header>
        </TodaySkyStage>

        {/* 错误态 / 未配模型提示条 */}
        {mode === 'error' && (
          <Banner
            tone="danger"
            title="读取今日时间轴时遇到异常"
            action={
              <Button variant="outline" size="xs" onClick={() => setMode('normal')}>
                重试
              </Button>
            }
          >
            本地数据目录暂时无法访问。请确认本地服务已启动后再试。
          </Banner>
        )}

        {mode === 'noModel' && (
          <Banner
            tone="warning"
            title="尚未配置 AI 模型"
            action={
              <Button variant="outline" size="xs" onClick={() => navigate('/settings/models')}>
                去设置模型
              </Button>
            }
          >
            黄历与晚省事实照常可见；配置好至少一个模型后即可开始对话问事与每日 AI 提示。
          </Banner>
        )}

        {/* 精炼命盘条 OR 冷启动引导卡 */}
        {mode === 'loading' ? (
          <Card className="p-4 flex items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3.5 w-72" />
            </div>
            <Skeleton className="h-8 w-24" />
          </Card>
        ) : showColdStartCard ? (
          <Card className="overflow-hidden border-[var(--xs-baseplate-border)] bg-gradient-to-br from-[var(--xs-baseplate-bg)]/85 via-[var(--xs-bg-surface)] to-[var(--xs-bg-surface)] p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="space-y-2 max-w-[540px]">
                <Badge tone="baseplate">先天底座 · 尚未立盘</Badge>
                <h2 className="font-serif-xs text-[21px] font-semibold text-[var(--xs-text-primary)]">
                  立起你的先天底座，让后续每次问事都有凭据
                </h2>
                <p className="text-[13.5px] leading-relaxed text-[var(--xs-text-secondary)]">
                  只需填写出生时刻与出生地点，玄枢会自动折算真太阳时并保存只读命盘。你也可以先跳过，直接空手问事。
                </p>
              </div>
              <div className="flex flex-col sm:items-end gap-2 shrink-0">
                <Button
                  variant="primary"
                  size="md"
                  onClick={() => setOverlays((p) => ({ ...p, baziWizardOpen: true, baziWizardPrefill: false }))}
                >
                  <Sparkles className="h-4 w-4" />
                  开始录入出生信息
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    skipColdStart()
                    createSessionFromPrompt('我现在还没录八字，想先聊聊最近的工作重心')
                    navigate('/consult')
                  }}
                >
                  先跳过，直接去问事
                </Button>
              </div>
            </div>
          </Card>
        ) : bazi.established && bazi.pillarsReady === false ? (
          <Card className="border-[var(--xs-warning-border)] bg-[var(--xs-warning-bg)]/45 p-4 lg:p-5 space-y-3">
            <BaziProfileBar
              profiles={baziProfiles}
              onSwitchProfile={async (id) => {
                try {
                  await switchBaziProfile(id)
                  pushToast({ tone: 'success', title: '已切换当前命盘档案' })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '切换失败', description: err instanceof Error ? err.message : String(err) })
                }
              }}
              onAddProfile={openAddBirthWizard}
              onDeleteProfile={async (id) => {
                try {
                  await deleteBaziProfile(id)
                  pushToast({ tone: 'info', title: '已删除命盘档案' })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
                }
              }}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0 max-w-[600px]">
              <div className="flex items-center gap-2 flex-wrap">
                <Badge tone="warning">出生信息已存 · 待出盘</Badge>
                <span className="text-[13px] font-medium text-[var(--xs-text-primary)]">
                  {bazi.gender} · {bazi.birthDate} {bazi.birthTime}（{bazi.city}）
                </span>
              </div>
              <p className="text-[12.5px] text-[var(--xs-text-secondary)]">
                {bazi.horosaNote || '玄学底座尚未启动，所以还没算出四柱与真太阳时。点击右侧即可自动启动本地底座并完成出盘。'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="primary"
                size="sm"
                onClick={async () => {
                  pushToast({ tone: 'info', title: '正在启动玄学底座并出盘…', description: '首次启动可能需要 10–30 秒，请稍候。' })
                  try {
                    const res: any = await recastBazi()
                    pushToast({
                      tone: res?.horosaUsed ? 'success' : 'warning',
                      title: res?.horosaUsed ? '命盘已生成' : '仍未完成出盘',
                      description: res?.message || '已更新四柱与真太阳时。',
                    })
                  } catch (err) {
                    pushToast({ tone: 'danger', title: '出盘失败', description: err instanceof Error ? err.message : String(err) })
                  }
                }}
              >
                <Sparkles className="h-3.5 w-3.5" />
                立即出盘
              </Button>
              <Button variant="outline" size="sm" onClick={openEditBirthWizard}>
                修改出生信息
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setOverlays((p) => ({ ...p, mingpanOpen: true }))}>
                查看详情
              </Button>
            </div>
            </div>
          </Card>
        ) : !bazi.established ? (
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-[14px] font-medium text-[var(--xs-text-primary)]">尚未录入出生信息</div>
              <div className="text-[12.5px] text-[var(--xs-text-tertiary)]">你当前以空手模式问事，可随时补录建立先天命盘。</div>
            </div>
            <Button variant="outline" size="sm" onClick={openCreateBirthWizard}>
              <Sparkles className="h-3.5 w-3.5" />
              录入出生信息
            </Button>
          </Card>
        ) : (
          <MingpanBoard
            bazi={bazi}
            profiles={baziProfiles}
            compact
            onSwitchProfile={async (id) => {
              try {
                await switchBaziProfile(id)
                pushToast({ tone: 'success', title: '已切换当前命盘档案' })
              } catch (err) {
                pushToast({ tone: 'danger', title: '切换失败', description: err instanceof Error ? err.message : String(err) })
              }
            }}
            onAddProfile={openAddBirthWizard}
            onDeleteProfile={async (id) => {
              try {
                await deleteBaziProfile(id)
                pushToast({ tone: 'info', title: '已删除命盘档案' })
              } catch (err) {
                pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
              }
            }}
            onRecast={async () => {
              pushToast({ tone: 'info', title: '正在重新出盘…' })
              try {
                const res: any = await recastBazi()
                pushToast({
                  tone: res?.horosaUsed ? 'success' : 'warning',
                  title: res?.horosaUsed ? '已更新命盘' : '未完成出盘',
                  description: res?.message,
                })
              } catch (err) {
                pushToast({ tone: 'danger', title: '出盘失败', description: err instanceof Error ? err.message : String(err) })
              }
            }}
            onAskWithContext={(prompt) => {
              createSessionFromPrompt(prompt)
              navigate('/consult')
            }}
            onRelog={openEditBirthWizard}
            onOpenArchive={() => navigate('/archive/mingpan')}
          />
        )}

        {/* 一句开问 */}
        <Card className="p-5 space-y-3 shadow-[var(--xs-shadow-sm)]">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="quick-ask" className="text-[14px] font-semibold text-[var(--xs-text-primary)]">
              今天想理清什么事？
            </label>
            <span className="text-[12px] text-[var(--xs-text-tertiary)]">
              自动带上底座与底稿 · 提交即进入问事
            </span>
          </div>
          <div className="relative">
            <Textarea
              id="quick-ask"
              rows={2}
              value={todayDraft}
              onChange={(e) => setTodayDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submitQuickAsk()
                }
              }}
              placeholder="一句开问，例如：这周该先收口手头旧事，还是推进新合作？"
              className="pr-24 min-h-[76px]"
            />
            <div className="absolute bottom-2.5 right-2.5">
              <Button
                variant="primary"
                size="sm"
                disabled={!todayDraft.trim()}
                onClick={submitQuickAsk}
              >
                <Send className="h-3.5 w-3.5" />
                开问
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {[
              '这周工作优先级怎么排更稳？',
              '帮我复盘昨天的合作顾虑',
              '结合流日看看今天适合拍板吗？',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => setTodayDraft(sample)}
                className="rounded-full border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-2.5 py-1 text-[12px] text-[var(--xs-text-secondary)] hover:border-[var(--xs-brand-border)] hover:text-[var(--xs-text-primary)] transition-colors cursor-pointer"
              >
                {sample}
              </button>
            ))}
          </div>
        </Card>

        {/* 合并早晚时间轴 */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold text-[var(--xs-text-primary)]">日课与晚省</h2>
            <button
              type="button"
              onClick={() => navigate('/settings/schedules')}
              className="inline-flex items-center gap-1 text-[12.5px] text-[var(--xs-text-tertiary)] hover:text-[var(--xs-brand)] cursor-pointer"
            >
              调整定时与通知
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {mode === 'loading' ? (
            <div className="space-y-3">
              <Card className="p-5 space-y-2.5">
                <Skeleton className="h-4 w-48" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-2/3" />
              </Card>
              <Card className="p-5 space-y-2.5">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3.5 w-5/6" />
              </Card>
            </div>
          ) : mode === 'empty' || touchEntries.length === 0 ? (
            <EmptyState
              icon={<SunMedium className="h-5 w-5" />}
              title="还没有今日的日课或晚省记录"
              description="开启早间日课与晚间晚省后，每天会自动汇总黄历流日与当日活动事实，也可以现在立即生成一条。"
              action={
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={async () => {
                      await api.generateTouch('rikke')
                      await refreshAll()
                      pushToast({ tone: 'success', title: '已生成今日日课' })
                    }}
                  >
                    立即生成日课
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => navigate('/settings/schedules')}>
                    前往定时与通知
                  </Button>
                </div>
              }
            />
          ) : (
            <div className="relative space-y-3.5 pl-6 before:content-[''] before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-px before:bg-[var(--xs-border-strong)]">
              {touchEntries.map((entry) => {
                const isRikke = entry.kind === 'rikke'
                return (
                  <div key={entry.id} className="relative">
                    {/* 时间轴节点 */}
                    <span
                      className={cn(
                        'absolute -left-6 top-5 flex h-5 w-5 items-center justify-center rounded-full border',
                        isRikke
                          ? 'bg-[var(--xs-baseplate-bg)] border-[var(--xs-baseplate-border)] text-[var(--xs-baseplate-fg)]'
                          : 'bg-[var(--xs-digao-bg)] border-[var(--xs-digao-border)] text-[var(--xs-digao-fg)]',
                      )}
                    >
                      {isRikke ? <SunMedium className="h-3 w-3" /> : <MoonStar className="h-3 w-3" />}
                    </span>

                    <Card
                      role="button"
                      tabIndex={0}
                      className={cn(
                        'p-5 transition-all hover:border-[var(--xs-border-strong)] hover:shadow-[var(--xs-shadow-sm)] cursor-pointer',
                        entry.unread && 'border-l-[3px] border-l-[var(--xs-brand)]',
                      )}
                      onClick={() => {
                        markTouchRead(entry.id)
                        setOverlays((p) => ({ ...p, touchDetailId: entry.id }))
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          markTouchRead(entry.id)
                          setOverlays((p) => ({ ...p, touchDetailId: entry.id }))
                        }
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[12px] font-medium tabular-nums text-[var(--xs-text-tertiary)]">
                            {entry.date} {entry.timeLabel}
                          </span>
                          <Badge tone={isRikke ? 'baseplate' : 'digao'}>
                            {isRikke ? '早间日课' : '晚间晚省'}
                          </Badge>
                          {entry.isCatchup && <Badge tone="warning">补</Badge>}
                          {entry.unread && (
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--xs-brand)]" title="未读" />
                          )}
                        </div>
                        <span className="inline-flex items-center gap-1 text-[12px] text-[var(--xs-text-tertiary)]">
                          查看详情
                          <ChevronRight className="h-3.5 w-3.5" />
                        </span>
                      </div>

                      <h3 className="mt-2 text-[15.5px] font-semibold text-[var(--xs-text-primary)]">
                        {entry.title}
                      </h3>

                      {isRikke ? (
                        <div className="mt-2.5 space-y-2.5">
                          <p className="text-[13.5px] text-[var(--xs-text-secondary)] leading-relaxed">
                            {entry.skeleton.liuri}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11.5px] font-medium text-[var(--xs-success-fg)]">宜：</span>
                            {entry.skeleton.yi?.slice(0, 3).map((x) => (
                              <span key={x} className="text-[12px] text-[var(--xs-text-secondary)] bg-[var(--xs-bg-subtle)] px-2 py-0.5 rounded-md">
                                {x}
                              </span>
                            ))}
                            <span className="mx-1 text-[var(--xs-border-strong)]">|</span>
                            <span className="text-[11.5px] font-medium text-[var(--xs-danger-fg)]">忌：</span>
                            {entry.skeleton.ji?.slice(0, 2).map((x) => (
                              <span key={x} className="text-[12px] text-[var(--xs-text-secondary)] bg-[var(--xs-bg-subtle)] px-2 py-0.5 rounded-md">
                                {x}
                              </span>
                            ))}
                          </div>
                          {entry.aiNote && mode !== 'noModel' && (
                            <div className="rounded-[10px] bg-[var(--xs-bg-subtle)] border border-[var(--xs-border-subtle)] px-3.5 py-2.5 text-[13px] leading-relaxed text-[var(--xs-text-secondary)]">
                              <strong className="text-[var(--xs-brand)] font-medium mr-1.5">今天注意：</strong>
                              {entry.aiNote}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {entry.skeleton.facts?.map((f) => (
                            <div
                              key={f.label}
                              className="rounded-[10px] bg-[var(--xs-bg-subtle)] border border-[var(--xs-border-subtle)] px-3 py-2"
                            >
                              <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">{f.label}</div>
                              <div className="mt-0.5 text-[14.5px] font-semibold tabular-nums text-[var(--xs-text-primary)]">
                                {f.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </Card>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
