import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { AppSettings } from '../../../shared/contracts/app'
import type { ApplyWallpaperOptions, Wallpaper } from '../../../shared/contracts/wallpaper'
import { wallpaperKey } from '../../../shared/utils/wallpaper-key'
import { WINDOW_SCREEN } from '../renderers/renderer'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'
import type { MutationResult } from './wallpaper.types'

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

// ── Placing wallpapers ─────────────────────────────────────────────────────

/** `options` with the current global settings, keeping a scaling the wallpaper chose itself. */
const withCurrentSettings = (
  options: ApplyWallpaperOptions,
  settings: AppSettings,
): ApplyWallpaperOptions => ({
  ...options,
  fps: settings.fps,
  volume: settings.volume,
  silent: settings.silent,
  noAutomute: settings.noAutomute,
  noAudioProcessing: !settings.audioProcessing,
  scaling:
    options.scaling && options.scaling !== 'default' ? options.scaling : settings.defaultScaling,
  disableMouse: settings.disableMouse,
  disableParallax: settings.disableParallax,
  disableParticles: settings.disableParticles,
  noFullscreenPause: !settings.pauseOnFullscreen,
})

/**
 * What reapply and restore put back: every screen again, with the current
 * settings. A playlist restarts through its runner, which reads the settings
 * itself. Screens showing the same wallpaper share one backend.
 *
 * In window mode everything goes into the one window: what the window showed,
 * or else the first screen's wallpaper or playlist, paused if that was. Out of window mode the
 * window is not placed again, so `replace` clears it; it used to get a
 * `--screen-root default` that drew nowhere.
 */
export const reapplyPlacements = (
  current: ReadonlyMap<string, ScreenState>,
  settings: AppSettings,
): Placement[] => {
  if (settings.windowMode) {
    const shown = current.get(WINDOW_SCREEN) ?? current.values().next().value
    if (!shown) return []
    const { item, paused } = shown
    const options: ApplyWallpaperOptions = {
      ...withCurrentSettings(item.options, settings),
      screen: undefined,
      windowed: parseWindowGeometry(settings.windowGeometry),
    }
    // The window takes the paused mark of what it now shows, which may come from another screen
    return [
      { screens: [WINDOW_SCREEN], item: item.playlistId ? item : { ...item, options }, paused },
    ]
  }

  const playlists = new Map<string, Placement>()
  const wallpapers = new Map<string, Placement>()
  for (const [screen, { item }] of current) {
    if (screen === WINDOW_SCREEN) continue
    const groups = item.playlistId ? playlists : wallpapers
    const key = item.playlistId ?? item.wallpaperId
    const group = groups.get(key)
    if (group) {
      group.screens.push(screen)
      continue
    }
    const options = { ...withCurrentSettings(item.options, settings), screen, windowed: undefined }
    groups.set(key, { screens: [screen], item: item.playlistId ? item : { ...item, options } })
  }
  return [...playlists.values(), ...wallpapers.values()]
}

/** How a `show` of one placement on `screens` went, as an apply reports it. */
export const applyOutcome = (
  result: SupervisorResults['show'],
  screens: string[],
): MutationResult => {
  const failure = result.failed.find((failed) =>
    failed.screens.some((screen) => screens.includes(screen)),
  )
  if (!failure) return { success: true, screens }
  return { success: false, ...(failure.message && { error: failure.message }) }
}

/** How a `show` of every screen went, as reapply and restore report it. */
export const reapplyOutcome = (result: SupervisorResults['show']): MutationResult => {
  const errors = [
    ...result.failed.map(
      ({ screens, reason, message }) => `${screens.join(',')}: ${message ?? reason}`,
    ),
    ...result.pauseFailed.map((screen) => `${screen}: could not be paused again`),
  ]
  return errors.length > 0 ? { success: false, error: errors.join('; ') } : { success: true }
}

/** `wallpapers` sorted by title, ignoring case. */
export const sortByTitle = (wallpapers: Wallpaper[]): Wallpaper[] =>
  wallpapers.toSorted((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))

/** A wallpaper from `wallpapers`, preferring one whose id is not in `activeIds`. */
export const pickRandomWallpaper = (
  wallpapers: Wallpaper[],
  activeIds: ReadonlySet<string>,
): Wallpaper => {
  const unused = wallpapers.filter(
    (wallpaper) => !activeIds.has(wallpaperKey(wallpaper.provider, wallpaper.id)),
  )
  const pool = unused.length > 0 ? unused : wallpapers
  return pool[Math.floor(Math.random() * pool.length)]
}

const PREVIEW_CANDIDATES = ['preview.jpg', 'preview.png', 'preview.gif']

/** Title and preview image of one wallpaper, read from its project.json without a library scan. */
export async function readProjectSummary(
  backgroundId: string,
): Promise<{ title?: string; thumbnail: string }> {
  try {
    const projectPath = path.join(backgroundId, 'project.json')
    const projectData = await fs.readFile(projectPath, 'utf-8')
    const project = JSON.parse(projectData)
    return {
      title: project.title,
      thumbnail: project.preview ? path.join(backgroundId, project.preview) : '',
    }
  } catch {
    // Fallback: try common preview filenames
    for (const candidate of PREVIEW_CANDIDATES) {
      const candidatePath = path.join(backgroundId, candidate)
      try {
        await fs.access(candidatePath)
        return { thumbnail: candidatePath }
      } catch {
        /* continue */
      }
    }
  }
  return { thumbnail: '' }
}

/** Whether `folder` is there on disk. */
export const folderExists = (folder: string): Promise<boolean> =>
  fs.access(folder).then(
    () => true,
    () => false,
  )

/**
 * `current` with the playlists in `gone` dropped from the screens playing them,
 * so each is shown again as the wallpaper it started on, which can differ per screen.
 */
export const withoutPlaylists = (
  current: ReadonlyMap<string, ScreenState>,
  gone: ReadonlySet<string>,
): ReadonlyMap<string, ScreenState> =>
  new Map(
    [...current].map(([screen, state]) => {
      if (!state.item.playlistId || !gone.has(state.item.playlistId)) return [screen, state]
      const { playlistId: _gone, ...item } = state.item
      return [screen, { ...state, item }]
    }),
  )
