import { Effect } from 'effect'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import type { ShowResult } from '@wallpaperx/contracts/supervisor'
import type { DisplayService } from '../services/display'

/** The screen an apply falls back to when the connected screens cannot be read. */
const FALLBACK_SCREEN = 'eDP-1'

/** Every connected screen, by name. */
export const connectedScreens = (display: DisplayService['Service']): Effect.Effect<string[]> =>
  display.detectDisplays.pipe(
    Effect.map((displays) => displays.map(({ name }) => name)),
    Effect.catchCause(() => Effect.succeed([FALLBACK_SCREEN])),
  )

// ── The supervisor's results, as the UI reads them ─────────────────────────

/** How a `show` of one placement went: the screens it now shows on, or why it failed. */
export const showOutcome = (result: ShowResult): MutationResult => {
  if (result.shown.length > 0) return { success: true, screens: result.shown }
  // The placement starts first, before the rest of any session it takes a screen from
  const first = result.failed[0]
  return {
    success: false,
    ...(first?.message && { error: first.message }),
    ...(first?.reason === 'missing-backend' && { missingBackend: true }),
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
