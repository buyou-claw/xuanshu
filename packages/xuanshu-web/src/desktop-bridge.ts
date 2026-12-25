import { useEffect } from 'react'

export const ALLOWED_DESKTOP_ROUTES = [
  '/',
  '/consult',
  '/archive',
  '/cang',
  '/workshop',
  '/settings',
] as const

export type DesktopRoute = (typeof ALLOWED_DESKTOP_ROUTES)[number]

const ALLOWED_ROUTE_SET = new Set<string>(ALLOWED_DESKTOP_ROUTES)

export interface XuanshuDesktopStatus {
  phase: 'stopped' | 'starting' | 'ready' | 'restarting' | 'failed'
  url?: string
  attempt: number
  maxAttempts: number
  nextRetryMs?: number
  lastExit?: { code: number | null; signal: string | null }
  detail?: string
  logPath?: string
}

export interface XuanshuDesktopAutoStart {
  supported: boolean
  enabled: boolean
  outOfSync?: boolean
  reason?: string
  error?: string
}

export interface XuanshuDesktopBridge {
  getStatus: () => Promise<XuanshuDesktopStatus>
  getAutoStart: () => Promise<XuanshuDesktopAutoStart>
  setAutoStart: (enabled: boolean) => Promise<XuanshuDesktopAutoStart>
  retryServer: () => Promise<{ ok: boolean; restarted: boolean; reason?: string }>
  quitApp: () => Promise<{ ok: boolean }>
  navigate: (route: DesktopRoute) => Promise<{ ok: boolean }>
  onNavigate: (callback: (route: DesktopRoute) => void) => () => void
  onStatus: (callback: (status: XuanshuDesktopStatus) => void) => () => void
}

declare global {
  interface Window {
    xuanshuDesktop?: XuanshuDesktopBridge
  }
}

function isBridgeShape(candidate: unknown): candidate is XuanshuDesktopBridge {
  if (!candidate || typeof candidate !== 'object') return false
  const obj = candidate as Record<string, unknown>
  return (
    typeof obj.getStatus === 'function' &&
    typeof obj.getAutoStart === 'function' &&
    typeof obj.setAutoStart === 'function' &&
    typeof obj.retryServer === 'function' &&
    typeof obj.quitApp === 'function' &&
    typeof obj.navigate === 'function' &&
    typeof obj.onNavigate === 'function' &&
    typeof obj.onStatus === 'function'
  )
}

export function getDesktopBridge(): XuanshuDesktopBridge | null {
  if (typeof window === 'undefined') return null
  const candidate = window.xuanshuDesktop
  return isBridgeShape(candidate) ? candidate : null
}

export function subscribeDesktopNavigate(onRoute: (route: DesktopRoute) => void): () => void {
  const bridge = getDesktopBridge()
  if (!bridge) return () => {}
  return bridge.onNavigate((route) => {
    if (typeof route === 'string' && ALLOWED_ROUTE_SET.has(route)) {
      onRoute(route as DesktopRoute)
    }
  })
}

export function useDesktopNavigate(navigate: (to: string) => void): void {
  useEffect(() => {
    return subscribeDesktopNavigate((route) => {
      navigate(route)
    })
  }, [navigate])
}
