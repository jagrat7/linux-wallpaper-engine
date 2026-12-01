import { KIND_RENDERERS, type RendererId } from '@wallpaperx/contracts/provider'
import {
  WINDOW_SCREEN,
  type MutationResult,
  type ScreenItem,
  type WallpaperKind,
} from '@wallpaperx/contracts/wallpaper'
import { RENDERERS, type IRenderer, type StartFailureReason } from '../renderers/renderer'
import type { PlacedItem, Placement, ScreenState, ShowResult } from './supervisor.types'

// ── Placements ─────────────────────────────────────────────────────────────

/**
 * Each placement on the screens it means. In window mode that is the one
 * window, whatever it names. Otherwise the screens it names, or every
 * connected screen when it names none.
 */
export const onScreens = (
  placements: readonly Placement[],
  { windowMode, connected }: { windowMode: boolean; connected: readonly string[] },
): PlacedItem[] =>
  placements.map((placement) => ({
    ...placement,
    screens: windowMode ? [WINDOW_SCREEN] : (placement.screens ?? [...connected]),
  }))

/** Placements with empty ones dropped and each screen in one only; a later placement wins a screen. */
export const distinctPlacements = (placements: readonly PlacedItem[]): PlacedItem[] => {
  const taken = new Set<string>()
  const result: PlacedItem[] = []
  for (const placement of placements.toReversed()) {
    const screens = [...new Set(placement.screens)].filter((screen) => !taken.has(screen))
    for (const screen of screens) taken.add(screen)
    if (screens.length > 0) result.unshift({ ...placement, screens })
  }
  return result
}

/**
 * What a restart puts back: every screen again with its own item. Screens
 * playing the same playlist, or showing the same wallpaper, with the same
 * paused mark share one placement and so one start; each keeps its paused mark.
 *
 * In window mode everything goes into the one window: what the window showed,
 * or else the first screen's item, paused if that was. Out of window mode the
 * window is not placed again, so `replace` clears it.
 */
export const restartPlacements = (
  current: ReadonlyMap<string, ScreenState>,
  windowMode: boolean,
): PlacedItem[] => {
  if (windowMode) {
    const shown = current.get(WINDOW_SCREEN) ?? current.values().next().value
    // The window takes the paused mark of what it now shows, which may come from another screen
    return shown ? [{ screens: [WINDOW_SCREEN], item: shown.item, paused: shown.paused }] : []
  }

  const playlists = new Map<string, PlacedItem>()
  const wallpapers = new Map<string, PlacedItem>()
  for (const [screen, { item, paused }] of current) {
    if (screen === WINDOW_SCREEN) continue
    const groups = item.playlistId ? playlists : wallpapers
    const key = `${item.playlistId ?? item.wallpaperId}/${paused}`
    const group = groups.get(key)
    if (group) group.screens.push(screen)
    else groups.set(key, { screens: [screen], item })
  }
  return [...playlists.values(), ...wallpapers.values()]
}

// ── Results, as the UI reads them ──────────────────────────────────────────

/**
 * Whether a start that failed for `reason` keeps what its screens showed,
 * saved and not live, so the next start brings it back once the backend is
 * installed or updated. Any other failure forgets the screens.
 */
export const keepsScreens = (reason: StartFailureReason): boolean =>
  reason === 'missing-backend' || reason === 'unusable-backend'

/** How a `show` of one placement went: the screens it now shows on, or why it failed. */
export const showOutcome = (result: ShowResult): MutationResult => {
  if (result.shown.length > 0) return { success: true, screens: result.shown }
  // The placement starts last, after the rest of any session it stopped
  const last = result.failed.at(-1)
  return {
    success: false,
    ...(last?.message && { error: last.message }),
    ...(last?.reason === 'missing-backend' && { missingBackend: true }),
  }
}

/** How a `restart` went: every start that failed and every screen that could not be paused again. */
export const restartOutcome = (result: ShowResult): MutationResult => {
  const errors = [
    ...result.failed.map(
      ({ screens, reason, message }) => `${screens.join(',')}: ${message ?? reason}`,
    ),
    ...result.pauseFailed.map((screen) => `${screen}: could not be paused again`),
  ]
  return errors.length > 0 ? { success: false, error: errors.join('; ') } : { success: true }
}

// ── Picking a renderer ─────────────────────────────────────────────────────

/**
 * Which renderer shows this item: renderer `id`, as `chooseRenderer` names it
 * for the item's kind, when it draws that kind. Only the supervisor decides.
 */
export const pickRenderer = (
  item: ScreenItem,
  id: RendererId | undefined,
): IRenderer | undefined => {
  const renderer = id === undefined ? undefined : RENDERERS[id]
  return renderer?.kinds.includes(item.kind) ? renderer : undefined
}

/** Every renderer that can draw `kind`, whichever is chosen, so what any of them left can be cleared. */
export const renderersFor = (kind: WallpaperKind): IRenderer[] =>
  KIND_RENDERERS[kind].map((id) => RENDERERS[id])
