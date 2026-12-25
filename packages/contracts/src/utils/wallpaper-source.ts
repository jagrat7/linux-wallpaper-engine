import { providerDescriptor } from '../provider'
import type { Wallpaper } from '../wallpaper'

/** The Steam Workshop page of item `workshopId`. */
export const workshopItemUrl = (workshopId: string): string =>
  `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`

/** Where a wallpaper came from, as the library shows it. */
export interface WallpaperSource {
  /** The provider's label, the same as on the Providers page. */
  label: string
  /** What it is within its provider, such as a Workshop item or a preset. */
  detail?: { kind: 'workshop-item'; workshopId: string; url: string } | { kind: 'preset' }
}

export const wallpaperSource = (
  wallpaper: Pick<Wallpaper, 'provider' | 'workshopId'>,
): WallpaperSource => {
  const { label } = providerDescriptor(wallpaper.provider)
  if (wallpaper.provider !== 'steam') return { label }
  // Only a Workshop download has a Workshop id; a Steam wallpaper without one ships with Wallpaper Engine
  return wallpaper.workshopId
    ? {
        label,
        detail: {
          kind: 'workshop-item',
          workshopId: wallpaper.workshopId,
          url: workshopItemUrl(wallpaper.workshopId),
        },
      }
    : { label, detail: { kind: 'preset' } }
}
