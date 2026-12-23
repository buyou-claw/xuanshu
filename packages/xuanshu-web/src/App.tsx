import { useEffect, useMemo, useState } from 'react'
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
import { PrototypeSwitcher } from './components/shell/PrototypeSwitcher'
import { MingpanDrawer } from './components/overlays/MingpanDrawer'
import { BaziWizardModal } from './components/overlays/BaziWizardModal'
import { TouchDetailDrawer } from './components/overlays/TouchDetailDrawer'
import { MountDrawer } from './components/overlays/MountDrawer'
import { SedimentModal } from './components/overlays/SedimentModal'
import { PuEditDrawer } from './components/overlays/PuEditDrawer'
import { PuCreateWizardModal } from './components/overlays/PuCreateWizardModal'
import { CangRegisterDrawer } from './components/overlays/CangRegisterDrawer'
import { ToastProvider } from './components/ui/ToastProvider'
import { TodayPage } from './pages/TodayPage'
import { ConsultPage } from './pages/ConsultPage'
import { ArchivePage } from './pages/ArchivePage'
import { CangPage } from './pages/CangPage'
import { WorkshopPage } from './pages/WorkshopPage'
import { SettingsPage } from './pages/SettingsPage'
import { PrototypeProvider, usePrototype } from './store/prototype-store'
import { RouterProvider, useRouter } from './router'
import { ThemeProvider, useTheme } from './theme'

function ShellContainer() {
  const { pathname, navigate } = useRouter()
  const { resolved, toggleTheme } = useTheme()
  const { touchEntries, pus, shiji, recipes, sessions, setActiveSessionId, setActiveRecipeId, cang, setOverlays } = usePrototype()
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
      { id: 'nav-settings-appearance', group: '设置', title: '设置 · 外观', subtitle: '宣纸浅色 / 墨玉深色 / 预览开关', icon: <Settings className="h-4 w-4" />, onSelect: () => navigate('/settings/appearance') },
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
      sidebarFooterExtra={<PrototypeSwitcher />}
    >
      {page}
      <CommandPalette open={commandOpen} onClose={() => setCommandOpen(false)} items={commandItems} />
      <MingpanDrawer />
      <BaziWizardModal />
      <TouchDetailDrawer />
      <MountDrawer />
      <SedimentModal />
      <PuEditDrawer />
      <PuCreateWizardModal />
      <CangRegisterDrawer />
    </AppShell>
  )
}

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <PrototypeProvider>
          <RouterProvider>
            <ShellContainer />
          </RouterProvider>
        </PrototypeProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}
