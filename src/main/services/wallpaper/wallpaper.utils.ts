import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { CACHE_TTL, type AppSettings } from '../../../shared/contracts/app'
import {
  AGE_RATING_VALUES,
  AGE_RATINGS,
  type AgeRating,
  type ApplyWallpaperOptions,
  type Wallpaper,
  type WallpaperType,
} from '../../../shared/contracts/wallpaper'
import { hostExecFileAsync } from '../../utils/host'
import { WINDOW_SCREEN } from '../renderers/renderer'
import type { Placement, ScreenState, SupervisorResults } from '../supervisor/supervisor'
import type { MutationResult } from './wallpaper.types'

type ImageType = 'jpeg' | 'png' | 'bmp'
export type TimedCache<T> = {
  value: T
  timestamp: number
  key?: string
}

const IMAGE_HEADERS_IDENTIFIERS = {
  jpeg: 0xffd8,
  png: 0x89504e47,
  bmp: 0x424d,
}
const MAX_BYTES = 8192
const WINDOW_SIZE_PATTERN = /^(\d+)x(\d+)$/

export async function resolveTimedCache<T>(
  cache: TimedCache<T> | null,
  load: () => Promise<T>,
  key?: string,
): Promise<TimedCache<T>> {
  if (cache && (!key || cache.key === key) && Date.now() - cache.timestamp <= CACHE_TTL) {
    return cache
  }

  return {
    value: await load(),
    timestamp: Date.now(),
    key,
  }
}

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
      { screens: [WINDOW_SCREEN], item: item.playlist ? item : { ...item, options }, paused },
    ]
  }

  const playlists = new Map<string, Placement>()
  const wallpapers = new Map<string, Placement>()
  for (const [screen, { item }] of current) {
    if (screen === WINDOW_SCREEN) continue
    const groups = item.playlist ? playlists : wallpapers
    const key = item.playlist ?? item.options.backgroundId
    const group = groups.get(key)
    if (group) {
      group.screens.push(screen)
      continue
    }
    const options = { ...withCurrentSettings(item.options, settings), screen, windowed: undefined }
    groups.set(key, { screens: [screen], item: item.playlist ? item : { ...item, options } })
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

export const pickRandomWallpaper = (
  wallpapers: Wallpaper[],
  activeIds: ReadonlySet<string>,
): Wallpaper => {
  const unused = wallpapers.filter((wallpaper) => !activeIds.has(wallpaper.path))
  const pool = unused.length > 0 ? unused : wallpapers
  return pool[Math.floor(Math.random() * pool.length)]
}

export async function parseImageHeader(imagePath: string) {
  try {
    const file = await fs.open(imagePath, 'r')
    const buffer = Buffer.alloc(8192) // 8kb
    const { bytesRead } = await file.read(buffer, 0, MAX_BYTES, 0)
    await file.close()

    const res = { height: 0, width: 0 }

    if (matchHeader(buffer, 'png')) {
      // https://en.wikipedia.org/wiki/PNG#Examples
      const widthOffset = 16
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32BE(widthOffset)
      res.height = buffer.readUInt32BE(heightOffset)
    } else if (matchHeader(buffer, 'bmp')) {
      // BMP uses little endian
      const widthOffset = 18
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32LE(widthOffset)
      res.height = buffer.readUInt32LE(heightOffset)
    } else if (matchHeader(buffer, 'jpeg')) {
      // https://stackoverflow.com/questions/14414884
      let offset = 2
      while (offset < bytesRead - 8) {
        if (buffer[offset] !== 0xff) {
          offset++
          continue
        }
        const marker = buffer[offset + 1]

        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          const heightOffset = offset + 5
          const widthOffset = heightOffset + 2
          res.height = buffer.readUInt16BE(heightOffset)
          res.width = buffer.readUInt16BE(widthOffset)
          break
        }
        offset += 2 + buffer.readUInt16BE(offset + 2) // 2 + length segment, +2 so we skip the marker
      }
    }

    return res
  } catch {
    return { height: 0, width: 0 }
  }
}

function matchHeader(buffer: Buffer, imageType: ImageType) {
  const header = imageType === 'png' ? buffer.readUInt32BE(0) : buffer.readUInt16BE(0)
  return header === IMAGE_HEADERS_IDENTIFIERS[imageType]
}

export function expandPath(p: string): string {
  if (p.startsWith('~')) {
    return path.join(process.env.HOME ?? '', p.slice(1))
  }
  return p
}

export function parseWallpaperType(rawType?: string): WallpaperType {
  if (!rawType) return 'scene'
  const typeMap: Record<string, WallpaperType> = {
    scene: 'scene',
    video: 'video',
    web: 'web',
    application: 'application',
  }
  return typeMap[rawType.toLowerCase()] ?? 'scene'
}

// project.json contentrating holds the Steam rating tag (Everyone / Questionable / Mature)
export function parseContentRating(contentRating?: string): AgeRating | undefined {
  return AGE_RATING_VALUES.find((rating) => AGE_RATINGS[rating].workshopTag === contentRating)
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

export async function detectResolution(
  wallpaperPath: string,
): Promise<{ width: number; height: number }> {
  try {
    const files = await fs.readdir(wallpaperPath)

    // Look for video files first
    const videoFile = files.find((f) => {
      const file = f.toLowerCase()
      return (
        file.endsWith('.mp4') ||
        file.endsWith('.webm') ||
        file.endsWith('.avi') ||
        file.endsWith('.mkv')
      )
    })

    if (videoFile) {
      const videoPath = path.join(wallpaperPath, videoFile)
      const { stdout } = await hostExecFileAsync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        videoPath,
      ])
      const [w, h] = stdout.trim().split(',')
      if (w && h) {
        return { width: parseInt(w, 10), height: parseInt(h, 10) }
      }
    } else {
      // Look for image files (excluding preview thumbnails)
      const imageFile = files.find((f) => {
        const file = f.toLowerCase()
        return (
          (file.endsWith('.png') ||
            file.endsWith('.jpg') ||
            file.endsWith('.jpeg') ||
            file.endsWith('.bmp')) &&
          !file.includes('preview')
        )
      })

      if (imageFile) {
        const imagePath = path.join(wallpaperPath, imageFile)
        const { stdout } = await hostExecFileAsync('file', [imagePath])
        const match = stdout.match(/(\d+)\s*x\s*(\d+)/)
        if (match) {
          return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) }
        }
        return parseImageHeader(imagePath)
      }
    }
  } catch {
    // Keep 0x0 if detection fails
  }

  return { width: 0, height: 0 }
}
