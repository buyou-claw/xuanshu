import { useEffect, useRef } from 'react'
import { useTheme } from '../../theme'

export type ParticlePreset = 'today' | 'mingpan'

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  alpha: number
  phase: number
  twinkleSpeed: number
  colorIdx: number
  kind: 'mote' | 'star' | 'petal'
}

const DARK_COLORS: Array<[number, number, number]> = [
  [94, 219, 169],
  [246, 136, 130],
  [236, 192, 106],
  [212, 224, 246],
  [116, 191, 250],
]

const LIGHT_COLORS: Array<[number, number, number]> = [
  [20, 102, 77],
  [164, 40, 36],
  [158, 110, 22],
  [62, 77, 107],
  [22, 79, 138],
]

function createRng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

function buildParticles(preset: ParticlePreset, count: number): Particle[] {
  const rng = createRng(preset === 'today' ? 20261226 : 8842109)
  const list: Particle[] = []
  for (let i = 0; i < count; i += 1) {
    const kind: Particle['kind'] =
      preset === 'today'
        ? (i % 4 === 0 ? 'petal' : i % 3 === 0 ? 'star' : 'mote')
        : (i % 5 === 0 ? 'star' : 'mote')
    list.push({
      x: rng(),
      y: rng(),
      vx: (rng() - 0.5) * (preset === 'today' ? 0.014 : 0.009),
      vy: preset === 'today' ? -(0.006 + rng() * 0.011) : -(0.004 + rng() * 0.008),
      r: kind === 'star' ? 1.8 + rng() * 1.9 : kind === 'petal' ? 2.4 + rng() * 1.8 : 1.1 + rng() * 1.7,
      alpha: 0.36 + rng() * 0.44,
      phase: rng() * Math.PI * 2,
      twinkleSpeed: 1.2 + rng() * 2.1,
      colorIdx: i % 5,
      kind,
    })
  }
  return list
}

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
) {
  const inner = r * 0.34
  ctx.beginPath()
  for (let i = 0; i < 8; i += 1) {
    const ang = (i * Math.PI) / 4
    const rad = i % 2 === 0 ? r : inner
    const px = x + Math.cos(ang) * rad
    const py = y + Math.sin(ang) * rad
    if (i === 0) ctx.moveTo(px, py)
    else ctx.lineTo(px, py)
  }
  ctx.closePath()
  ctx.fill()
}

/**
 * 轻量 Canvas 2D 氛围粒子层（仅在「星穹五行」风格启用）。
 * - 强化版粒子数：today=36 / mingpan=42（<= 48 轻量上限，丝滑 60fps）；
 * - document.hidden 自动暂停 rAF；prefers-reduced-motion: reduce 仅绘单帧静态星尘。
 */
export function SpiritParticles({
  preset,
  className = '',
}: {
  preset: ParticlePreset
  className?: string
}) {
  const { visualStyle, resolved } = useTheme()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (visualStyle !== 'astral') return
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const count = preset === 'today' ? 36 : 42
    const particles = buildParticles(preset, count)
    const isDark = resolved === 'dark'
    const palette = isDark ? DARK_COLORS : LIGHT_COLORS
    const mq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null

    let rafId = 0
    let lastTs = 0
    let clock = 0
    let streakPhase = 0

    const resize = () => {
      const parent = canvas.parentElement
      if (!parent) return { w: 0, h: 0 }
      const rect = parent.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.round(rect.width))
      const h = Math.max(1, Math.round(rect.height))
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      return { w, h }
    }

    const drawFrame = (dt: number, animate: boolean) => {
      const { w, h } = resize()
      if (!w || !h) return
      ctx.clearRect(0, 0, w, h)

      if (animate) {
        clock += dt
        streakPhase += dt
      }

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i]
        if (animate) {
          p.x += p.vx * dt
          p.y += p.vy * dt
          if (p.y < -0.05) { p.y = 1.05; p.x = (p.x + 0.37) % 1 }
          if (p.x < -0.04) p.x = 1.04
          if (p.x > 1.04) p.x = -0.04
        }
        const twinkle = 0.62 + 0.38 * Math.sin(clock * p.twinkleSpeed + p.phase)
        const a = Math.min(0.9, p.alpha * twinkle * (isDark ? 1.08 : 0.72))
        const [r, g, b] = palette[p.colorIdx]
        const px = p.x * w
        const py = p.y * h

        if (p.kind === 'star') {
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`
          drawFourPointStar(ctx, px, py, p.r * 1.45)
        } else if (p.kind === 'petal') {
          ctx.save()
          ctx.translate(px, py)
          ctx.rotate(p.phase + clock * 0.35)
          ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(a * 0.75).toFixed(3)})`
          ctx.beginPath()
          ctx.ellipse(0, 0, p.r * 1.35, p.r * 0.55, 0, 0, Math.PI * 2)
          ctx.fill()
          ctx.restore()
        } else {
          const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r * 3.1)
          grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`)
          grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`)
          ctx.fillStyle = grad
          ctx.beginPath()
          ctx.arc(px, py, p.r * 3.1, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      // 暮夜今日舞台偶尔划过一缕克制的星痕
      if (animate && preset === 'today' && isDark) {
        const cycle = streakPhase % 7.5
        if (cycle < 1.15) {
          const t = cycle / 1.15
          const sx = w * (0.28 + t * 0.48)
          const sy = h * (0.14 + t * 0.34)
          const len = 72
          const alpha = Math.sin(t * Math.PI) * 0.55
          const g = ctx.createLinearGradient(sx, sy, sx - len, sy - len * 0.32)
          g.addColorStop(0, `rgba(244, 217, 150, ${alpha.toFixed(3)})`)
          g.addColorStop(1, 'rgba(244, 217, 150, 0)')
          ctx.strokeStyle = g
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.moveTo(sx, sy)
          ctx.lineTo(sx - len, sy - len * 0.32)
          ctx.stroke()
        }
      }
    }

    const tick = (ts: number) => {
      if (document.hidden || mq?.matches) {
        rafId = 0
        lastTs = 0
        return
      }
      const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016
      lastTs = ts
      drawFrame(dt, true)
      rafId = window.requestAnimationFrame(tick)
    }

    const sync = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
        lastTs = 0
      }
      if (mq?.matches) {
        drawFrame(0, false)
        return
      }
      if (!document.hidden) {
        drawFrame(0, false)
        rafId = window.requestAnimationFrame(tick)
      }
    }

    const onResize = () => drawFrame(0, false)
    sync()
    document.addEventListener('visibilitychange', sync)
    mq?.addEventListener?.('change', sync)
    window.addEventListener('resize', onResize)

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId)
      document.removeEventListener('visibilitychange', sync)
      mq?.removeEventListener?.('change', sync)
      window.removeEventListener('resize', onResize)
    }
  }, [visualStyle, resolved, preset])

  if (visualStyle !== 'astral') return null
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-particle-preset={preset}
      className={`pointer-events-none absolute inset-0 h-full w-full ${className}`}
    />
  )
}
