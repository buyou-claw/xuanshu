import { useEffect, useState } from 'react'
import { Check, MapPin, Minus, Plus, Search } from 'lucide-react'
import { api } from '../../lib/api'
import { FALLBACK_CITIES } from '../../data/cities'
import { usePrototype } from '../../store/prototype-store'
import { useToast } from '../ui/ToastProvider'
import { Banner, Button, Input, Modal, cn } from '../ui/primitives'

const TIME_ALG_OPTIONS: Array<{ code: number; label: string }> = [
  { code: 0, label: '真太阳时（经度 + 均时差校正）' },
  { code: 1, label: '钟表时（直接时间，不做校正）' },
]

function timeAlgCodeFromLabel(label?: string): number {
  const text = String(label || '')
  return text.includes('直接') || text.includes('钟表') ? 1 : 0
}

const RELATION_OPTIONS = ['本人', '伴侣', '家人', '朋友', '同事', '其他']

/**
 * SLOT(T03): 冷启动 / 新增 / 编辑八字录入向导（支持多人命盘档案、城市检索 / 手动经纬度 / 4 分钟微调 / 上游澄清闸）。
 */
export function BaziWizardModal() {
  const { bazi, setBaziEstablished, skipColdStart, overlays, setOverlays } = usePrototype()
  const { pushToast } = useToast()

  const isAddMode = Boolean(overlays.baziWizardIsNew)
  const isEditMode = Boolean(overlays.baziWizardPrefill && !isAddMode)

  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [profileLabel, setProfileLabel] = useState('本人')
  const [profileRelation, setProfileRelation] = useState('本人')
  const [gender, setGender] = useState<'男' | '女'>('男')
  const [birthDate, setBirthDate] = useState('1994-05-18')
  const [birthTime, setBirthTime] = useState('09:40')
  const [cities, setCities] = useState(FALLBACK_CITIES)
  const [cityQuery, setCityQuery] = useState('')
  const [selectedCity, setSelectedCity] = useState(FALLBACK_CITIES[0])
  const [manualCoord, setManualCoord] = useState(false)
  const [lon, setLon] = useState('120.1551')
  const [lat, setLat] = useState('30.2741')
  const [timeAlgCode, setTimeAlgCode] = useState<number>(0)
  const [clarificationMessage, setClarificationMessage] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!overlays.baziWizardOpen) return
    let cancelled = false
    setStep(1)
    setClarificationMessage(null)
    setSubmitting(false)
    if (overlays.baziWizardPrefill && !overlays.baziWizardIsNew) {
      setProfileLabel(bazi.label || '本人')
      setProfileRelation(bazi.relation || '本人')
      setGender(bazi.gender)
      setBirthDate(bazi.birthDate)
      setBirthTime(bazi.birthTime)
      const found = cities.find((c) => c.label === bazi.city)
      if (found) {
        setSelectedCity(found)
        setManualCoord(false)
      } else {
        setManualCoord(true)
        const fallbackCity = cities.find((c) => c.timezone === bazi.timezone) ?? cities[0]
        if (fallbackCity) setSelectedCity(fallbackCity)
      }
      setLon(String(bazi.longitude))
      setLat(String(bazi.latitude))
      setTimeAlgCode(timeAlgCodeFromLabel(bazi.timeAlg))
    } else {
      setProfileLabel(overlays.baziWizardIsNew ? '' : '本人')
      setProfileRelation(overlays.baziWizardIsNew ? '家人' : '本人')
      setGender('男')
      setBirthDate('1994-05-18')
      setBirthTime('09:40')
      setCityQuery('')
      setManualCoord(false)
      setSelectedCity(cities[0])
      setLon(String(cities[0].longitude))
      setLat(String(cities[0].latitude))
      setTimeAlgCode(0)
    }
    api.listCities()
      .then((res) => {
        if (cancelled || !Array.isArray(res?.cities) || res.cities.length === 0) return
        setCities(res.cities)
        if (overlays.baziWizardPrefill && !overlays.baziWizardIsNew) {
          const found = res.cities.find((c) => c.label === bazi.city)
          if (found) {
            setSelectedCity(found)
            setManualCoord(false)
          } else {
            const fallbackCity = res.cities.find((c) => c.timezone === bazi.timezone) ?? res.cities[0]
            if (fallbackCity) setSelectedCity(fallbackCity)
          }
        } else if (!cities.length) {
          setSelectedCity(res.cities[0])
        }
      })
      .catch(() => { /* fallback to built-in list */ })
    return () => { cancelled = true }
    // 仅在弹窗打开或切换模式时初始化，避免后台刷新 bazi 引用时打断用户步骤
  }, [overlays.baziWizardOpen, overlays.baziWizardPrefill, overlays.baziWizardIsNew])

  const close = () => setOverlays((prev) => ({ ...prev, baziWizardOpen: false, baziWizardIsNew: false }))

  const nudgeMinutes = (delta: number) => {
    const [hh, mm] = birthTime.split(':').map(Number)
    if (Number.isNaN(hh) || Number.isNaN(mm)) return
    const total = ((hh * 60 + mm + delta) % 1440 + 1440) % 1440
    const nextH = String(Math.floor(total / 60)).padStart(2, '0')
    const nextM = String(total % 60).padStart(2, '0')
    setBirthTime(`${nextH}:${nextM}`)
  }

  const filteredCities = cities.filter((c) =>
    cityQuery.trim() === '' ? true : c.label.includes(cityQuery.trim()),
  )

  const timeAlgLabel = TIME_ALG_OPTIONS.find((o) => o.code === timeAlgCode)?.label ?? TIME_ALG_OPTIONS[0].label

  const handleConfirm = async () => {
    const lonTrim = lon.trim()
    const latTrim = lat.trim()
    const parsedLon = manualCoord ? (lonTrim === '' ? Number.NaN : Number(lonTrim)) : Number(lon)
    const parsedLat = manualCoord ? (latTrim === '' ? Number.NaN : Number(latTrim)) : Number(lat)
    if (manualCoord && (!Number.isFinite(parsedLon) || parsedLon < -180 || parsedLon > 180 || !Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90)) {
      pushToast({ tone: 'warning', title: '请输入有效的经纬度坐标', description: '经度范围 -180~180，纬度范围 -90~90。' })
      return
    }
    const safeLon = Number.isFinite(parsedLon) ? parsedLon : selectedCity.longitude
    const safeLat = Number.isFinite(parsedLat) ? parsedLat : selectedCity.latitude
    const lonLabel = `${Math.abs(safeLon).toFixed(2)}°${safeLon >= 0 ? 'E' : 'W'}`
    const latLabel = `${Math.abs(safeLat).toFixed(2)}°${safeLat >= 0 ? 'N' : 'S'}`
    setSubmitting(true)
    setClarificationMessage(null)
    try {
      const res: any = await setBaziEstablished({
        profileId: isEditMode ? bazi.profileId : undefined,
        label: profileLabel.trim() || (isAddMode ? undefined : '本人'),
        relation: profileRelation,
        isNew: isAddMode,
        gender,
        birthDate,
        birthTime,
        city: manualCoord ? `自定义坐标 (${lonLabel}, ${latLabel})` : selectedCity.label,
        longitude: safeLon,
        latitude: safeLat,
        timezone: selectedCity.timezone,
        timeAlg: timeAlgLabel,
        timeAlgCode,
      })
      if (res?.clarification) {
        setClarificationMessage(res.message || '检测到时间或时区边界需要确认，本次未写入本地命盘文件。')
        pushToast({ tone: 'warning', title: '底座需要你确认口径', description: res.message })
        return
      }
      pushToast({
        tone: res?.horosaUsed ? 'success' : 'info',
        title: res?.horosaUsed ? '已立起先天底座' : '出生信息已保存',
        description: res?.message || '已更新命盘条与「档案 → 命盘」。',
      })
      close()
    } catch (err) {
      pushToast({ tone: 'danger', title: '保存失败', description: err instanceof Error ? err.message : String(err) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open={overlays.baziWizardOpen}
      onClose={close}
      widthClass="max-w-[560px]"
      title={isAddMode ? '新增命盘档案' : isEditMode ? '修改出生信息' : '立起你的先天底座'}
      subtitle={
        isAddMode
          ? '可为伴侣、家人或合作方单独建盘，并随时在「今日」与「档案 → 命盘」一键切换。'
          : isEditMode
            ? '可随时修正出生时刻、出生地点或时间口径；点击「确认更新」后才会重算命盘。'
            : '录入只负责记录原始钟表时与地点，真太阳时由玄学底座统一计算。'
      }
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          {isEditMode || isAddMode ? (
            <Button variant="ghost" size="sm" onClick={close}>
              取消
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                skipColdStart()
                close()
                pushToast({ tone: 'info', title: '已先跳过', description: '你仍可随时空手问事，或在「档案 → 命盘」补录。' })
              }}
            >
              先跳过，空手问事
            </Button>
          )}
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button variant="secondary" size="sm" onClick={() => setStep((s) => (s - 1) as 1 | 2)}>
                上一步
              </Button>
            )}
            {step < 3 ? (
              <Button variant="primary" size="sm" onClick={() => setStep((s) => (s + 1) as 2 | 3)}>
                下一步
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                disabled={submitting}
                onClick={handleConfirm}
              >
                <Check className="h-3.5 w-3.5" />
                {submitting ? '正在出盘…' : (isEditMode ? '确认更新' : isAddMode ? '保存并切换' : '确认立盘')}
              </Button>
            )}
          </div>
        </div>
      }
    >
      {/* 步骤指示 */}
      <div className="mb-5 flex items-center gap-2">
        {[
          { num: 1, label: '出生时刻' },
          { num: 2, label: '出生地点与时区' },
          { num: 3, label: '口径核对与出盘' },
        ].map((s, idx) => (
          <div key={s.num} className="flex items-center gap-2 flex-1">
            <div
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11.5px] font-medium tabular-nums border',
                step === s.num
                  ? 'bg-[var(--xs-brand)] text-[var(--xs-text-on-brand)] border-transparent'
                  : step > s.num
                    ? 'bg-[var(--xs-success-bg)] text-[var(--xs-success-fg)] border-[var(--xs-success-border)]'
                    : 'bg-[var(--xs-bg-subtle)] text-[var(--xs-text-tertiary)] border-[var(--xs-border)]',
              )}
            >
              {s.num}
            </div>
            <span className={cn('text-[12.5px] whitespace-nowrap', step === s.num ? 'font-medium text-[var(--xs-text-primary)]' : 'text-[var(--xs-text-tertiary)]')}>
              {s.label}
            </span>
            {idx < 2 && <div className="h-px flex-1 bg-[var(--xs-border)]" />}
          </div>
        ))}
      </div>

      {step === 1 && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">档案称呼</label>
              <Input
                value={profileLabel}
                onChange={(e) => setProfileLabel(e.target.value)}
                placeholder={isAddMode ? '如：伴侣、母亲、合作方' : '本人'}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">关系</label>
              <select
                value={profileRelation}
                onChange={(e) => setProfileRelation(e.target.value)}
                className="h-9 w-full rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-3 text-[13px] text-[var(--xs-text-primary)] outline-none focus:border-[var(--xs-brand)]"
              >
                {RELATION_OPTIONS.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="mb-1.5 text-[12.5px] font-medium text-[var(--xs-text-secondary)]">乾坤（排大运顺逆）</div>
            <div className="inline-flex rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-1">
              {(['男', '女'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGender(g)}
                  className={cn(
                    'rounded-[8px] px-5 py-1.5 text-[13.5px] font-medium cursor-pointer transition-all',
                    gender === g
                      ? 'bg-[var(--xs-bg-surface)] text-[var(--xs-text-primary)] shadow-[var(--xs-shadow-xs)] border border-[var(--xs-border)]'
                      : 'text-[var(--xs-text-secondary)] border border-transparent',
                  )}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">公历出生日期</label>
              <Input type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} />
            </div>
            <div>
              <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">出生钟表时间</label>
              <Input type="time" value={birthTime} onChange={(e) => setBirthTime(e.target.value)} />
            </div>
          </div>

          <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-3 flex items-center justify-between gap-3">
            <div className="text-[12.5px] text-[var(--xs-text-secondary)]">
              按经度细微校准（每 <strong>4 分钟</strong> 约合 1° 经度时差）
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <Button variant="outline" size="xs" aria-label="提前 4 分钟" onClick={() => nudgeMinutes(-4)}>
                <Minus className="h-3 w-3" /> 4 分
              </Button>
              <Button variant="outline" size="xs" aria-label="延后 4 分钟" onClick={() => nudgeMinutes(4)}>
                <Plus className="h-3 w-3" /> 4 分
              </Button>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-medium text-[var(--xs-text-secondary)]">
              {manualCoord ? '手动经纬度' : '离线城市库检索'}
            </span>
            <button
              type="button"
              onClick={() => setManualCoord((prev) => !prev)}
              className="text-[12.5px] text-[var(--xs-brand)] hover:underline cursor-pointer"
            >
              {manualCoord ? '切回城市选择' : '改用经纬度输入'}
            </button>
          </div>

          {!manualCoord ? (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[var(--xs-text-muted)]" />
                <Input
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="输入城市名称，如杭州、成都…"
                  className="pl-9"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-[190px] overflow-y-auto pr-1">
                {filteredCities.map((city) => {
                  const active = city.label === selectedCity.label
                  return (
                    <button
                      key={city.label}
                      type="button"
                      onClick={() => {
                        setSelectedCity(city)
                        setLon(String(city.longitude))
                        setLat(String(city.latitude))
                      }}
                      className={cn(
                        'flex items-center justify-between rounded-[10px] border px-3 py-2 text-left text-[13px] cursor-pointer transition-colors',
                        active
                          ? 'border-[var(--xs-brand-border)] bg-[var(--xs-brand-soft)] text-[var(--xs-text-primary)] font-medium'
                          : 'border-[var(--xs-border)] bg-[var(--xs-bg-surface)] text-[var(--xs-text-secondary)] hover:bg-[var(--xs-bg-hover)]',
                      )}
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <MapPin className="h-3.5 w-3.5 shrink-0 opacity-75" />
                        {city.label}
                      </span>
                      <span className="text-[11px] tabular-nums text-[var(--xs-text-tertiary)]">
                        {city.longitude.toFixed(1)}°E
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">东经 (°)</label>
                <Input value={lon} onChange={(e) => setLon(e.target.value)} />
              </div>
              <div>
                <label className="mb-1.5 block text-[12.5px] font-medium text-[var(--xs-text-secondary)]">北纬 (°)</label>
                <Input value={lat} onChange={(e) => setLat(e.target.value)} />
              </div>
            </div>
          )}

          <div className="rounded-[10px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] px-3.5 py-2.5 text-[12.5px] text-[var(--xs-text-secondary)]">
            自动识别时区：<strong>{selectedCity.timezone}</strong> · 夏令时：<strong>否</strong>（手动经纬度沿用当前所选城市时区）
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <div className="rounded-[12px] border border-[var(--xs-border)] bg-[var(--xs-bg-subtle)] p-4 space-y-2 text-[13.5px]">
            <div className="flex justify-between">
              <span className="text-[12.5px] text-[var(--xs-text-tertiary)]">档案称呼</span>
              <span className="font-medium">{(profileLabel.trim() || (isAddMode ? '新命盘' : '本人'))}（{profileRelation}）</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--xs-text-tertiary)]">出生信息</span>
              <span className="font-medium">{gender} · {birthDate} {birthTime}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--xs-text-tertiary)]">出生地点</span>
              <span className="font-medium">{manualCoord ? `${lon}°E, ${lat}°N` : selectedCity.label}</span>
            </div>
            <div className="flex items-center justify-between gap-4">
              <label className="text-[var(--xs-text-tertiary)] shrink-0">时间口径</label>
              <select
                value={timeAlgCode}
                onChange={(e) => setTimeAlgCode(Number(e.target.value))}
                className="h-8 max-w-[280px] rounded-[9px] border border-[var(--xs-border)] bg-[var(--xs-bg-surface)] px-2.5 text-[12.5px] text-[var(--xs-text-primary)] outline-none focus:border-[var(--xs-brand)]"
              >
                {TIME_ALG_OPTIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>{opt.label}</option>
                ))}
              </select>
            </div>
          </div>

          {clarificationMessage ? (
            <Banner tone="warning" title="玄学底座需要你先确认一项口径">
              {clarificationMessage}
            </Banner>
          ) : (
            <Banner tone="info" title="准备就绪">
              确认后将写入玄枢独立目录的八字快照，并同步点亮「今日」命盘与「档案 → 命盘」。
            </Banner>
          )}
        </div>
      )}
    </Modal>
  )
}
