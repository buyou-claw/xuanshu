import { useEffect, useState } from 'react'
import { FileText, FolderOpen, Lock, Plus, X } from 'lucide-react'
import { api } from '../../lib/api'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'
import { Badge, Banner, Button, Drawer, Input, Textarea } from '../ui/primitives'

/**
 * SLOT(T04): 藏库登记抽屉 —— 双通道「选择文件…」「选择文件夹…」+ 实时路径校验。
 */
export function CangRegisterDrawer() {
  const { cang, saveCang, overlays, setOverlays } = usePrototype()
  const { pushToast } = useToast()

  const editing = cang.find((c) => c.id === overlays.cangEditId) ?? null
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'file' | 'folder'>('file')
  const [pathValue, setPathValue] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [serverError, setServerError] = useState<string | null>(null)
  const [validating, setValidating] = useState(false)

  useEffect(() => {
    if (!overlays.cangDrawerOpen) return
    if (editing) {
      setName(editing.name)
      setKind(editing.kind)
      setPathValue(editing.path)
      setTags(editing.tags)
      setNote(editing.note ?? '')
    } else {
      setName('')
      setKind('file')
      setPathValue('')
      setTags([])
      setNote('')
    }
    setTagInput('')
    setServerError(null)
    setValidating(false)
  }, [overlays.cangDrawerOpen, editing])

  const close = () => setOverlays((prev) => ({ ...prev, cangDrawerOpen: false, cangEditId: null }))

  const pathTrimmed = pathValue.trim()
  const formatError =
    pathTrimmed === ''
      ? null
      : !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/.test(pathTrimmed) && !pathTrimmed.startsWith('/')
        ? '请填写完整的本地绝对路径（如 D:\\Books\\example.pdf 或 \\\\server\\share）。'
        : null

  useEffect(() => {
    if (!overlays.cangDrawerOpen || !pathTrimmed || formatError) {
      setServerError(null)
      setValidating(false)
      return
    }
    let cancelled = false
    setValidating(true)
    const timer = setTimeout(() => {
      api
        .validateCang(pathTrimmed)
        .then((res) => {
          if (cancelled) return
          if (!res.valid) {
            setServerError(res.reason || '该路径不可登记为藏库指针。')
          } else {
            setServerError(null)
            if (res.kind === 'folder' || res.kind === 'file') setKind(res.kind)
          }
        })
        .catch((err) => {
          if (cancelled) return
          setServerError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (!cancelled) setValidating(false)
        })
    }, 280)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [overlays.cangDrawerOpen, pathTrimmed, formatError])

  const pathError = formatError || serverError
  const canSubmit = pathTrimmed !== '' && !pathError && !validating && name.trim() !== ''

  const addTag = () => {
    const clean = tagInput.trim()
    if (!clean || tags.includes(clean)) {
      setTagInput('')
      return
    }
    setTags((prev) => [...prev, clean])
    setTagInput('')
  }

  return (
    <Drawer
      open={overlays.cangDrawerOpen}
      onClose={close}
      title={editing ? '编辑藏库指针' : '登记本地指针'}
      badge={<Badge tone="noai"><Lock className="h-3 w-3" />永不上 AI</Badge>}
      subtitle="只记录文件路径、签与跳转入口，不复制文件、不读取内容。"
      footer={
        <>
          <span className="text-[12px] text-[var(--xs-text-tertiary)]">原文件保留在你的磁盘原位</span>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={close}>取消</Button>
            <Button
              variant="primary"
              size="sm"
              disabled={!canSubmit}
              onClick={async () => {
                try {
                  await saveCang({
                    id: editing?.id ?? `cang-${Date.now()}`,
                    name: name.trim(),
                    kind,
                    path: pathTrimmed,
                    tags,
                    valid: true,
                    verifiedAt: '刚刚',
                    note: note.trim() || undefined,
                  })
                  pushToast({
                    tone: 'success',
                    title: editing ? '已更新登记' : '已登记至藏库',
                    description: `${name.trim()}（仅保存本地指针）`,
                  })
                  close()
                } catch (err) {
                  pushToast({
                    tone: 'danger',
                    title: '登记失败',
                    description: err instanceof Error ? err.message : String(err),
                  })
                }
              }}
            >
              {editing ? '保存更新' : '登记指针'}
            </Button>
          </div>
        </>
      }
    >
      <div className="space-y-4">
        <Banner tone="noai" title="隔离边界">
          玄枢不读取、不索引、不分析这里的任何文件内容。
        </Banner>

        {/* 双通道选择按钮 */}
        <div className="grid grid-cols-2 gap-2.5">
          <Button
            variant="outline"
            size="md"
            onClick={async () => {
              try {
                const res = await api.pickPath('file')
                if (res.ok && res.path) {
                  setKind('file')
                  setPathValue(res.path)
                  if (!name) setName(res.path.split(/[\\/]/).pop() || '')
                } else if (!res.cancelled && res.message) {
                  pushToast({ tone: 'warning', title: '无法唤起选择框', description: res.message })
                }
              } catch (err) {
                pushToast({ tone: 'warning', title: '选择失败', description: err instanceof Error ? err.message : String(err) })
              }
            }}
          >
            <FileText className="h-4 w-4" />
            选择文件…
          </Button>
          <Button
            variant="outline"
            size="md"
            onClick={async () => {
              try {
                const res = await api.pickPath('folder')
                if (res.ok && res.path) {
                  setKind('folder')
                  setPathValue(res.path)
                  if (!name) setName(res.path.split(/[\\/]/).filter(Boolean).pop() || '')
                } else if (!res.cancelled && res.message) {
                  pushToast({ tone: 'warning', title: '无法唤起选择框', description: res.message })
                }
              } catch (err) {
                pushToast({ tone: 'warning', title: '选择失败', description: err instanceof Error ? err.message : String(err) })
              }
            }}
          >
            <FolderOpen className="h-4 w-4" />
            选择文件夹…
          </Button>
        </div>

        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">
            本地路径（也可手动粘贴）
          </label>
          <Input
            value={pathValue}
            onChange={(e) => setPathValue(e.target.value)}
            placeholder="D:\Books\example.pdf"
            className="font-mono text-[13px]"
          />
          {validating && !formatError && (
            <p className="mt-1.5 text-[12px] text-[var(--xs-text-tertiary)]">正在校验本地路径与隔离边界…</p>
          )}
          {pathError && (
            <p className="mt-1.5 text-[12px] text-[var(--xs-danger-fg)]">{pathError}</p>
          )}
        </div>

        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">显示名称</label>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="给这份文件或文件夹起个好认的名字"
          />
        </div>

        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">签（用于筛选）</label>
          <div className="flex gap-2">
            <Input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  addTag()
                }
              }}
              placeholder="输入签名称后回车"
            />
            <Button variant="secondary" size="md" aria-label="添加签" onClick={addTag}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          {tags.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag} tone="noai">
                  <span>{tag}</span>
                  <button
                    type="button"
                    onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                    className="ml-0.5 hover:text-[var(--xs-danger-fg)] cursor-pointer"
                    aria-label={`移除签 ${tag}`}
                  >
                    <X className="h-3 w-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">个人备注（可选）</label>
          <Textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：保存在外接盘 B 区，仅自己翻阅"
          />
        </div>
      </div>
    </Drawer>
  )
}
