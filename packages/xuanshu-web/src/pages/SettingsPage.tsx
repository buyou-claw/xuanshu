import { useEffect, useState } from 'react'
import {
  Bell,
  Check,
  Cpu,
  Database,
  FolderSearch,
  HardDrive,
  Palette,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react'
import { api } from '../lib/api'
import { getDesktopBridge, type XuanshuDesktopAutoStart } from '../desktop-bridge'
import { formatLocalTime } from '../lib/format'
import { useAppStore } from '../store/app-store'
import { useRouter } from '../router'
import { useTheme, type ThemePreference, type VisualStyle } from '../theme'
import { useToast } from '../components/ui/ToastProvider'
import type { HorosaToolsInfo, ModelProvider, SettingsTab } from '../types/domain'
import {
  Badge,
  Banner,
  Button,
  Card,
  Input,
  Modal,
  Textarea,
  cn,
} from '../components/ui/primitives'

const SETTINGS_NAV: Array<{ id: SettingsTab; label: string; icon: typeof Cpu }> = [
  { id: 'models', label: 'AI 模型', icon: Cpu },
  { id: 'schedules', label: '定时与通知', icon: Bell },
  { id: 'horosa', label: '玄学底座', icon: Sparkles },
  { id: 'scan', label: '扫描目录', icon: FolderSearch },
  { id: 'data', label: '数据与备份', icon: Database },
  { id: 'appearance', label: '外观', icon: Palette },
]

function tabFromPath(pathname: string): SettingsTab {
  if (pathname.includes('/schedules')) return 'schedules'
  if (pathname.includes('/horosa')) return 'horosa'
  if (pathname.includes('/scan')) return 'scan'
  if (pathname.includes('/data')) return 'data'
  if (pathname.includes('/appearance')) return 'appearance'
  return 'models'
}

const CUSTOM_MODEL_OPTION = '__custom__'

const PROTOCOL_DEFAULTS: Record<ModelProvider['protocol'], { baseUrl: string; model: string }> = {
  'OpenAI 兼容': { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1' },
  'Anthropic 原生': { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-20250514' },
  '本地服务': { baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:14b' },
}

function DesktopAutoStartCard() {
  const { pushToast } = useToast()
  const bridge = getDesktopBridge()
  const [autoStart, setAutoStart] = useState<XuanshuDesktopAutoStart | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!bridge) return
    let active = true
    const refresh = () => {
      bridge
        .getAutoStart()
        .then((res) => {
          if (active) setAutoStart(res)
        })
        .catch((err) => {
          if (!active) return
          setAutoStart({
            supported: false,
            enabled: false,
            reason: err instanceof Error ? err.message : String(err),
          })
        })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => {
      active = false
      window.removeEventListener('focus', refresh)
    }
  }, [bridge])

  if (!bridge) {
    return (
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[14px] font-semibold">开机自启动</span>
            <Badge tone="neutral">桌面壳专用</Badge>
          </div>
          <p className="mt-1 text-[12.5px] text-[var(--xs-text-secondary)]">
            桌面壳安装后可启用（当前为普通浏览器模式）。
          </p>
        </div>
        <span className="text-[12px] text-[var(--xs-text-tertiary)]">不可用</span>
      </Card>
    )
  }

  const supported = autoStart?.supported ?? false
  const checked = autoStart?.enabled ?? false

  return (
    <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-[14px] font-semibold">开机自启动</span>
          {autoStart?.outOfSync && <Badge tone="warning">状态已变更</Badge>}
        </div>
        <p className="mt-1 text-[12.5px] text-[var(--xs-text-secondary)]">
          {autoStart === null
            ? '正在读取系统登录项状态…'
            : supported
              ? '登录系统后自动在后台启动玄枢并驻留系统托盘。'
              : (autoStart.reason || '当前桌面环境不支持开机自启动。')}
        </p>
      </div>
      <label className={cn('inline-flex items-center gap-2 text-[12.5px]', supported && !saving ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed')}>
        <input
          type="checkbox"
          checked={checked}
          disabled={!supported || saving}
          onChange={(e) => {
            const next = e.target.checked
            setSaving(true)
            bridge
              .setAutoStart(next)
              .then((res) => {
                setAutoStart(res)
                if (res.error) {
                  pushToast({ tone: 'danger', title: '更新开机自启动失败', description: res.error })
                } else {
                  pushToast({ tone: 'success', title: res.enabled ? '已开启开机自启动' : '已关闭开机自启动' })
                }
              })
              .catch((err) => {
                pushToast({ tone: 'danger', title: '更新开机自启动失败', description: err instanceof Error ? err.message : String(err) })
              })
              .finally(() => setSaving(false))
          }}
          className="accent-[var(--xs-brand)]"
        />
        {checked ? '已启用' : '未启用'}
      </label>
    </Card>
  )
}

function HorosaToolsSummaryCard({
  verdict,
  refreshToken,
}: {
  verdict?: string
  refreshToken: string
}) {
  const [info, setInfo] = useState<HorosaToolsInfo | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setErr(null)
    try {
      const res = await api.getHorosaTools()
      setInfo(res)
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
  }, [verdict, refreshToken])

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[15px] font-semibold">可用技法动态发现</span>
            {info?.connected ? (
              <Badge tone="success">
                已发现 {info.totalCount} 项 · 只读放行 {info.readOnlyCount} 项
              </Badge>
            ) : (
              <Badge tone="warning">{loading ? '正在拉取…' : '底座未连接'}</Badge>
            )}
            {info?.version && <Badge tone="baseplate">v{info.version.replace(/^v/i, '')}</Badge>}
            {info && info.blockedCount > 0 && (
              <Badge tone="neutral">已拦截 {info.blockedCount} 项写/管理类</Badge>
            )}
          </div>
          <p className="text-[12.5px] text-[var(--xs-text-secondary)]">
            实时通过本地 MCP <code className="font-mono text-[11.5px]">tools/list</code> 发现，不写死技法总数。
            采用「<strong>少数常驻 + 全量按需调用</strong>」：默认仅挂载最多 {info?.pinnedMax ?? 4} 项常驻只读技法与目录检索工具，其余技法在问事时按问题与检索结果动态加载（单轮上限 {info?.maxCallsPerTurn ?? 4} 次，单次超时 {Math.round((info?.timeoutMs ?? 20_000) / 1000)}s）。
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={loading} onClick={load}>
          <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          刷新技法清单
        </Button>
      </div>

      {err && (
        <Banner tone="danger" title="拉取技法清单失败">
          {err}
        </Banner>
      )}

      {!err && info && !info.connected && (
        <Banner tone="warning" title="底座尚未启动，已安全降级">
          {info.detail} 启动底座后点击「刷新技法清单」即可查看实时技法分类摘要；未启动时问事与界面均不受影响，也不会编造排盘结果。
        </Banner>
      )}

      {info && info.connected && info.categories.length > 0 && (
        <div className="space-y-3 pt-2 border-t border-[var(--xs-border)]">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {info.categories.map((cat) => (
              <div key={cat.key} className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-[var(--xs-text-primary)] truncate">{cat.label}</span>
                  <span className="tabular-nums text-[12px] text-[var(--xs-text-secondary)] shrink-0">{cat.count} 项</span>
                </div>
                <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">
                  只读放行 {cat.readOnlyCount} 项{cat.blockedCount > 0 ? ` · 拦截 ${cat.blockedCount} 项` : ''}
                </div>
                {cat.sampleNames.length > 0 && (
                  <div className="font-mono text-[10.5px] text-[var(--xs-text-muted)] truncate">
                    {cat.sampleNames.join(', ')}
                  </div>
                )}
              </div>
            ))}
          </div>

          {info.pinnedNames.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--xs-text-secondary)]">
              <span className="text-[var(--xs-text-tertiary)]">常驻只读技法：</span>
              {info.pinnedNames.map((name) => (
                <Badge key={name} tone="brand">
                  <span className="font-mono text-[11px]">{name}</span>
                </Badge>
              ))}
              <Badge tone="neutral">
                <span className="font-mono text-[11px]">{info.searchToolName}</span>
              </Badge>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function ProviderCard({
  prov,
  onSave,
  onSetDefault,
  onProbe,
  onDelete,
}: {
  prov: ModelProvider
  onSave: (patch: Partial<ModelProvider> & { apiKey?: string; clearKey?: boolean }) => Promise<void>
  onSetDefault: (id: string) => Promise<void>
  onProbe: (id: string) => Promise<{ ok: boolean; detail: string }>
  onDelete: (id: string) => Promise<void>
}) {
  const { pushToast } = useToast()
  const presets = prov.presetModels ?? []
  const isPresetModel = presets.includes(prov.model)
  const [keyDraft, setKeyDraft] = useState('')
  const [editingKey, setEditingKey] = useState(false)
  const [customModelMode, setCustomModelMode] = useState(presets.length > 0 && !isPresetModel)
  const [modelDraft, setModelDraft] = useState(prov.model)
  const [saving, setSaving] = useState(false)
  const [probing, setProbing] = useState(false)

  const ready = prov.keyConfigured || prov.protocol === '本地服务'
  const showKeyForm = !ready || editingKey

  const handleSaveKey = async () => {
    const trimmed = keyDraft.trim()
    if (!trimmed) {
      pushToast({ tone: 'warning', title: '请输入 API 密钥' })
      return
    }
    setSaving(true)
    try {
      await onSave({
        id: prov.id,
        model: (modelDraft || prov.model).trim() || prov.model,
        apiKey: trimmed,
      })
      setKeyDraft('')
      setEditingKey(false)
      pushToast({ tone: 'success', title: `已保存「${prov.name}」密钥`, description: '密钥已写入独立凭据区，不会回显明文。' })
    } catch (err) {
      pushToast({ tone: 'danger', title: '保存失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const handleModelChange = async (nextModel: string) => {
    const clean = nextModel.trim()
    if (!clean || clean === prov.model) return
    setSaving(true)
    try {
      await onSave({ id: prov.id, model: clean })
      pushToast({ tone: 'success', title: `已切换「${prov.name}」模型`, description: clean })
    } catch (err) {
      pushToast({ tone: 'danger', title: '切换模型失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="p-4 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[15px] font-semibold break-words">{prov.name}</span>
            {prov.isDefault && ready && <Badge tone="brand">默认模型</Badge>}
            {prov.builtin ? (
              <Badge tone="neutral">内置模板</Badge>
            ) : (
              <Badge tone="neutral">{prov.protocol}</Badge>
            )}
            <Badge tone={ready ? 'success' : 'warning'}>
              {prov.protocol === '本地服务' && !prov.keyConfigured
                ? '本地免密钥'
                : prov.keyConfigured
                  ? `已配置 · ${prov.keyMask}`
                  : '待填密钥'}
            </Badge>
          </div>
          {prov.description && (
            <div className="text-[12.5px] text-[var(--xs-text-secondary)]">{prov.description}</div>
          )}
          <div className="font-mono text-[12px] text-[var(--xs-text-tertiary)] truncate" title={prov.baseUrl}>
            {prov.baseUrl}
          </div>
        </div>
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
          <label className="mr-1 inline-flex items-center gap-1.5 text-[12px] text-[var(--xs-text-secondary)] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={prov.enabled}
              disabled={saving}
              onChange={async (e) => {
                setSaving(true)
                try {
                  await onSave({ id: prov.id, enabled: e.target.checked })
                  pushToast({
                    tone: 'info',
                    title: e.target.checked ? `已启用「${prov.name}」` : `已停用「${prov.name}」`,
                  })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '切换状态失败', description: err instanceof Error ? err.message : String(err) })
                } finally {
                  setSaving(false)
                }
              }}
              className="accent-[var(--xs-brand)]"
            />
            启用
          </label>
          {ready && !prov.isDefault && (
            <Button
              variant="ghost"
              size="xs"
              onClick={async () => {
                try {
                  await onSetDefault(prov.id)
                  pushToast({ tone: 'success', title: `已将「${prov.name}」设为默认模型` })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '设置默认失败', description: err instanceof Error ? err.message : String(err) })
                }
              }}
            >
              设为默认
            </Button>
          )}
          {prov.keyConfigured && (
            <Button variant="ghost" size="xs" onClick={() => setEditingKey((v) => !v)}>
              {editingKey ? '取消换密' : '更换密钥'}
            </Button>
          )}
          <Button
            variant="outline"
            size="xs"
            disabled={probing || !ready}
            onClick={async () => {
              setProbing(true)
              try {
                const res = await onProbe(prov.id)
                pushToast({
                  tone: res.ok ? 'success' : 'danger',
                  title: res.ok ? `「${prov.name}」连通正常` : `「${prov.name}」探测失败`,
                  description: res.detail,
                })
              } catch (err) {
                pushToast({ tone: 'danger', title: '探测出错', description: err instanceof Error ? err.message : String(err) })
              } finally {
                setProbing(false)
              }
            }}
          >
            <RefreshCw className={cn('h-3 w-3', probing && 'animate-spin')} />
            一键探测
          </Button>
          {!prov.builtin && (
            <Button
              variant="ghost"
              size="xs"
              title="删除自定义提供商"
              onClick={async () => {
                try {
                  await onDelete(prov.id)
                  pushToast({ tone: 'success', title: `已删除「${prov.name}」` })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '删除失败', description: err instanceof Error ? err.message : String(err) })
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5 text-[var(--xs-danger-fg)]" />
            </Button>
          )}
        </div>
      </div>

      {/* 模型选择与密钥直填区 */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 pt-2.5 border-t border-[var(--xs-border)]">
        <div className="flex items-center gap-2 min-w-0 sm:w-[196px] lg:w-[216px] shrink-0">
          <span className="text-[12px] text-[var(--xs-text-tertiary)] shrink-0">模型</span>
          {presets.length > 0 && !customModelMode ? (
            <select
              value={isPresetModel ? prov.model : CUSTOM_MODEL_OPTION}
              disabled={saving}
              onChange={(e) => {
                const val = e.target.value
                if (val === CUSTOM_MODEL_OPTION) {
                  setCustomModelMode(true)
                  setModelDraft(prov.model)
                  return
                }
                setModelDraft(val)
                handleModelChange(val)
              }}
              className="h-8 flex-1 min-w-0 rounded-[9px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2.5 font-mono text-[12px] text-[var(--xs-text-primary)] focus:border-[var(--xs-brand)]"
            >
              {presets.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
              <option value={CUSTOM_MODEL_OPTION}>自定义模型…</option>
            </select>
          ) : (
            <div className="flex flex-1 min-w-0 items-center gap-1.5">
              <Input
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                onBlur={() => handleModelChange(modelDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleModelChange(modelDraft)
                }}
                placeholder="输入模型 ID"
                className="h-8 font-mono text-[12px]"
              />
              {presets.length > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setCustomModelMode(false)
                    setModelDraft(presets[0])
                    handleModelChange(presets[0])
                  }}
                >
                  预设
                </Button>
              )}
            </div>
          )}
        </div>

        {showKeyForm ? (
          <div className="flex flex-1 min-w-0 items-center gap-2">
            <Input
              type="password"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveKey()
              }}
              placeholder={prov.keyHint || '粘贴 API 密钥后回车保存'}
              className="h-8 flex-1 min-w-0 text-[12.5px]"
            />
            <Button variant="primary" size="xs" disabled={saving || !keyDraft.trim()} onClick={handleSaveKey}>
              {saving ? '保存中…' : '保存密钥'}
            </Button>
            {prov.keyConfigured && (
              <Button
                variant="ghost"
                size="xs"
                disabled={saving}
                onClick={async () => {
                  setSaving(true)
                  try {
                    await onSave({ id: prov.id, clearKey: true })
                    setEditingKey(false)
                    pushToast({ tone: 'info', title: `已清空「${prov.name}」密钥` })
                  } catch (err) {
                    pushToast({ tone: 'danger', title: '清空失败', description: err instanceof Error ? err.message : String(err) })
                  } finally {
                    setSaving(false)
                  }
                }}
              >
                清空
              </Button>
            )}
          </div>
        ) : (
          <div className="flex-1 text-[12px] text-[var(--xs-text-tertiary)] sm:text-right">
            密钥已安全隔离保存，改模型即时生效
          </div>
        )}
      </div>

      {prov.lastProbe && (
        <div
          className={cn(
            'rounded-[10px] border px-3 py-2 text-[12.5px] flex items-center justify-between gap-2',
            prov.lastProbe.ok
              ? 'bg-[var(--xs-success-bg)]/70 border-[var(--xs-success-border)] text-[var(--xs-success-fg)]'
              : 'bg-[var(--xs-danger-bg)]/70 border-[var(--xs-danger-border)] text-[var(--xs-danger-fg)]',
          )}
        >
          <span className="truncate">
            {prov.lastProbe.detail}
            {prov.lastProbe.latencyMs ? `（${prov.lastProbe.latencyMs}ms）` : ''}
          </span>
          <span className="opacity-80 shrink-0">{formatLocalTime(prov.lastProbe.at)}</span>
        </div>
      )}
    </Card>
  )
}

/**
 * SLOT(T02/T03/T07/T11/T12): 设置六子页（AI 模型 / 定时与通知 / 玄学底座 / 扫描目录 / 数据与备份 / 外观）。
 */
export function SettingsPage({ dataDir }: { dataDir?: string }) {
  const { pathname, navigate } = useRouter()
  const { preference, resolved, setPreference, visualStyle, setVisualStyle } = useTheme()
  const { pushToast } = useToast()
  const {
    providers,
    notifyChannel,
    setDefaultProvider,
    saveProvider,
    deleteProvider,
    probeProvider,
    schedules,
    updateSchedule,
    scanDirs,
    addScanDir,
    removeScanDir,
    triggerScan,
    horosaStatus,
    refreshHorosaStatus,
    startHorosa,
    dataOverview,
    refreshDataOverview,
    excludeRules,
    setExcludeRules,
    saveExcludeRules,
  } = useAppStore()

  const activeTab = tabFromPath(pathname)

  const [addModelOpen, setAddModelOpen] = useState(false)
  const [newProvName, setNewProvName] = useState('')
  const [newProvProtocol, setNewProvProtocol] = useState<ModelProvider['protocol']>('OpenAI 兼容')
  const [newProvUrl, setNewProvUrl] = useState(PROTOCOL_DEFAULTS['OpenAI 兼容'].baseUrl)
  const [newProvModel, setNewProvModel] = useState(PROTOCOL_DEFAULTS['OpenAI 兼容'].model)
  const [newProvKey, setNewProvKey] = useState('')
  const [addingModel, setAddingModel] = useState(false)

  const [backupModalOpen, setBackupModalOpen] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [backupDir, setBackupDir] = useState('E:\\Backups\\XuanShu')
  const [scanning, setScanning] = useState(false)
  const [savingExclude, setSavingExclude] = useState(false)
  const [newScanPath, setNewScanPath] = useState('')

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* 左侧子导航 */}
      <aside className="flex w-[164px] xl:w-[208px] shrink-0 flex-col border-r border-[var(--xs-border)] bg-[var(--xs-bg-sidebar)]/55 p-2.5 xl:p-3">
        <div className="px-2.5 pt-2 pb-3 text-[15px] font-semibold text-[var(--xs-text-primary)]">
          设置
        </div>
        <nav aria-label="设置导航" className="space-y-1">
          {SETTINGS_NAV.map((item) => {
            const Icon = item.icon
            const active = item.id === activeTab
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => navigate(`/settings/${item.id}`)}
                className={cn(
                  'flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2 text-[13.5px] transition-all cursor-pointer',
                  active
                    ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] font-medium shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                    : 'text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)] border border-transparent',
                )}
              >
                <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-[var(--xs-brand)]' : 'text-[var(--xs-text-tertiary)]')} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>
      </aside>

      {/* 右侧设置内容 */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[780px] px-6 py-8 lg:px-10 space-y-6">
          {/* ─── 1. AI 模型 ─── */}
          {activeTab === 'models' && (
            <>
              <header className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="font-serif-xs text-[24px] font-semibold">AI 模型</h1>
                  <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                    已内置 DeepSeek、OpenAI 与 OpenCode Go 三个常用模板，填入密钥即可直接开聊；密钥保存在独立凭据区，永不回显明文、不进备份。
                  </p>
                </div>
                <Button variant="outline" size="sm" className="shrink-0" onClick={() => setAddModelOpen(true)}>
                  <Plus className="h-4 w-4" />
                  添加自定义
                </Button>
              </header>

              <div className="space-y-3">
                {providers.map((prov) => (
                  <ProviderCard
                    key={`${prov.id}-${prov.model}-${prov.keyConfigured ? '1' : '0'}`}
                    prov={prov}
                    onSave={saveProvider}
                    onSetDefault={setDefaultProvider}
                    onProbe={probeProvider}
                    onDelete={deleteProvider}
                  />
                ))}
              </div>
            </>
          )}

          {/* ─── 2. 定时与通知 ─── */}
          {activeTab === 'schedules' && (
            <>
              <header className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="font-serif-xs text-[24px] font-semibold">定时与通知</h1>
                  <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                    错过计划时刻后，下次启动会自动补发并显式标注「补」。当前通知通道：
                    <strong className="ml-1 text-[var(--xs-text-primary)]">
                      {notifyChannel === 'desktop-loopback'
                        ? '桌面壳系统通知'
                        : notifyChannel === 'os-native'
                          ? '系统原生通知'
                          : '未启用'}
                    </strong>
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      const res = await api.testNotify()
                      pushToast({
                        tone: res.delivered ? 'success' : 'warning',
                        title: res.delivered ? '已发送测试通知' : '测试通知未送达',
                        description: res.delivered
                          ? `通道：${res.channel === 'desktop-loopback' ? '桌面壳回环端点' : '系统原生通知'}`
                          : (res.reason || '请检查系统通知权限或桌面壳连接。'),
                      })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '发送失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                >
                  <Bell className="h-3.5 w-3.5" />
                  发送测试通知
                </Button>
              </header>
              <div className="space-y-3.5">
                <DesktopAutoStartCard />
                {schedules.map((sch) => (
                  <Card key={sch.id} className="p-4 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-[15px] font-semibold">{sch.name}</span>
                          <Badge tone={sch.lastStatus === 'error' ? 'danger' : sch.lastStatus === 'catchup' ? 'warning' : sch.lastStatus === 'idle' ? 'neutral' : 'success'}>
                            {sch.lastRunLabel}
                          </Badge>
                        </div>
                        <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">{sch.desc}</p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={sch.enabled}
                          onChange={(e) => {
                            updateSchedule(sch.id, { enabled: e.target.checked }).catch((err) =>
                              pushToast({ tone: 'danger', title: '更新定时失败', description: err instanceof Error ? err.message : String(err) }),
                            )
                          }}
                          className="accent-[var(--xs-brand)]"
                        />
                        启用
                      </label>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--xs-border)] text-[13px]">
                      <div>
                        <label className="mb-1 block text-[11.5px] text-[var(--xs-text-tertiary)]">每日时刻</label>
                        <Input
                          key={`${sch.id}-time-${sch.time}`}
                          type="time"
                          defaultValue={sch.time}
                          onBlur={(e) => {
                            const val = e.target.value.trim()
                            if (val && val !== sch.time) {
                              updateSchedule(sch.id, { time: val }).catch((err) =>
                                pushToast({ tone: 'danger', title: '时刻保存失败', description: err instanceof Error ? err.message : String(err) }),
                              )
                            }
                          }}
                          onChange={(e) => {
                            const val = e.target.value.trim()
                            if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val) && val !== sch.time) {
                              updateSchedule(sch.id, { time: val }).catch((err) =>
                                pushToast({ tone: 'danger', title: '时刻保存失败', description: err instanceof Error ? err.message : String(err) }),
                              )
                            }
                          }}
                          className="h-8"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[11.5px] text-[var(--xs-text-tertiary)]">时区</label>
                        <Input
                          key={`${sch.id}-tz-${sch.timezone}`}
                          defaultValue={sch.timezone}
                          onBlur={(e) => {
                            const val = e.target.value.trim()
                            if (val && val !== sch.timezone) {
                              updateSchedule(sch.id, { timezone: val }).catch((err) =>
                                pushToast({ tone: 'danger', title: '时区保存失败', description: err instanceof Error ? err.message : String(err) }),
                              )
                            }
                          }}
                          className="h-8 font-mono text-[12px]"
                        />
                      </div>
                      <div className="flex flex-col justify-end gap-1.5">
                        <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sch.notifyEnabled}
                            onChange={(e) => {
                              updateSchedule(sch.id, { notifyEnabled: e.target.checked }).catch((err) =>
                                pushToast({ tone: 'danger', title: '更新失败', description: err instanceof Error ? err.message : String(err) }),
                              )
                            }}
                            className="accent-[var(--xs-brand)]"
                          />
                          桌面通知提醒
                        </label>
                        {(sch.id === 'sch-rikke' || sch.id === 'sch-digao') && (
                          <label className="inline-flex items-center gap-2 text-[12.5px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={sch.aiEnabled}
                              onChange={(e) => {
                                updateSchedule(sch.id, { aiEnabled: e.target.checked }).catch((err) =>
                                  pushToast({ tone: 'danger', title: '更新失败', description: err instanceof Error ? err.message : String(err) }),
                                )
                              }}
                              className="accent-[var(--xs-brand)]"
                            />
                            {sch.id === 'sch-digao' ? '启用 AI 摘要提炼' : '启用 AI 提示段'}
                          </label>
                        )}
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            </>
          )}

          {/* ─── 3. 玄学底座 ─── */}
          {activeTab === 'horosa' && (
            <>
              <header>
                <h1 className="font-serif-xs text-[24px] font-semibold">玄学底座</h1>
                <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                  始终在本地回环运行，由玄枢托管生命周期；不可关闭，不会拖垮应用界面。
                </p>
              </header>
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[16px] font-semibold">horosa-skill</span>
                      {horosaStatus?.installed?.version && (
                        <Badge tone="success">本机已装 v{horosaStatus.installed.version}</Badge>
                      )}
                      <Badge tone="baseplate">目标版本 {horosaStatus?.targetVersion ?? 'v0.57.0'}</Badge>
                      <Badge tone={horosaStatus?.verdict === 'horosa-ready' ? 'success' : 'warning'}>
                        {horosaStatus?.verdict === 'horosa-ready'
                          ? '回环就绪'
                          : horosaStatus?.verdict === 'occupied-foreign'
                            ? '端口被占用'
                            : '未启动（空闲）'}
                      </Badge>
                    </div>
                    <div className="font-mono text-[12px] text-[var(--xs-text-tertiary)]">
                      {horosaStatus?.url ?? 'http://127.0.0.1:8765/mcp'} · {horosaStatus?.detail ?? '点击右侧探测'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {horosaStatus?.verdict !== 'horosa-ready' && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={async () => {
                          pushToast({ tone: 'info', title: '正在启动玄学底座…', description: '首次启动可能需要 10–30 秒。' })
                          try {
                            const res = await startHorosa()
                            pushToast({
                              tone: res?.ok ? 'success' : 'danger',
                              title: res?.ok ? '玄学底座已就绪' : '启动底座失败',
                              description: res?.detail,
                            })
                          } catch (err) {
                            pushToast({ tone: 'danger', title: '启动底座出错', description: err instanceof Error ? err.message : String(err) })
                          }
                        }}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        启动底座
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        await refreshHorosaStatus()
                        pushToast({ tone: 'info', title: '已重新探测玄学底座' })
                      }}
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      重新探测
                    </Button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[var(--xs-border)] text-[13px]">
                  <div className="rounded-[10px] bg-[var(--xs-bg-subtle)] p-3">
                    <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">安全边界</div>
                    <div className="mt-1 font-medium flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-[var(--xs-success-fg)]" />
                      仅限本机回环访问，不暴露局域网
                    </div>
                  </div>
                  <div className="rounded-[10px] bg-[var(--xs-bg-subtle)] p-3">
                    <div className="text-[11.5px] text-[var(--xs-text-tertiary)]">制品校验</div>
                    <div className="mt-1 font-medium">同版运行时配套 · 安装包完整性校验</div>
                  </div>
                </div>

                <Banner tone="info" title="参考口径">
                  排盘与交互口径对齐星阙最新桌面规范（v3.17.0），玄枢独立实现，不依赖其他桌面工具。
                </Banner>
              </Card>
              <HorosaToolsSummaryCard
                verdict={horosaStatus?.verdict}
                refreshToken={`${horosaStatus?.verdict ?? ''}:${horosaStatus?.detail ?? ''}:${horosaStatus?.installed?.version ?? ''}`}
              />
            </>
          )}

          {/* ─── 4. 扫描目录 ─── */}
          {activeTab === 'scan' && (
            <>
              <header className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="font-serif-xs text-[24px] font-semibold">扫描目录</h1>
                  <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                    登记外部工作区目录后，自动提炼项目概要进「事记」与「底稿」，不读代码正文。
                  </p>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  className="shrink-0"
                  disabled={scanning}
                  onClick={async () => {
                    setScanning(true)
                    try {
                      const count = await triggerScan()
                      pushToast({ tone: 'success', title: '扫描完成', description: `已更新 ${count} 个项目的事记活动区间。` })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '扫描失败', description: err instanceof Error ? err.message : String(err) })
                    } finally {
                      setScanning(false)
                    }
                  }}
                >
                  <RefreshCw className={cn('h-3.5 w-3.5', scanning && 'animate-spin')} />
                  {scanning ? '扫描中…' : '立即扫描'}
                </Button>
              </header>

              <div className="flex gap-2">
                <Input
                  value={newScanPath}
                  onChange={(e) => setNewScanPath(e.target.value)}
                  placeholder="粘贴本地工作区目录路径，如 E:\my-projects"
                  className="font-mono text-[13px]"
                />
                <Button
                  variant="outline"
                  size="md"
                  onClick={async () => {
                    const p = newScanPath.trim()
                    if (!p) {
                      pushToast({ tone: 'warning', title: '请输入有效的本地目录路径' })
                      return
                    }
                    try {
                      await addScanDir(p.split(/[\\/]/).filter(Boolean).pop() || '新建目录', p)
                      setNewScanPath('')
                      pushToast({ tone: 'success', title: '已加入扫描目录' })
                    } catch (err) {
                      pushToast({ tone: 'danger', title: '添加目录失败', description: err instanceof Error ? err.message : String(err) })
                    }
                  }}
                >
                  <Plus className="h-4 w-4" />
                  添加
                </Button>
              </div>

              <div className="space-y-2.5">
                {scanDirs.map((dir) => (
                  <Card key={dir.id} className="p-4 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[14.5px]">{dir.name}</span>
                        <Badge tone={dir.status === 'ready' ? 'success' : 'warning'}>
                          {dir.status === 'ready' ? `${dir.projectCount} 个项目` : '目录离线（事记保持冻结）'}
                        </Badge>
                      </div>
                      <div className="mt-0.5 font-mono text-[12px] text-[var(--xs-text-tertiary)] truncate">{dir.path}</div>
                      <div className="mt-1 text-[11.5px] text-[var(--xs-text-muted)]">最近扫描：{formatLocalTime(dir.lastScannedAt)}</div>
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      aria-label={`移除扫描目录 ${dir.name}`}
                      onClick={async () => {
                        try {
                          await removeScanDir(dir.id)
                          pushToast({ tone: 'info', title: `已移除扫描目录「${dir.name}」`, description: '已有事记已保留并标为冻结。' })
                        } catch (err) {
                          pushToast({ tone: 'danger', title: '移除目录失败', description: err instanceof Error ? err.message : String(err) })
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-[var(--xs-danger-fg)]" />
                    </Button>
                  </Card>
                ))}
              </div>

              <Card className="p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[13px] font-medium">排除规则（每行一条）</label>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={savingExclude}
                    onClick={async () => {
                      setSavingExclude(true)
                      try {
                        await saveExcludeRules(excludeRules)
                        pushToast({ tone: 'success', title: '已保存排除规则' })
                      } catch (err) {
                        pushToast({ tone: 'danger', title: '保存失败', description: err instanceof Error ? err.message : String(err) })
                      } finally {
                        setSavingExclude(false)
                      }
                    }}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {savingExclude ? '保存中…' : '保存排除规则'}
                  </Button>
                </div>
                <Textarea
                  rows={4}
                  value={excludeRules}
                  onChange={(e) => setExcludeRules(e.target.value)}
                  className="font-mono text-[12.5px]"
                />
              </Card>
            </>
          )}

          {/* ─── 5. 数据与备份 ─── */}
          {activeTab === 'data' && (
            <>
              <header className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <h1 className="font-serif-xs text-[24px] font-semibold">数据与备份</h1>
                  <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                    一切数据都在你本机，随时可整体备份带走。
                  </p>
                </div>
                <Button variant="primary" size="sm" className="shrink-0" onClick={() => setBackupModalOpen(true)}>
                  <HardDrive className="h-4 w-4" />
                  一键备份
                </Button>
              </header>

              <Banner tone="info" title="独立数据目录（与其他桌面工具零交集）">
                当前数据位于 <code className="font-mono">{dataDir || '~/.xuanshu/xuanshu'}</code>，绝不读写其他桌面工具的数据目录。备份清单自动排除 API 密钥与缓存。
              </Banner>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(dataOverview?.categories ?? []).map((cat) => (
                  <Card key={cat.name} className="p-4 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[14px] font-semibold text-[var(--xs-text-primary)]">{cat.name}</div>
                      <div className="mt-0.5 text-[12px] text-[var(--xs-text-tertiary)]">{cat.note}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[14.5px] font-semibold tabular-nums text-[var(--xs-brand)]">{cat.sizeLabel}</div>
                      <div className="text-[11px] text-[var(--xs-text-tertiary)]">{cat.countLabel}</div>
                    </div>
                  </Card>
                ))}
              </div>
            </>
          )}

          {/* ─── 6. 外观 ─── */}
          {activeTab === 'appearance' && (
            <>
              <header>
                <h1 className="font-serif-xs text-[24px] font-semibold">外观</h1>
                <p className="mt-1 text-[13px] text-[var(--xs-text-secondary)]">
                  双视觉风格并存（星穹五行 / 素雅笺纸），均支持浅色、深色与跟随系统。
                </p>
              </header>

              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[14px] font-semibold">视觉风格</div>
                  <Badge tone="brand">
                    当前：{visualStyle === 'astral' ? (resolved === 'dark' ? '星穹五行 · 星穹夜仪' : '星穹五行 · 晨玉晴岚') : (resolved === 'dark' ? '素雅笺纸 · 墨玉深色' : '素雅笺纸 · 宣纸浅色')}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {([
                    {
                      id: 'astral',
                      label: '星穹五行（动漫器物光影）',
                      desc: '微切角玉金边饰、交互式五行灵脉星图、灵签命柱、流光能量槽、昼夜舞台与轻量光尘粒子。',
                    },
                    {
                      id: 'paper',
                      label: '素雅笺纸（现代东方编辑）',
                      desc: '宣纸浅色与松烟墨深色、1px 精密结构、零常驻粒子与零发光特效，极致安静耐看。',
                    },
                  ] as Array<{ id: VisualStyle; label: string; desc: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={visualStyle === opt.id}
                      onClick={() => setVisualStyle(opt.id)}
                      className={cn(
                        'rounded-[12px] border p-4 text-left transition-all cursor-pointer',
                        visualStyle === opt.id
                          ? 'border-[var(--xs-brand)] bg-[var(--xs-brand-soft)]/60'
                          : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] hover:bg-[var(--xs-bg-hover)]',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[14px] font-semibold">{opt.label}</span>
                        {visualStyle === opt.id && <Check className="h-4 w-4 shrink-0 text-[var(--xs-brand)]" />}
                      </div>
                      <div className="mt-1.5 text-[12px] leading-relaxed text-[var(--xs-text-tertiary)]">{opt.desc}</div>
                    </button>
                  ))}
                </div>
                <p className="text-[11.5px] text-[var(--xs-text-tertiary)]">
                  问事正文、谱与底稿始终保持安静高对比阅读面；开启系统「减少动态效果」时，全部轨道动画与粒子自动静止为优雅静帧。
                </p>
              </Card>

              <Card className="p-5 space-y-4">
                <div className="text-[14px] font-semibold">主题模式</div>
                <div className="grid grid-cols-3 gap-3">
                  {([
                    {
                      id: 'light',
                      label: visualStyle === 'astral' ? '晨玉晴岚（浅）' : '宣纸浅色',
                      desc: visualStyle === 'astral' ? '清透晴岚底面，玄靛与鎏金' : '暖白底面，玄青主色',
                    },
                    {
                      id: 'dark',
                      label: visualStyle === 'astral' ? '星穹夜仪（深）' : '墨玉深色',
                      desc: visualStyle === 'astral' ? '暮蓝星夜底面，鎏金主色' : '低对比炭黑，浅靛主色',
                    },
                    { id: 'system', label: '跟随系统', desc: '自动匹配操作系统偏好' },
                  ] as Array<{ id: ThemePreference; label: string; desc: string }>).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={preference === opt.id}
                      onClick={() => setPreference(opt.id)}
                      className={cn(
                        'rounded-[12px] border p-4 text-left transition-all cursor-pointer',
                        preference === opt.id
                          ? 'border-[var(--xs-brand)] bg-[var(--xs-brand-soft)]/60'
                          : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] hover:bg-[var(--xs-bg-hover)]',
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[14px] font-semibold">{opt.label}</span>
                        {preference === opt.id && <Check className="h-4 w-4 text-[var(--xs-brand)]" />}
                      </div>
                      <div className="mt-1 text-[12px] text-[var(--xs-text-tertiary)]">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      </div>

      {/* 添加自定义模型提供商弹窗 */}
      <Modal
        open={addModelOpen}
        onClose={() => setAddModelOpen(false)}
        title="添加自定义 AI 提供商"
        subtitle="用于接入第三方中转、Anthropic 原生接口或本机 Ollama 等服务。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setAddModelOpen(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              disabled={addingModel}
              onClick={async () => {
                setAddingModel(true)
                try {
                  await saveProvider({
                    name: newProvName.trim() || '自定义模型',
                    protocol: newProvProtocol,
                    baseUrl: newProvUrl.trim(),
                    model: newProvModel.trim(),
                    enabled: true,
                    apiKey: newProvKey.trim() || undefined,
                  })
                  setNewProvName('')
                  setNewProvKey('')
                  setAddModelOpen(false)
                  pushToast({ tone: 'success', title: '已添加自定义提供商' })
                } catch (err) {
                  pushToast({ tone: 'danger', title: '添加失败', description: err instanceof Error ? err.message : String(err) })
                } finally {
                  setAddingModel(false)
                }
              }}
            >
              {addingModel ? '保存中…' : '保存'}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">名称</label>
            <Input value={newProvName} onChange={(e) => setNewProvName(e.target.value)} placeholder="如：本机 Ollama" />
          </div>
          <div>
            <label className="mb-1 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">接口协议</label>
            <select
              value={newProvProtocol}
              onChange={(e) => {
                const next = e.target.value as ModelProvider['protocol']
                setNewProvProtocol(next)
                setNewProvUrl(PROTOCOL_DEFAULTS[next].baseUrl)
                setNewProvModel(PROTOCOL_DEFAULTS[next].model)
              }}
              className="h-9 w-full rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 text-[13px] text-[var(--xs-text-primary)] focus:border-[var(--xs-brand)]"
            >
              <option value="OpenAI 兼容">OpenAI 兼容</option>
              <option value="Anthropic 原生">Anthropic 原生</option>
              <option value="本地服务">本地服务（免密钥，如 Ollama）</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">接口地址</label>
            <Input value={newProvUrl} onChange={(e) => setNewProvUrl(e.target.value)} className="font-mono text-[13px]" />
          </div>
          <div>
            <label className="mb-1 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">模型名</label>
            <Input value={newProvModel} onChange={(e) => setNewProvModel(e.target.value)} className="font-mono text-[13px]" />
          </div>
          <div>
            <label className="mb-1 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">
              API 密钥（保存后永不回显明文{newProvProtocol === '本地服务' ? '，可留空' : ''}）
            </label>
            <Input type="password" value={newProvKey} onChange={(e) => setNewProvKey(e.target.value)} placeholder={newProvProtocol === '本地服务' ? '本地服务可留空' : 'sk-...'} />
          </div>
        </div>
      </Modal>

      {/* 一键备份弹窗 */}
      <Modal
        open={backupModalOpen}
        onClose={() => setBackupModalOpen(false)}
        title="一键备份我的数据"
        subtitle="生成包含 8 品类与逐文件校验清单的独立备份目录（自动排除密钥与缓存）。"
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setBackupModalOpen(false)}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              disabled={backingUp || !backupDir.trim()}
              onClick={async () => {
                if (backingUp || !backupDir.trim()) return
                setBackingUp(true)
                try {
                  const res = await api.backupData(backupDir.trim())
                  await refreshDataOverview()
                  setBackupModalOpen(false)
                  if (res.truncated) {
                    pushToast({
                      tone: 'warning',
                      title: '本地备份已截断（达到文件数上限）',
                      description: `已复制 ${res.copiedCount} 个文件至 ${res.backupRoot}，超出单次扫描上限的文件未纳入，请分批清理或检查目录体积。`,
                    })
                  } else {
                    pushToast({
                      tone: 'success',
                      title: '已完成本地备份',
                      description: `复制 ${res.copiedCount} 个文件至 ${res.backupRoot}（已排除密钥）`,
                    })
                  }
                } catch (err) {
                  pushToast({ tone: 'danger', title: '备份失败', description: err instanceof Error ? err.message : String(err) })
                } finally {
                  setBackingUp(false)
                }
              }}
            >
              {backingUp ? '正在备份…' : '开始备份'}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">目标备份目录</label>
            <Input value={backupDir} onChange={(e) => setBackupDir(e.target.value)} className="font-mono text-[13px]" />
          </div>
          <Banner tone="success" title="本次备份包含">
            谱、藏库登记表、底稿、事记、问事记录、索引库、已导出配方与八字快照（当前合计 {dataOverview?.totalLabel ?? '计算中'}），附带逐文件校验清单；自动排除 API 密钥与底座缓存。
          </Banner>
        </div>
      </Modal>
    </div>
  )
}
