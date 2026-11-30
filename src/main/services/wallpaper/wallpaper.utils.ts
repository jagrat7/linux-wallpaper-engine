import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { AppSettings } from '@wallpaperx/contracts/app'
import {
  BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  type ApplyWallpaperOptions,
  type Wallpaper,
} from '@wallpaperx/contracts/wallpaper'
import type { RotationResult } from '../rotation/rotation'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { WINDOW_SCREEN } from '../renderers/renderer'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'
import type { MutationResult } from './wallpaper.types'

import { buildApplyOptions, parseWindowGeometry } from '../../utils/apply-options'
import { folderExists } from '../../utils/host'

export { buildApplyOptions, folderExists, parseWindowGeometry }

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
 * What reapply and restore put back on the screens no rotation runs on: every
 * screen again, with the current settings. Screens showing the same wallpaper
 * share one backend.
 *
 * In window mode everything goes into the one window: what the window showed,
 * or else the first screen's wallpaper, paused if that was. Out of window mode the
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
    return [{ screens: [WINDOW_SCREEN], item: { ...item, options }, paused }]
  }

  const wallpapers = new Map<string, Placement>()
  for (const [screen, { item }] of current) {
    if (screen === WINDOW_SCREEN) continue
    const group = wallpapers.get(item.wallpaperId)
    if (group) {
      group.screens.push(screen)
      continue
    }
    const options = { ...withCurrentSettings(item.options, settings), screen, windowed: undefined }
    wallpapers.set(item.wallpaperId, { screens: [screen], item: { ...item, options } })
  }
  return [...wallpapers.values()]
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

/** How a rotation `start` on `screens` went, as an apply reports it. */
export const rotationOutcome = (
  result: Pick<RotationResult, 'failed'>,
  screens: readonly string[],
): MutationResult => {
  const failure = result.failed.find((failed) => screens.includes(failed.screen))
  if (!failure) return { success: true, screens: [...screens] }
  return { success: false, error: failure.message ?? ROTATION_FAILURES[failure.reason] }
}

/** What the user reads when a rotation cannot start or change. */
const ROTATION_FAILURES: Record<RotationResult['failed'][number]['reason'], string> = {
  'not-rotating': 'No playlist is playing there',
  'no-playlist': 'Playlist not found',
  'empty-playlist': 'Playlist has no wallpapers',
  'nothing-playable': 'None of the playlist’s wallpapers are installed',
  'missing-backend': BACKEND_NOT_INSTALLED_ERROR_MESSAGE,
  failed: 'The playlist could not be started',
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

/**
 * `current` with every playlist dropped from the screens naming one, so each
 * is shown as the wallpaper it shows now, which can differ per screen. Reapply
 * passes the screens no rotation claimed, whose playlist is gone or empty.
 */
export const withoutPlaylists = (
  current: ReadonlyMap<string, ScreenState>,
): ReadonlyMap<string, ScreenState> =>
  new Map(
    [...current].map(([screen, state]) => {
      if (!state.item.playlistId) return [screen, state]
      const { playlistId: _gone, ...item } = state.item
      return [screen, { ...state, item }]
    }),
  )
