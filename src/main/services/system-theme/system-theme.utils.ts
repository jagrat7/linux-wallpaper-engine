import { existsSync, readFileSync, watch } from 'node:fs'
import path from 'node:path'
import { Effect, FiberSet, Queue, Stream } from 'effect'
import { hostExecAsync } from '../../utils/host'
import type { SystemThemePlatform } from './system-theme.interface'
import type { SystemTheme, SystemThemePalette, ThemeScheme } from '@wallpaperx/contracts/theme'
import type { DesktopThemeProvider } from './system-theme.types'

/** How long theme file changes may keep coming before the theme is read again. */
export const WATCH_DEBOUNCE_MS = 100

type ElectronNativeTheme = typeof import('electron').nativeTheme
type ElectronSystemPreferences = typeof import('electron').systemPreferences

const PORTAL_DESTINATION = 'org.freedesktop.portal.Desktop'
const PORTAL_PATH = '/org/freedesktop/portal/desktop'
const PORTAL_INTERFACE = 'org.freedesktop.portal.Settings'
const PORTAL_NAMESPACE = 'org.freedesktop.appearance'

export const electronTheme = {
  createPlatform(
    nativeTheme: ElectronNativeTheme,
    systemPreferences: ElectronSystemPreferences,
  ): SystemThemePlatform {
    return {
      readScheme: () => (nativeTheme.shouldUseDarkColors ? 'dark' : 'light'),
      subscribe(onChange) {
        nativeTheme.on('updated', onChange)
        systemPreferences.on('accent-color-changed', onChange)
        return () => {
          nativeTheme.off('updated', onChange)
          systemPreferences.off('accent-color-changed', onChange)
        }
      },
    }
  },
}

export const portal = {
  async readSetting(setting: string): Promise<string | null> {
    const commands = [
      `gdbus call --session --dest ${PORTAL_DESTINATION} --object-path ${PORTAL_PATH} --method ${PORTAL_INTERFACE}.Read ${PORTAL_NAMESPACE} ${setting}`,
      `busctl --user call ${PORTAL_DESTINATION} ${PORTAL_PATH} ${PORTAL_INTERFACE}.Read ss ${PORTAL_NAMESPACE} ${setting}`,
      `dbus-send --session --print-reply --dest=${PORTAL_DESTINATION} ${PORTAL_PATH} ${PORTAL_INTERFACE}.Read string:${PORTAL_NAMESPACE} string:${setting}`,
    ]

    for (const command of commands) {
      try {
        return (await hostExecAsync(command)).stdout
      } catch {
        continue
      }
    }
    return null
  },

  parseScheme(source: string | null): ThemeScheme | null {
    const value = source?.match(/(?:uint32|\bu)\s+(\d+)/)?.[1]
    if (value === '1') return 'dark'
    if (value === '2') return 'light'
    return null
  },

  parseAccent(source: string | null): string | null {
    if (source === null) return null
    const tuple =
      source.match(/\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/) ??
      source.match(/\(ddd\)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/)
    if (tuple !== null) {
      const channels = tuple.slice(1, 4).map(Number)
      return channels.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)
        ? `color(srgb ${channels.join(' ')})`
        : null
    }

    const values = Array.from(source.matchAll(/double\s+([\d.]+)/g))
      .slice(0, 3)
      .map((match) => Number(match[1]))
    return values.length === 3 &&
      values.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)
      ? `color(srgb ${values.join(' ')})`
      : null
  },
}

/** Each change `platform` reports, while the stream runs. */
export const platformChanges = (platform: SystemThemePlatform): Stream.Stream<void> =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => platform.subscribe(() => Queue.offerUnsafe(queue, undefined))),
      (unsubscribe) => Effect.sync(unsubscribe),
    ),
  )

/** Whether two reads of the theme give the same scheme and palette. */
export const sameTheme = (a: SystemTheme, b: SystemTheme): boolean =>
  JSON.stringify(a) === JSON.stringify(b)

export const readText = (filePath: string): string | null => {
  try {
    return readFileSync(filePath, 'utf8')
  } catch {
    return null
  }
}

