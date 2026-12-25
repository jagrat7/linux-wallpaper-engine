import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import { THEME_OPTIONS, type ThemeOption } from '@wallpaperx/contracts/theme'
import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { findOptionValue } from '@/lib/utils'

/** Where the user's theme choice is kept in localStorage */
export const THEME_STORAGE_KEY = 'wallpaper-engine-theme'
const THEME_CLASSES = THEME_OPTIONS.map((option) => option.value)
const cssVariable = (key: string) =>
  `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`
const preferredSystemScheme = () =>
  window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'

type ThemeProviderProps = {
  children: React.ReactNode
}

type ThemeProviderState = {
  mode: ThemeOption
  setMode: (mode: ThemeOption) => void
}

const ThemeProviderContext = createContext<ThemeProviderState | undefined>(undefined)

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [mode, setMode] = useState<ThemeOption>(
    () =>
      findOptionValue(THEME_OPTIONS, localStorage.getItem(THEME_STORAGE_KEY) ?? '') ??
      DEFAULT_SETTINGS.theme,
  )
  const systemTheme = useAtomValue(
    rpcQuery('settings.systemTheme', undefined, { enabled: mode === 'system' }),
    dataOf,
  )

  useLayoutEffect(() => {
    const root = window.document.documentElement
    const paletteProperties: string[] = []

    root.classList.remove(...THEME_CLASSES)

    if (mode === 'system') {
      const resolvedScheme = systemTheme?.scheme ?? preferredSystemScheme()
      root.classList.add('system', resolvedScheme)

      Object.entries(systemTheme?.palette ?? {}).forEach(([key, value]) => {
        const property = cssVariable(key)
        root.style.setProperty(property, value)
        paletteProperties.push(property)
      })
    } else {
      root.classList.add(mode)
    }

    return () => {
      root.classList.remove(...THEME_CLASSES)
      paletteProperties.forEach((property) => root.style.removeProperty(property))
    }
  }, [mode, systemTheme])

  const value = {
    mode,
    setMode: (newMode: ThemeOption) => {
      localStorage.setItem(THEME_STORAGE_KEY, newMode)
      setMode(newMode)
    },
  }

  return <ThemeProviderContext.Provider value={value}>{children}</ThemeProviderContext.Provider>
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext)

  if (context === undefined) throw new Error('useTheme must be used within a ThemeProvider')

  return context
}
