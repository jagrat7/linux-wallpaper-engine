import type { KindRenderers, RendererOption } from '@wallpaperx/contracts/provider'

/** Said while awww is not installed: the app does not drive swww, awww's old name, nor install over it. */
export const SWWW_NOTE =
  "swww, awww's old name, is not supported, and the app will not install awww while swww is installed."

/** Why an option cannot draw, as a short suffix on its name. Null when it works. */
export const whyNot = (option: RendererOption): string | null => {
  if (option.works) return null
  if (option.blocked) return 'cannot run here'
  if (option.broken) return 'does not start'
  if (option.installed && option.unusable) return 'version not supported'
  return 'not installed'
}

/** Its name, and why it cannot draw when it cannot. */
export const optionLabel = (option: RendererOption): string => {
  const reason = whyNot(option)
  return reason ? `${option.backend.label} (${reason})` : option.backend.label
}

/**
 * The lines under the picker: what draws now, why it is not the chosen one,
 * the drawing renderer's warning (awww beside Wallpaper Engine, other
 * background programs running), and that swww is not supported while awww is
 * missing.
 */
export const imageRendererNotes = (image: KindRenderers | undefined): string[] => {
  if (!image) return []
  const awww = image.options.find((option) => option.id === 'awww')
  return [
    `Drawing with ${image.active}.`,
    image.fallback,
    image.options.find((option) => option.id === image.active)?.warning,
    awww && !awww.installed ? SWWW_NOTE : undefined,
  ].filter((note): note is string => Boolean(note))
}
