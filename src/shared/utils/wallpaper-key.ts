import { WALLPAPER_ENGINE_APP_ID } from '../contracts/app'
import { PROVIDER_IDS, type ProviderId, type WallpaperKey } from '../contracts/provider'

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

// The two Steam folders the Steam provider reads wallpapers from, as they sit in a path
const STEAM_WALLPAPER_PARENTS = [
  `steamapps/workshop/content/${WALLPAPER_ENGINE_APP_ID}`,
  'steamapps/common/wallpaper_engine/assets/presets',
]

/**
 * The key of a Steam wallpaper folder path, such as
 * `…/workshop/content/431960/3785631484` → `steam:3785631484`, or a Wallpaper
 * Engine preset by its folder name. Reads the path only, never the disk, so it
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
