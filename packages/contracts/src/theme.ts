export const THEME_OPTIONS = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
  { label: 'Steam', value: 'steam' },
  { label: 'System', value: 'system' },
  { label: 'Hard Light', value: 'hard-light' },
] as const
export type ThemeOption = (typeof THEME_OPTIONS)[number]['value']

/** The desktop's colors, as the system theme service reads them from its theme files. */
export type SystemThemePalette = Partial<{
  background: string
  foreground: string
  card: string
  cardForeground: string
  primary: string
  primaryForeground: string
  secondary: string
  secondaryForeground: string
  muted: string
  mutedForeground: string
  accent: string
  accentForeground: string
  destructive: string
  border: string
  input: string
  success: string
  warning: string
  ring: string
  sidebar: string
  sidebarForeground: string
  sidebarPrimary: string
  sidebarPrimaryForeground: string
  sidebarAccent: string
  sidebarAccentForeground: string
  sidebarBorder: string
  sidebarRing: string
}>

export const THEME_SCHEMES = ['light', 'dark'] as const satisfies readonly ThemeOption[]
/** The desktop's light or dark scheme. */
export type ThemeScheme = (typeof THEME_SCHEMES)[number]

/** The desktop's theme, read by the system theme service. */
export type SystemTheme = {
  scheme: ThemeScheme
  palette: SystemThemePalette | null
  /**
   * What the desktop calls it, such as `everforest`. Null on a desktop without
   * named themes, or one no theme source describes (docs/adr/0016-every-playlist-is-smart.md).
   */
  name: string | null
  /** Every theme the desktop has, by name, whether or not it comes with wallpapers. */
  themes: string[]
}
