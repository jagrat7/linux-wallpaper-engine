export const THEME_OPTIONS = [
  { label: 'Light', value: 'light' },
  { label: 'Dark', value: 'dark' },
  { label: 'Steam', value: 'steam' },
  { label: 'Dusk', value: 'dusk' },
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

/** The desktop's light or dark scheme. */
export type ThemeScheme = Extract<ThemeOption, 'light' | 'dark'>

/** The desktop's scheme and palette, read by the system theme service. */
export type SystemTheme = {
  scheme: ThemeScheme
  palette: SystemThemePalette | null
}
