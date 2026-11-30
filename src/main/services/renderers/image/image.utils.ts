import { IMAGE_BACKEND } from '@wallpaperx/contracts/provider'
import type { ScalingOption } from '@wallpaperx/contracts/display'
import { escapeRegExp } from '../../../utils/host'

/** The program that draws still images. */
export const IMAGE_COMMAND = IMAGE_BACKEND.command

/** What a start answers when swaybg is not on PATH. */
export const IMAGE_BACKEND_MISSING_MESSAGE = `${IMAGE_BACKEND.label} is not installed or is not available on PATH`

/** What a start answers once the app is quitting. */
export const IMAGE_QUITTING_MESSAGE = 'The app is quitting'

/** What a start answers in window mode: swaybg draws on screens only, never in a window. */
export const IMAGE_WINDOW_MODE_MESSAGE = 'Still images cannot be shown in window mode'

/**
 * How long swaybg may take to die before it counts as started. It exits when it
 * cannot read the image or the compositor has no layer shell (GNOME), which
 * takes a round trip to the compositor first, so this is longer than the
 * Wallpaper Engine renderer's check.
 */
export const IMAGE_START_GRACE_MS = 400

/** swaybg's `--mode` for one of the app's scaling options. Its own default, `stretch`, would distort. */
export const swaybgMode = (scaling: ScalingOption | undefined): string => {
  switch (scaling) {
    case 'fit':
      return 'fit'
    case 'stretch':
      return 'stretch'
    default:
      return 'fill'
  }
}

/** swaybg's arguments to draw `file` on `screen` only. A screen swaybg is not given gets no surface. */
export const swaybgArgs = (screen: string, file: string, mode: string): string[] => [
  '--output',
  screen,
  '--image',
  file,
  '--mode',
  mode,
]

/**
 * The command-line pattern of a swaybg this renderer started on `screen` with
 * `file`. It names the image too, so a swaybg the compositor started for its own
 * background on that screen, as Sway does, is never matched.
 */
export const imageScreenPattern = (screen: string, file: string): string =>
  `${IMAGE_COMMAND} --output ${escapeRegExp(screen)} --image ${escapeRegExp(file)} --mode `
