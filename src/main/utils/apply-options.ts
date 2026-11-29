import type { AppSettings } from '../../shared/contracts/app'
import type { ApplyWallpaperOptions } from '../../shared/contracts/wallpaper'

const WINDOW_SIZE_PATTERN = /^(\d+)x(\d+)$/

export const parseWindowGeometry = (
  size: string | null | undefined,
): ApplyWallpaperOptions['windowed'] => {
  const match = size?.trim().match(WINDOW_SIZE_PATTERN)
  if (!match) return 'emit-flag'

  const [, width, height] = match
  const parsed = {
    x: 0,
    y: 0,
    width: Number(width),
    height: Number(height),
  }

  if (parsed.width <= 0 || parsed.height <= 0) return 'emit-flag'

  return parsed
}

export const buildApplyOptions = (
  settings: AppSettings,
  input?: Partial<ApplyWallpaperOptions>,
): ApplyWallpaperOptions => ({
  backgroundId: input?.backgroundId ?? '',
  screen: input?.screen,
  scaling: input?.scaling ?? settings.defaultScaling,
  fps: input?.fps ?? settings.fps,
  volume: input?.volume ?? settings.volume,
  silent: input?.silent ?? settings.silent,
  noAutomute: input?.noAutomute ?? settings.noAutomute,
  noAudioProcessing: input?.noAudioProcessing ?? !settings.audioProcessing,
  disableMouse: input?.disableMouse ?? settings.disableMouse,
  disableParallax: input?.disableParallax ?? settings.disableParallax,
  disableParticles: input?.disableParticles ?? settings.disableParticles,
  noFullscreenPause: input?.noFullscreenPause ?? !settings.pauseOnFullscreen,
  windowed: settings.windowMode ? parseWindowGeometry(settings.windowGeometry) : input?.windowed,
})
