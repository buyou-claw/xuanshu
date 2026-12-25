import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import {
  Archive,
  Bookmark,
  BookMarked,
  Compass,
  FlaskConical,
  MessageSquareText,
  Moon,
  Settings,
  Sun,
} from 'lucide-react'
import { AppShell, type HealthState } from './components/shell/AppShell'
import { CommandPalette, type CommandItem } from './components/shell/CommandPalette'
import { ToastProvider } from './components/ui/ToastProvider'
import { Skeleton } from './components/ui/primitives'
import { AppStoreProvider, useAppStore } from './store/app-store'
import { useDesktopNavigate } from './desktop-bridge'
import { RouterProvider, useRouter } from './router'
import { ThemeProvider, useTheme } from './theme'

const TodayPage = lazy(() => import('./pages/TodayPage').then((m) => ({ default: m.TodayPage })))
const ConsultPage = lazy(() => import('./pages/ConsultPage').then((m) => ({ default: m.ConsultPage })))
const ArchivePage = lazy(() => import('./pages/ArchivePage').then((m) => ({ default: m.ArchivePage })))
const CangPage = lazy(() => import('./pages/CangPage').then((m) => ({ default: m.CangPage })))
const WorkshopPage = lazy(() => import('./pages/WorkshopPage').then((m) => ({ default: m.WorkshopPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))

const MingpanDrawer = lazy(() => import('./components/overlays/MingpanDrawer').then((m) => ({ default: m.MingpanDrawer })))
const BaziWizardModal = lazy(() => import('./components/overlays/BaziWizardModal').then((m) => ({ default: m.BaziWizardModal })))
const TouchDetailDrawer = lazy(() => import('./components/overlays/TouchDetailDrawer').then((m) => ({ default: m.TouchDetailDrawer })))
const MountDrawer = lazy(() => import('./components/overlays/MountDrawer').then((m) => ({ default: m.MountDrawer })))
const SedimentModal = lazy(() => import('./components/overlays/SedimentModal').then((m) => ({ default: m.SedimentModal })))
const PuEditDrawer = lazy(() => import('./components/overlays/PuEditDrawer').then((m) => ({ default: m.PuEditDrawer })))
const PuCreateWizardModal = lazy(() => import('./components/overlays/PuCreateWizardModal').then((m) => ({ default: m.PuCreateWizardModal })))
const CangRegisterDrawer = lazy(() => import('./components/overlays/CangRegisterDrawer').then((m) => ({ default: m.CangRegisterDrawer })))

function PageFallback() {
  return (
    <div className="flex-1 overflow-y-auto" aria-busy="true" aria-label="页面加载中">
      <div className="mx-auto max-w-[920px] px-6 py-6 lg:px-10 space-y-5">
        <div className="space-y-2.5">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-8 w-24" />
        </div>
        <div className="rounded-[14px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-5 space-y-3">
          <Skeleton className="h-5 w-44" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
        <div className="rounded-[14px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] p-5 space-y-3">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="h-16 w-full" />
        </div>
      </div>
    </div>
  )
}

function ShellContainer() {
  const { pathname, navigate } = useRouter()
  useDesktopNavigate(navigate)
  const { resolved, toggleTheme } = useTheme()
  const { touchEntries, pus, shiji, recipes, sessions, setActiveSessionId, setActiveRecipeId, cang, overlays, setOverlays } = useAppStore()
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

  const unreadTouchCount = useMemo(
    () => touchEntries.filter((e) => e.unread).length,
    [touchEntries],
  )

  const commandItems = useMemo<CommandItem[]>(
    () => [
      { id: 'nav-today', group: '导航', title: '今日', subtitle: '命盘、一句开问与早晚时间轴', icon: <Compass className="h-4 w-4" />, onSelect: () => navigate('/') },
      { id: 'nav-consult', group: '导航', title: '问事', subtitle: '聊问合一主工作台', icon: <MessageSquareText className="h-4 w-4" />, onSelect: () => navigate('/consult') },
      { id: 'nav-archive-digao', group: '导航', title: '档案 · 底稿', subtitle: '纯派生双段汇总', icon: <Archive className="h-4 w-4" />, onSelect: () => navigate('/archive/digao') },
      { id: 'nav-archive-pu', group: '导航', title: '档案 · 谱', subtitle: '个人基础与可选资料', icon: <BookMarked className="h-4 w-4" />, onSelect: () => navigate('/archive/pu') },
      { id: 'nav-archive-shiji', group: '导航', title: '档案 · 事记', subtitle: '项目活动记录与恢复', icon: <Archive className="h-4 w-4" />, onSelect: () => navigate('/archive/shiji') },
      { id: 'nav-archive-mingpan', group: '导航', title: '档案 · 命盘', subtitle: '只读四柱与双时口径', icon: <Compass className="h-4 w-4" />, onSelect: () => navigate('/archive/mingpan') },
      { id: 'nav-cang', group: '导航', title: '藏库', subtitle: '仅本地指针 · 永不上 AI', icon: <Bookmark className="h-4 w-4" />, onSelect: () => navigate('/cang') },
      { id: 'nav-workshop', group: '导航', title: '工坊 · 配方', subtitle: '创建并导出可复用配方', icon: <FlaskConical className="h-4 w-4" />, onSelect: () => navigate('/workshop') },
      { id: 'nav-settings-models', group: '设置', title: '设置 · AI 模型', subtitle: '模型提供商、密钥状态与连通探测', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/models') },
      { id: 'nav-settings-schedules', group: '设置', title: '设置 · 定时与通知', subtitle: '日课、晚省与底稿刷新时间', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/schedules') },
      { id: 'nav-settings-horosa', group: '设置', title: '设置 · 玄学底座', subtitle: '运行状态、版本与回环边界', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/horosa') },
      { id: 'nav-settings-scan', group: '设置', title: '设置 · 扫描目录', subtitle: '本地工作区扫描与排除规则', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/scan') },
      { id: 'nav-settings-data', group: '设置', title: '设置 · 数据与备份', subtitle: '独立数据目录、体积与一键备份', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/data') },
      { id: 'nav-settings-appearance', group: '设置', title: '设置 · 外观', subtitle: '宣纸浅色 / 墨玉深色 / 跟随系统', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/appearance') },
      {
        id: 'act-theme',
        group: '操作',
        title: resolved === 'dark' ? '切换为浅色模式' : '切换为深色模式',
        subtitle: '宣纸浅色 / 墨玉深色',
        icon: resolved === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />,
        onSelect: toggleTheme,
      },
      ...pus.map((pu) => ({
        id: `pu-${pu.slug}`,
        group: '我的谱',
        title: pu.title,
        subtitle: pu.summary,
        icon: <BookMarked className="h-4 w-4" />,
        onSelect: () => {
          navigate('/archive/pu')
          setOverlays((p) => ({ ...p, puEditSlug: pu.slug }))
        },
      })),
      ...shiji.filter((e) => !e.deleted).map((entry) => ({
        id: `shiji-${entry.id}`,
        group: '事记',
        title: entry.projectName,
        subtitle: entry.summary,
        icon: <Archive className="h-4 w-4" />,
        onSelect: () => navigate('/archive/shiji'),
      })),
      ...recipes.map((recipe) => ({
        id: `recipe-${recipe.id}`,
        group: '工坊配方',
        title: recipe.name,
        subtitle: recipe.summary,
        icon: <FlaskConical className="h-4 w-4" />,
        onSelect: () => {
          setActiveRecipeId(recipe.id)
          navigate('/workshop')
        },
      })),
      ...sessions.map((s) => ({
        id: `sess-${s.id}`,
        group: '最近问事',
        title: s.title,
        subtitle: s.updatedAt,
        icon: <MessageSquareText className="h-4 w-4" />,
        onSelect: () => {
          setActiveSessionId(s.id)
          navigate('/consult')
        },
      })),
      ...cang.map((c) => ({
        id: `cang-${c.id}`,
        group: '藏库指针（不上 AI）',
        title: c.name,
        subtitle: c.path,
        icon: <Bookmark className="h-4 w-4" />,
        onSelect: () => navigate('/cang'),
      })),
    ],
    [cang, navigate, pus, recipes, resolved, sessions, setActiveRecipeId, setActiveSessionId, setOverlays, shiji, toggleTheme],
  )

  let page = <TodayPage />
  if (pathname.startsWith('/consult')) {
    page = <ConsultPage />
  } else if (pathname.startsWith('/archive')) {
    page = <ArchivePage />
  } else if (pathname.startsWith('/cang')) {
    page = <CangPage />
  } else if (pathname.startsWith('/workshop')) {
    page = <WorkshopPage />
  } else if (pathname.startsWith('/settings')) {
    page = <SettingsPage dataDir={health.dataDir} />
  }

  return (
    <AppShell
      health={health}
      onOpenCommand={() => setCommandOpen(true)}
      unreadTouchCount={unreadTouchCount}
    >
      <Suspense fallback={<PageFallback />}>
        {page}
      </Suspense>
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} items={commandItems} />
      <Suspense fallback={null}>
        {overlays.mingpanOpen && <MingpanDrawer />}
        {overlays.baziWizardOpen && <BaziWizardModal />}
        {Boolean(overlays.touchDetailId) && <TouchDetailDrawer />}
        {overlays.mountDrawerOpen && <MountDrawer />}
        {Boolean(overlays.sedimentSessionId) && <SedimentModal />}
        {Boolean(overlays.puEditSlug) && <PuEditDrawer />}
        {overlays.puCreateOpen && <PuCreateWizardModal />}
        {overlays.cangDrawerOpen && <CangRegisterDrawer />}
      </Suspense>
    </AppShell>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AppStoreProvider>
          <RouterProvider>
            <ShellContainer />
          </RouterProvider>
        </AppStoreProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
