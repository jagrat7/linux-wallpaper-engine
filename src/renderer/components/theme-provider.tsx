import { createContext, useContext, useLayoutEffect, useState } from 'react'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import { THEME_OPTIONS, type ThemeOption } from '@wallpaperx/contracts/theme'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { pageBackgroundAtom } from '@/contexts/atoms/wallpaper-background-atoms'
import { parseColor } from '@/lib/contrast'
import { readableTheme, THEME_TOKENS } from '@/lib/readable-theme'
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
  const setPageBackground = useAtomSet(pageBackgroundAtom)

  useLayoutEffect(() => {
    const root = window.document.documentElement
    const paletteProperties: string[] = []
    const setProperty = (property: string, value: string) => {
      root.style.setProperty(property, value)
      paletteProperties.push(property)
    }
    const shown = window.getComputedStyle(root)

    root.classList.remove(...THEME_CLASSES)

    if (mode === 'system') {
      const resolvedScheme = systemTheme?.scheme ?? preferredSystemScheme()
      root.classList.add('system', resolvedScheme)

      if (systemTheme?.palette) {
        Object.entries(systemTheme.palette).forEach(([key, value]) =>
          setProperty(cssVariable(key), value),
        )
        // The desktop's colours were not picked for this app's text, and most palettes leave
        // tokens to the built-in theme, so they are corrected once they are all together
        const tokens = Object.fromEntries(
          THEME_TOKENS.map((name) => [name, shown.getPropertyValue(`--${name}`)]),
        )
        Object.entries(readableTheme(tokens)).forEach(([name, value]) =>
          setProperty(`--${name}`, value),
        )
      }
    } else {
      root.classList.add(mode)
    }
    setPageBackground(parseColor(shown.getPropertyValue('--background')))

    return () => {
      root.classList.remove(...THEME_CLASSES)
      paletteProperties.forEach((property) => root.style.removeProperty(property))
    }
  }, [mode, systemTheme, setPageBackground])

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
