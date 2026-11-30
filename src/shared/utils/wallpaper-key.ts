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
