import { DEFAULT_SETTINGS, type AppSettings } from '@wallpaperx/contracts/app'
import type { WallpaperOverrides } from '@wallpaperx/contracts/wallpaper'

/**
 * The linux-wallpaperengine flags `settings` with `overrides` on top must give,
 * written out from the backend's documented flags rather than from the app's code,
 * so a test can check the command line the app builds against it.
 */
export const engineFlags = (
  overrides: Partial<WallpaperOverrides> = {},
  settings: AppSettings = DEFAULT_SETTINGS,
): string[] => {
  const merged = {
    ...settings,
    ...(overrides.volume !== undefined && { volume: overrides.volume }),
    ...(overrides.audioProcessing !== undefined && { audioProcessing: overrides.audioProcessing }),
    ...(overrides.scaling !== undefined && { defaultScaling: overrides.scaling }),
    ...(overrides.disableMouse !== undefined && { disableMouse: overrides.disableMouse }),
    ...(overrides.disableParallax !== undefined && { disableParallax: overrides.disableParallax }),
    ...(overrides.disableParticles !== undefined && {
      disableParticles: overrides.disableParticles,
    }),
  }
  return [
    ...(merged.fps && merged.fps !== 60 ? ['--fps', String(merged.fps)] : []),
    ...(merged.pauseOnFullscreen ? [] : ['--no-fullscreen-pause']),
    ...(merged.silent
      ? ['--silent']
      : merged.volume !== 100
        ? ['--volume', String(merged.volume)]
        : []),
    ...(merged.noAutomute ? ['--noautomute'] : []),
    ...(merged.audioProcessing ? [] : ['--no-audio-processing']),
    ...(merged.defaultScaling && merged.defaultScaling !== 'default'
      ? ['--scaling', merged.defaultScaling]
      : []),
    ...(merged.disableMouse ? ['--disable-mouse'] : []),
    ...(merged.disableParallax ? ['--disable-parallax'] : []),
    ...(merged.disableParticles ? ['--disable-particles'] : []),
    ...(merged.assetsDir ? ['--assets-dir', merged.assetsDir] : []),
  ]
}
