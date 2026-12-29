import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import { PROVIDER_IDS, type ProviderId, type WallpaperKey } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'

/** The key of wallpaper `id` from `provider`, such as `steam:3785631484`. */
export const wallpaperKey = (provider: ProviderId, id: string): WallpaperKey => `${provider}:${id}`

/**
 * The provider and the provider's own id in `key`, or null when `key` names no
 * known provider or has no id. The id may hold colons of its own.
 */
export const parseWallpaperKey = (key: string): { provider: ProviderId; id: string } | null => {
  const colon = key.indexOf(':')
  if (colon < 0) return null
  const provider = PROVIDER_IDS.find((known) => known === key.slice(0, colon))
  const id = key.slice(colon + 1)
  return provider && id ? { provider, id } : null
}

/** Where Wallpaper Engine's editor, and this app's Create page, save scene projects in a Steam library. */
export const STEAM_PROJECTS_FOLDER = 'steamapps/common/wallpaper_engine/projects/myprojects'

/** Whether `folderPath` is a scene project saved in a Steam library, not a download or preset. */
export const isSteamProject = (folderPath: string | undefined): boolean => {
  const parent = folderPath?.replace(/\/+$/, '').split('/').slice(0, -1).join('/') ?? ''
  return parent.endsWith(`/${STEAM_PROJECTS_FOLDER}`)
}

// The Steam folders the Steam provider reads wallpapers from, as they sit in a path
const STEAM_WALLPAPER_PARENTS = [
  `steamapps/workshop/content/${WALLPAPER_ENGINE_APP_ID}`,
  'steamapps/common/wallpaper_engine/assets/presets',
  STEAM_PROJECTS_FOLDER,
]

/**
 * The key of a Steam wallpaper folder path, such as
 * `…/workshop/content/431960/3785631484` → `steam:3785631484`, or a Wallpaper
 * Engine preset or editor project by its folder name. Reads the path only, never the disk, so it
 * converts the folder paths the app saved before the database. Null for any other path.
 */
export const steamWallpaperKey = (folderPath: string): WallpaperKey | null => {
  if (!folderPath.startsWith('/')) return null
  const segments = folderPath.split('/').filter(Boolean)
  if (segments.some((segment) => segment === '.' || segment === '..')) return null
  const id = segments.pop()
  const parent = `/${segments.join('/')}`
  return id && STEAM_WALLPAPER_PARENTS.some((known) => parent.endsWith(`/${known}`))
    ? wallpaperKey('steam', id)
    : null
}

/** Whether a wallpaper is one the desktop theme `theme` comes with. */
export const isOfTheme = (
  { provider, id }: Pick<Wallpaper, 'provider' | 'id'>,
  theme: string | null,
): boolean => provider === 'theme' && theme !== null && id.startsWith(`${theme}/`)

/**
 * Whether the library offers a wallpaper to browse or to pick at random while the
 * desktop shows `theme`. It holds every theme's, so a playlist can keep one of
 * another theme, but offers only the current theme's.
 */
export const isOffered = (
  wallpaper: Pick<Wallpaper, 'provider' | 'id'>,
  theme: string | null,
): boolean => wallpaper.provider !== 'theme' || isOfTheme(wallpaper, theme)

/** A wallpaper from `wallpapers`, preferring one whose key is not in `activeIds`. */
export const pickRandomWallpaper = (
  wallpapers: readonly Wallpaper[],
  activeIds: ReadonlySet<string>,
): Wallpaper => {
  const unused = wallpapers.filter(
    (wallpaper) => !activeIds.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
  )
  const pool = unused.length > 0 ? unused : wallpapers
  return pool[Math.floor(Math.random() * pool.length)]
}
