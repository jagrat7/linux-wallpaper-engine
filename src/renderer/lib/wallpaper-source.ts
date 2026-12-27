import { MAKER_PROJECT_PREFIX } from '@wallpaperx/contracts/maker'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { isSteamProject } from '@wallpaperx/wallpaper-key'

/** The Steam Workshop page of item `workshopId`. */
export const workshopItemUrl = (workshopId: string): string =>
  `https://steamcommunity.com/sharedfiles/filedetails/?id=${workshopId}`

/** Where a wallpaper came from, as the library shows it. */
export interface WallpaperSource {
  /** The provider's label, the same as on the Providers page. */
  label: string
  /** What it is within its provider: a Workshop item, a preset, or a project the user saved. */
  detail?:
    | { kind: 'workshop-item'; workshopId: string; url: string }
    | { kind: 'preset' }
    | { kind: 'project' }
}

export const wallpaperSource = (
  wallpaper: Pick<Wallpaper, 'provider' | 'workshopId'> & { path?: string },
): WallpaperSource => {
  const { label } = providerDescriptor(wallpaper.provider)
  if (wallpaper.provider !== 'steam') return { label }
  if (!wallpaper.workshopId && isSteamProject(wallpaper.path)) {
    return { label, detail: { kind: 'project' } }
  }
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

/** Whether Create can open a copy of a wallpaper: one of Wallpaper Engine's that isn't an app, not made here. */
export const canOpenWallpaper = ({ provider, type, path }: Wallpaper): boolean =>
  provider === 'steam' &&
  type !== 'application' &&
  type !== 'image' &&
  !path.split('/').at(-1)?.startsWith(MAKER_PROJECT_PREFIX)
