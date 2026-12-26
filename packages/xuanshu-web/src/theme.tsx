import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'

export type ThemePreference = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'
export type VisualStyle = 'astral' | 'paper'

interface ThemeContextValue {
  preference: ThemePreference
  resolved: ResolvedTheme
  setPreference: (next: ThemePreference) => void
  toggleTheme: () => void
  visualStyle: VisualStyle
  setVisualStyle: (next: VisualStyle) => void
  toggleVisualStyle: () => void
}

const STORAGE_KEY = 'xuanshu-v2-theme'
const STYLE_STORAGE_KEY = 'xuanshu-v2-style'
const ThemeContext = createContext<ThemeContextValue | null>(null)

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
    } catch {
      /* ignore */
    }
    return 'light'
  })

  const [visualStyle, setVisualStyleState] = useState<VisualStyle>(() => {
    try {
      const saved = window.localStorage.getItem(STYLE_STORAGE_KEY)
      if (saved === 'astral' || saved === 'paper') return saved
    } catch {
      /* ignore */
    }
    return 'astral'
  })

  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => readSystemTheme())

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  const resolved: ResolvedTheme = preference === 'system' ? systemTheme : preference

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolved)
  }, [resolved])

  useEffect(() => {
    document.documentElement.setAttribute('data-style', visualStyle)
  }, [visualStyle])

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next)
    try {
      window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }, [])

  const toggleTheme = useCallback(() => {
    setPreference(resolved === 'dark' ? 'light' : 'dark')
  }, [resolved, setPreference])

  const setVisualStyle = useCallback((next: VisualStyle) => {
    setVisualStyleState(next)
    try {
      window.localStorage.setItem(STYLE_STORAGE_KEY, next)
    } catch {
      /* ignore */
    }
  }, [])

  const toggleVisualStyle = useCallback(() => {
    setVisualStyle(visualStyle === 'astral' ? 'paper' : 'astral')
  }, [visualStyle, setVisualStyle])

  return (
    <ThemeContext.Provider
      value={{
        preference,
        resolved,
        setPreference,
        toggleTheme,
        visualStyle,
        setVisualStyle,
        toggleVisualStyle,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme() {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useTheme 必须在 ThemeProvider 内使用')
  return ctx
}
