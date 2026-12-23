import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'

export interface RouteState {
  pathname: string
  search: string
}

interface RouterContextValue extends RouteState {
  navigate: (to: string, opts?: { replace?: boolean }) => void
}

const RouterContext = createContext<RouterContextValue | null>(null)

function readLocation(): RouteState {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  }
}

export function RouterProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<RouteState>(() => readLocation())

  useEffect(() => {
    const onPopState = () => setRoute(readLocation())
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin)
    const next = { pathname: url.pathname, search: url.search }
    if (opts?.replace) {
      window.history.replaceState(null, '', url.pathname + url.search)
    } else {
      window.history.pushState(null, '', url.pathname + url.search)
    }
    setRoute(next)
  }, [])

  return (
    <RouterContext.Provider value={{ ...route, navigate }}>
      {children}
    </RouterContext.Provider>
  )
}

export function useRouter() {
  const ctx = useContext(RouterContext)
  if (!ctx) throw new Error('useRouter 必须在 RouterProvider 内使用')
  return ctx
}
