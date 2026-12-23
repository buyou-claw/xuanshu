import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  Bookmark,
  Compass,
  FlaskConical,
  MessageSquareText,
  Moon,
  Settings,
  Sun,
} from 'lucide-react'
import { AppShell, type HealthState } from './components/shell/AppShell'
import { CommandPalette, type CommandItem } from './components/shell/CommandPalette'
import { Badge, Banner, Card } from './components/ui/primitives'
import { RouterProvider, useRouter } from './router'
import { ThemeProvider, useTheme } from './theme'
import { ToastProvider } from './components/ui/ToastProvider'

function PlaceholderView({
  title,
  subtitle,
  badge,
  health,
}: {
  title: string
  subtitle: string
  badge: string
  health: HealthState
}) {
  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 lg:px-10">
      <div className="mx-auto max-w-[820px] space-y-5">
        <div className="flex items-center gap-3">
          <h1 className="font-serif-xs text-[26px] font-semibold tracking-tight">{title}</h1>
          <Badge tone="brand">{badge}</Badge>
        </div>
        <p className="text-[14.5px] text-[var(--xs-text-secondary)]">{subtitle}</p>
        <Card className="p-5 space-y-3">
          <div className="text-[13px] font-medium text-[var(--xs-text-secondary)]">本地服务与隔离状态</div>
          <Banner tone={health.connected ? 'success' : 'warning'}>
            {health.connected
              ? `已连接独立本地服务（版本目录已隔离：${health.dataDir ?? ''}）`
              : '未检测到本地服务响应，当前展示静态外壳。'}
          </Banner>
        </Card>
      </div>
    </div>
  )
}

function ShellContainer() {
  const { pathname, navigate } = useRouter()
  const { resolved, toggleTheme } = useTheme()
  const [commandOpen, setCommandOpen] = useState(false)
  const [health, setHealth] = useState<HealthState>({ connected: false })

  useEffect(() => {
    let active = true
    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data) => {
        if (!active) return
        setHealth({
          connected: Boolean(data?.ok),
          mode: data?.mode,
          dataDir: data?.dataDir,
          schemaVersion: data?.schemaVersion,
        })
      })
      .catch((error) => {
        if (!active) return
        setHealth({ connected: false, error: error instanceof Error ? error.message : String(error) })
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setCommandOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const commandItems = useMemo<CommandItem[]>(
    () => [
      { id: 'nav-today', group: '导航', title: '今日', subtitle: '命盘、一句开问与早晚时间轴', icon: <Compass className="h-4 w-4" />, onSelect: () => navigate('/') },
      { id: 'nav-consult', group: '导航', title: '问事', subtitle: '聊问合一主工作台', icon: <MessageSquareText className="h-4 w-4" />, onSelect: () => navigate('/consult') },
      { id: 'nav-archive', group: '导航', title: '档案', subtitle: '底稿 · 谱 · 事记 · 命盘', icon: <Archive className="h-4 w-4" />, onSelect: () => navigate('/archive') },
      { id: 'nav-cang', group: '导航', title: '藏库', subtitle: '仅本地指针 · 永不上 AI', icon: <Bookmark className="h-4 w-4" />, onSelect: () => navigate('/cang') },
      { id: 'nav-workshop', group: '导航', title: '工坊 · 配方', subtitle: '创建并导出可复用配方', icon: <FlaskConical className="h-4 w-4" />, onSelect: () => navigate('/workshop') },
      { id: 'nav-settings', group: '导航', title: '设置', subtitle: '模型、定时、底座与备份', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/models') },
      {
        id: 'act-theme',
        group: '操作',
        title: resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式',
        subtitle: '宣纸浅色 / 墨玉深色',
        icon: resolved === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        onSelect: toggleTheme,
      },
    ],
    [navigate, resolved, toggleTheme],
  )

  let view = (
    <PlaceholderView title="今日" subtitle="精炼命盘条、一句开问与早晚时间轴将在此呈现。" badge="外壳就绪" health={health} />
  )
  if (pathname.startsWith('/consult')) {
    view = <PlaceholderView title="问事" subtitle="聊问合一主工作台外壳已就绪。" badge="外壳就绪" health={health} />
  } else if (pathname.startsWith('/archive')) {
    view = <PlaceholderView title="档案" subtitle="底稿 · 谱 · 事记 · 命盘统一归入此处。" badge="外壳就绪" health={health} />
  } else if (pathname.startsWith('/cang')) {
    view = <PlaceholderView title="藏库" subtitle="仅本地指针，永不上 AI。" badge="隔离边界" health={health} />
  } else if (pathname.startsWith('/workshop')) {
    view = <PlaceholderView title="工坊 · 配方" subtitle="可复用配方的创建与试跑工作区。" badge="次级入口" health={health} />
  } else if (pathname.startsWith('/settings')) {
    view = <PlaceholderView title="设置" subtitle="模型接入、定时通知、玄学底座、扫描目录、备份与外观。" badge="外壳就绪" health={health} />
  }

  return (
    <AppShell health={health} onOpenCommand={() => setCommandOpen(true)}>
      {view}
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} items={commandItems} />
    </AppShell>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider>
          <ShellContainer />
        </RouterProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