const warnWatchFailed = (error: unknown) =>
  Effect.logWarning('Failed to watch system theme:', error)

/**
 * Each change to one of `filePaths`, while the stream runs. Their folders are
 * watched, so a file replaced by a rename counts too; a folder that does not
 * exist is left out. A folder that cannot be watched, or a watch that fails
 * later, logs a warning and the other watches go on. They close when the stream ends.
 */
export const themeFileChanges = (filePaths: readonly string[]): Stream.Stream<void> =>
  Stream.callback<void>((queue) =>
    Effect.gen(function* () {
      // A watch's later failure comes from Node's callback; its warning runs in the stream's scope
      const runWarning = yield* FiberSet.makeRuntime()
      const filesByDirectory = new Map<string, Set<string>>()
      filePaths.forEach((filePath) => {
        const directory = path.dirname(filePath)
        if (!existsSync(directory)) return
        const fileNames = filesByDirectory.get(directory) ?? new Set<string>()
        fileNames.add(path.basename(filePath))
        filesByDirectory.set(directory, fileNames)
      })

      for (const [directory, fileNames] of filesByDirectory) {
        yield* Effect.acquireRelease(
          Effect.try({
            try: () => {
              const watcher = watch(directory, (_, fileName) => {
                if (fileName === null || fileNames.has(fileName))
                  Queue.offerUnsafe(queue, undefined)
              })
              watcher.on('error', (error) => runWarning(warnWatchFailed(error)))
              return watcher
            },
            catch: (error) => error,
          }),
          (watcher) => Effect.sync(() => watcher.close()),
        ).pipe(Effect.catch(warnWatchFailed))
      }
    }),
  )

export const subtleSidebarColor = (
  accent: string | undefined,
  background?: string,
): string | undefined =>
  accent === undefined
    ? undefined
    : `color-mix(in oklch, ${accent} 22%, ${background ?? 'var(--sidebar)'})`

export const inferScheme = (background: string | undefined): ThemeScheme | null => {
  if (background === undefined) return null
  const hex = background.match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})/i)
  const functional = background.match(/(?:rgb|color\(srgb)\(?\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/)
  const channels =
    hex !== null
      ? hex.slice(1).map((value) => Number.parseInt(value, 16) / 255)
      : functional?.slice(1).map(Number)
  if (channels === undefined || channels.length < 3) return null
  const [red, green, blue] = channels.map((value) => (value > 1 ? value / 255 : value))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 0.5 ? 'dark' : 'light'
}

export const normalizeSystemThemePalette = (
  palette: SystemThemePalette | null,
): SystemThemePalette | null => {
  if (palette === null) return null
  const normalized = Object.fromEntries(
    Object.entries(palette).filter(
      (entry): entry is [string, string] =>
        typeof entry[1] === 'string' && entry[1].trim().length > 0,
    ),
  ) as SystemThemePalette
  return Object.keys(normalized).length === 0 ? null : normalized
}

export const detectSystemTheme = async (
  provider: DesktopThemeProvider | undefined,
  platformScheme: ThemeScheme | null = null,
): Promise<SystemTheme> => {
  const [schemeSource, accentSource] = await Promise.all([
    portal.readSetting('color-scheme'),
    portal.readSetting('accent-color'),
  ])
  const accent = portal.parseAccent(accentSource)
  const portalScheme = portal.parseScheme(schemeSource)
  const palette = normalizeSystemThemePalette(provider?.readPalette() ?? null)
  const portalPalette: SystemThemePalette | null =
    accent === null
      ? null
      : {
          primary: accent,
          accent,
          ring: accent,
          sidebarPrimary: subtleSidebarColor(accent),
          sidebarRing: accent,
        }
  const mergedPalette =
    palette === null
      ? portalPalette
      : portalPalette === null
        ? palette
        : { ...portalPalette, ...palette }

  return {
    scheme: portalScheme ?? platformScheme ?? inferScheme(palette?.background) ?? 'dark',
    palette: mergedPalette,
  }
}
