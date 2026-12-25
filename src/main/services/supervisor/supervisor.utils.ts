import { KIND_RENDERERS, type RendererId } from '@wallpaperx/contracts/provider'
import type { IRenderer, StartError, StartFailureReason } from '@wallpaperx/contracts/renderer'
import type { Placement, ScreenState, ShowResult } from '@wallpaperx/contracts/supervisor'
import { WINDOW_SCREEN, type ScreenItem, type WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import { Cause, Data, Effect } from 'effect'
import type { RendererService } from '../renderers/renderer'
import type { PlacedItem } from './supervisor.types'

/** Why a command is refused once the app is quitting. */
export const QUITTING = 'The app is quitting'

/** A command refused, or cut short, because the app is quitting. */
export class SupervisorQuitting extends Data.TaggedError('SupervisorQuitting') {
  override readonly message = QUITTING
}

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

/** The items in `items`, those showing the same wallpaper left out after the first. */
export const distinctItems = (items: readonly (ScreenItem | undefined)[]): ScreenItem[] => {
  const byWallpaper = new Map<string, ScreenItem>()
  for (const item of items) {
    if (item && !byWallpaper.has(item.wallpaperId)) byWallpaper.set(item.wallpaperId, item)
  }
  return [...byWallpaper.values()]
}

/**
 * What a restart puts back: every screen again with its own item. Screens
 * showing the same wallpaper with the same paused mark share one placement and
 * so one start; each keeps its paused mark. A screen playing a playlist gets a
 * placement of its own, so its next switch restarts no other screen.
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

  const groups = new Map<string, PlacedItem>()
  for (const [screen, { item, paused }] of current) {
    if (screen === WINDOW_SCREEN) continue
    const key = item.playlistId ? `playlist/${screen}` : `${item.wallpaperId}/${paused}`
    const group = groups.get(key)
    if (group) group.screens.push(screen)
    else groups.set(key, { screens: [screen], item })
  }
  return [...groups.values()]
}

// ── Results ─────────────────────────────────────────────────────────────────

/**
 * Whether a start that failed for `reason` keeps what its screens showed,
 * saved and not live, so the next start brings it back once the backend is
 * installed or updated. Any other failure forgets the screens.
 */
export const keepsScreens = (reason: StartFailureReason): boolean =>
  reason === 'missing-backend' || reason === 'unusable-backend'

/** A start of `screens` that failed with `error`, as a show reports it. */
export const startFailure = (
  screens: string[],
  error: StartError,
): ShowResult['failed'][number] => ({
  screens,
  reason: error.reason,
  // An error made without a message has an empty one
  message: error.message || undefined,
})

// ── Picking a renderer ─────────────────────────────────────────────────────

/**
 * Which renderer shows this item: renderer `id`, as `chooseRenderer` names it
 * for the item's kind, when it draws that kind. Only the supervisor decides.
 */
export const pickRenderer = (
  renderers: Readonly<Record<RendererId, IRenderer>>,
  item: ScreenItem,
  id: RendererId | undefined,
): IRenderer | undefined => {
  const renderer = id === undefined ? undefined : renderers[id]
  return renderer?.kinds.includes(item.kind) ? renderer : undefined
}

/** Every renderer that can draw `kind`, whichever is chosen, so what any of them left can be cleared. */
export const renderersFor = (
  renderers: Readonly<Record<RendererId, IRenderer>>,
  kind: WallpaperKind,
): IRenderer[] => KIND_RENDERERS[kind].map((id) => renderers[id])

/**
 * The renderer that draws `kind` now, as the renderer service's `detect` makes it
 * active, and why it is not the chosen one. A kind with one renderer gets it
 * without asking; the first renderer for the kind when detection fails.
 */
export const chooseRenderer = (
  renderer: RendererService['Service'],
  kind: WallpaperKind,
): Effect.Effect<{ id: RendererId | undefined; fallback?: string }> => {
  const [first, ...others] = KIND_RENDERERS[kind]
  if (others.length === 0) return Effect.succeed({ id: first })
  return renderer.detect().pipe(
    Effect.map((detected) => {
      const found = detected.find((entry) => entry.kind === kind)
      return found
        ? { id: found.active, ...(found.fallback && { fallback: found.fallback }) }
        : { id: first }
    }),
    Effect.catchCause((cause) =>
      Effect.logError(
        `Picking the renderer for ${kind} failed, using ${first}:`,
        Cause.squash(cause),
      ).pipe(Effect.as({ id: first })),
    ),
  )
}
