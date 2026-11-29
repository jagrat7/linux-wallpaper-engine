import type { ScreenItem } from '../../../shared/contracts/wallpaper'
import { RENDERERS, type IRenderer } from '../renderers/renderer'
import type { Placement, SavedScreens, ScreenEntry } from './supervisor.types'

// ── Saved screens ──────────────────────────────────────────────────────────

/**
 * Screens a previous run saved, as items. None is live. Reads today's store
 * shape: the wallpaper's options per screen and the playlist it ran, if any.
 */
export const entriesFromSaved = (saved: Partial<SavedScreens>): Map<string, ScreenEntry> => {
  const paused = new Set(saved.pausedScreens ?? [])
  const playlists = saved.activePlaylists ?? {}
  return new Map(
    Object.entries(saved.activeWallpapers ?? {}).map(([screen, options]) => [
      screen,
      {
        item: {
          kind: 'wallpaper-engine',
          options,
          ...(playlists[screen] && { playlist: playlists[screen].name }),
        },
        paused: paused.has(screen),
      },
    ]),
  )
}

/**
 * The saved form of `entries`, in today's store shape. A live screen's group
 * is the screens its session draws; a screen with no session is its own group.
 */
export const toSavedScreens = (entries: ReadonlyMap<string, ScreenEntry>): SavedScreens => {
  const saved: SavedScreens = {
    activeWallpapers: {},
    activePlaylists: {},
    pausedScreens: [],
    screenGroups: {},
  }
  for (const [screen, { item, paused, session }] of entries) {
    saved.activeWallpapers[screen] = item.options
    if (item.playlist) saved.activePlaylists[screen] = { name: item.playlist, screen }
    saved.screenGroups[screen] = session ? [...session.screens] : [screen]
    if (paused) saved.pausedScreens.push(screen)
  }
  return saved
}

/** `item` as recorded on one screen: its options name that screen, as the saved shape always has. */
export const itemOn = (screen: string, item: ScreenItem): ScreenItem => ({
  ...item,
  options: { ...item.options, screen },
})

/** Placements with empty ones dropped and each screen in one only; a later placement wins a screen. */
export const distinctPlacements = (placements: readonly Placement[]): Placement[] => {
  const taken = new Set<string>()
  const result: Placement[] = []
  for (const placement of [...placements].reverse()) {
    const screens = [...new Set(placement.screens)].filter((screen) => !taken.has(screen))
    for (const screen of screens) taken.add(screen)
    if (screens.length > 0) result.unshift({ ...placement, screens })
  }
  return result
}

// ── Picking a renderer ─────────────────────────────────────────────────────

/** Which renderer shows this item. Only the supervisor decides. */
export const pickRenderer = (item: ScreenItem): IRenderer | undefined =>
  RENDERERS.find((renderer) => renderer.kinds.includes(item.kind))
