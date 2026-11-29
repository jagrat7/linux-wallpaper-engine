import type { ScreenItem } from '@wallpaperx/contracts/wallpaper'
import { RENDERERS, type IRenderer } from '../renderers/renderer'
import type { Placement } from './supervisor.types'

// ── Placements ─────────────────────────────────────────────────────────────

/** `item` as recorded on one screen: its options name that screen. */
export const itemOn = (screen: string, item: ScreenItem): ScreenItem => ({
  ...item,
  options: { ...item.options, screen },
})

/** Placements with empty ones dropped and each screen in one only; a later placement wins a screen. */
export const distinctPlacements = (placements: readonly Placement[]): Placement[] => {
  const taken = new Set<string>()
  const result: Placement[] = []
  for (const placement of placements.toReversed()) {
    const screens = [...new Set(placement.screens)].filter((screen) => !taken.has(screen))
    for (const screen of screens) taken.add(screen)
    if (screens.length > 0) result.unshift({ ...placement, screens })
  }
  return result
}

/** `items` with those that show the same wallpaper from the same folder left out after the first. */
export const distinctItems = (items: readonly ScreenItem[]): ScreenItem[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = `${item.wallpaperId}\0${item.options.backgroundId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ── Picking a renderer ─────────────────────────────────────────────────────

/** Which renderer shows this item. Only the supervisor decides. */
export const pickRenderer = (item: ScreenItem): IRenderer | undefined =>
  RENDERERS.find((renderer) => renderer.kinds.includes(item.kind))
