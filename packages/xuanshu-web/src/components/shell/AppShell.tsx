import React, { useEffect, useState } from 'react'
import {
  Archive,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Compass,
  FlaskConical,
  MessageSquareText,
  Moon,
  Search,
  Settings,
  Sun,
} from 'lucide-react'
import { BrandMark } from '../BrandMark'
import { useRouter } from '../../router'
import { useTheme } from '../../theme'
import { getTopLevelRoute, useToast } from '../ui/ToastProvider'
import { cn } from '../ui/primitives'

export interface HealthState {
  connected: boolean
  mode?: string
  dataDir?: string
  schemaVersion?: number
  error?: string
}

const PRIMARY_NAV = [
  { id: 'today', label: '今日', path: '/', icon: Compass, match: (p: string) => p === '/' },
  { id: 'consult', label: '问事', path: '/consult', icon: MessageSquareText, match: (p: string) => p.startsWith('/consult') },
  { id: 'archive', label: '档案', path: '/archive', icon: Archive, match: (p: string) => p.startsWith('/archive') },
  { id: 'cang', label: '藏库', path: '/cang', icon: Bookmark, match: (p: string) => p.startsWith('/cang') },
]

export function AppShell({
  health,
  onOpenCommand,
  unreadTouchCount = 0,
  sidebarFooterExtra,
  children,
}: {
  health: HealthState
  onOpenCommand: () => void
  unreadTouchCount?: number
  sidebarFooterExtra?: React.ReactNode
  children: React.ReactNode
}) {
  const { pathname, navigate } = useRouter()
  const { resolved, toggleTheme } = useTheme()
  const { syncRoute } = useToast()
  const [workshopOpen, setWorkshopOpen] = useState(true)

  useEffect(() => {
    syncRoute(getTopLevelRoute(pathname))
  }, [pathname, syncRoute])

  const inWorkshop = pathname.startsWith('/workshop')
  const inSettings = pathname.startsWith('/settings')

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--xs-bg-app)] text-[var(--xs-text-primary)]">
      {/* 4+1 克制侧栏 */}
      <aside className="flex w-[196px] xl:w-[220px] shrink-0 flex-col border-r border-[var(--xs-border)] bg-[var(--xs-bg-sidebar)] select-none">
        {/* 品牌 */}
        <div className="flex items-center justify-between px-4 pt-4 pb-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 text-left cursor-pointer rounded-lg px-1 py-0.5 hover:bg-[var(--xs-bg-hover)] transition-colors"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-[10px] bg-[var(--xs-brand-soft)] text-[var(--xs-brand)] border border-[var(--xs-brand-border)]">
              <BrandMark size={18} />
            </span>
            <div>
              <div className="font-serif-xs text-[17px] font-semibold leading-none tracking-[0.06em] text-[var(--xs-brand)]">
                玄枢
              </div>
              <div className="mt-1 text-[10.5px] leading-none text-[var(--xs-text-tertiary)]">
                个人中枢
              </div>
            </div>
          </button>
        </div>

        {/* 搜索 / 命令面板入口 */}
        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={onOpenCommand}
            className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--xs-text-tertiary)] hover:border-[var(--xs-border-strong)] hover:text-[var(--xs-text-secondary)] transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">跳转或搜索…</span>
            </span>
            <kbd className="shrink-0 rounded border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-1 text-[10px] leading-[1.5]">
              Ctrl K
            </kbd>
          </button>
        </div>

        {/* 主导航：4 项 */}
        <nav aria-label="主导航" className="flex-1 overflow-y-auto px-2.5 py-1 space-y-1">
          {PRIMARY_NAV.map((item) => {
            const active = item.match(pathname)
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => navigate(item.path)}
                className={cn(
                  'group flex w-full items-center justify-between gap-2.5 rounded-[10px] px-3 py-2 text-[14px] transition-all cursor-pointer',
                  item.id === 'cang' && 'xs-cang-sidebar mt-2',
                  active
                    ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] font-medium shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                    : item.id === 'cang'
                      ? 'text-[var(--xs-noai-fg)] hover:bg-[var(--xs-bg-hover)] hover:text-[var(--xs-text-primary)] border border-transparent'
                      : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)] hover:text-[var(--xs-text-primary)] border border-transparent',
                )}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={cn(
                      'h-[17px] w-[17px] shrink-0 transition-colors',
                      active ? 'text-[var(--xs-brand)]' : 'text-[var(--xs-text-tertiary)] group-hover:text-[var(--xs-text-secondary)]',
                    )}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'today' && unreadTouchCount > 0 && (
                  <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--xs-baseplate-bg)] border border-[var(--xs-baseplate-border)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--xs-baseplate-fg)]">
                    {unreadTouchCount}
                  </span>
                )}
                {item.id === 'cang' && (
                  <span className="shrink-0 text-[10.5px] text-[var(--xs-text-muted)]">仅本地</span>
                )}
              </button>
            )
          })}

          {/* 次级折叠：工坊 · 配方 */}
          <div className="pt-4 mt-4 border-t border-[var(--xs-border)]">
            <button
              type="button"
              aria-expanded={workshopOpen}
              onClick={() => setWorkshopOpen((prev) => !prev)}
              className="flex w-full items-center justify-between rounded-md px-2.5 py-1 text-[11.5px] font-medium text-[var(--xs-text-tertiary)] hover:text-[var(--xs-text-secondary)] cursor-pointer"
            >
              <span>工坊</span>
              {workshopOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
            </button>
            {workshopOpen && (
              <button
                type="button"
                aria-current={inWorkshop ? 'page' : undefined}
                onClick={() => navigate('/workshop')}
                className={cn(
                  'mt-1 flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] transition-all cursor-pointer',
                  inWorkshop
                    ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] font-medium shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                    : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)] hover:text-[var(--xs-text-primary)] border border-transparent',
                )}
              >
                <FlaskConical
                  className={cn(
                    'h-[16px] w-[16px] shrink-0',
                    inWorkshop ? 'text-[var(--xs-brand)]' : 'text-[var(--xs-text-tertiary)]',
                  )}
                />
                <span className="truncate">配方</span>
              </button>
            )}
          </div>
        </nav>

        {/* 底部固定区：底部扩展（如有）+ 设置 + 双模 + 服务状态 */}
        <div className="border-t border-[var(--xs-border)] p-2.5 space-y-1.5">
          {sidebarFooterExtra}
          <button
            type="button"
            aria-current={inSettings ? 'page' : undefined}
            onClick={() => navigate('/settings/models')}
            className={cn(
              'flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] transition-all cursor-pointer',
              inSettings
                ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] font-medium shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)] hover:text-[var(--xs-text-primary)] border border-transparent',
            )}
          >
            <Settings
              className={cn(
                'h-[16px] w-[16px] shrink-0',
                inSettings ? 'text-[var(--xs-brand)]' : 'text-[var(--xs-text-tertiary)]',
              )}
            />
            <span>设置</span>
          </button>

          <div className="flex items-center justify-between gap-2 px-2.5 pt-1">
            <div
              className="flex items-center gap-1.5 min-w-0 text-[11.5px] text-[var(--xs-text-tertiary)]"
              title={health.dataDir ? `隔离数据目录：${health.dataDir}` : health.error || '正在连接本地服务'}
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full shrink-0',
                  health.connected ? 'bg-[var(--xs-success-fg)]' : 'bg-[var(--xs-warning-fg)]',
                )}
              />
              <span className="truncate">
                {health.connected ? '本地已连接' : '预览模式'}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
              title={resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式'}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-text-secondary)] hover:text-[var(--xs-text-primary)] hover:bg-[var(--xs-bg-hover)] transition-colors cursor-pointer"
            >
              {resolved === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </aside>

      {/* 主内容区域 */}
      <main className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
        {children}
      </main>
    </div>
  )
}
