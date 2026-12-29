import { Effect, FiberHandle } from 'effect'
import { app } from 'electron'
import type { ScanReportEntry } from '@wallpaperx/contracts/compatibility'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  isOffered,
  parseWallpaperKey,
  pickRandomWallpaper,
  steamWallpaperKey,
  wallpaperKey,
} from '@wallpaperx/wallpaper-key'
import {
  KIND_CAPABILITIES,
  type ActiveWallpaperEntry,
  type WallpaperKind,
  type WallpaperOverrides,
  type WallpaperProperty,
} from '@wallpaperx/contracts/wallpaper'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { BackendService } from '../../services/backends/backend'
import { CompatibilityService } from '../../services/compatibility'
import { PlaylistService } from '../../services/playlists/playlist'
import { ProviderService } from '../../services/providers/provider'
import { RendererService } from '../../services/renderers/renderer'
import { RotationService } from '../../services/rotation/rotation'
import { SettingsService } from '../../services/settings'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { SystemThemeService } from '../../services/system-theme/system-theme'
import { showOutcome } from '../../utils/supervisor'
import { shortcutIcon } from '../../utils/shortcut-icon'
import { listProperties, readProjectSummary } from '../../utils/wallpaper-properties'

// A refusal from the library, in its own words, as the result the UI shows
const refused = ({ message }: { message: string }) =>
  Effect.succeed({ success: false, error: message })

// The settings that pick something of the user's own
const NEEDS_SCENE_MEDIA: WallpaperProperty['type'][] = [
  'scenetexture',
  'usershortcut',
  'file',
  'directory',
]

export const WallpaperHandlers = WallpaperRpcs.toLayer(
  Effect.gen(function* () {
    const backends = yield* BackendService
    const compatibility = yield* CompatibilityService
    const playlists = yield* PlaylistService
    const provider = yield* ProviderService
    const renderer = yield* RendererService
    const rotation = yield* RotationService
    const settings = yield* SettingsService
    const supervisor = yield* SupervisorService
    const systemTheme = yield* SystemThemeService

    const success = { success: true }

    // How long a wallpaper's overrides may keep changing before the screens start again with them
    const RESTART_DEBOUNCE_MS = 500
    // The restart waiting for the overrides to stop changing; a new save starts the wait again
    const pendingRestart = yield* FiberHandle.make<void, never>()

    // ── Showing wallpapers: the library names it, the supervisor shows it ──────

    // Last apply time, for the "recent" sort. A failure is logged, never failing the apply
    const stamp = (wallpaperId: WallpaperKey) =>
      provider
        .stampApplied(wallpaperId)
        .pipe(
          Effect.catch((error) =>
            Effect.logError('Recording when a wallpaper was applied failed:', error),
          ),
        )

    // Show a wallpaper on `screen`, or on every connected screen. It replaces what
    // the screens showed and plays, even on a paused screen. Stamps it on success
    const showWallpaper = (wallpaperId: WallpaperKey, kind: WallpaperKind, screen?: string) =>
      Effect.gen(function* () {
        // A wallpaper applied by hand ends the playlist there, before any switch can land
        yield* rotation.dispatch({ kind: 'stop', screens: screen ? [screen] : undefined })
        const result = yield* Effect.orDie(
          supervisor.dispatch({
            kind: 'show',
            placements: [
              {
                screens: screen ? [screen] : undefined,
                item: { kind, wallpaperId },
                paused: false,
              },
            ],
          }),
        )
        const outcome = showOutcome(result)
        if (outcome.success) yield* stamp(wallpaperId)
        return outcome
      })

    // The UI names a wallpaper by its folder, and by its id when it knows it, as two
    // can share a folder. Without one, the library gives the folder its id, and a Steam
    // folder no scan has saved its row, so the screen can be saved and a failed first
    // start recorded. When the database cannot be reached, a Steam folder is still
    // named by its path
    const applyFolder = (backgroundId: string, screen?: string, chosen?: WallpaperKey) =>
      Effect.gen(function* () {
        const wallpaper = yield* provider.findWallpapers(chosen ? [chosen] : []).pipe(
          Effect.flatMap(([named]) =>
            named?.folder === backgroundId
              ? Effect.succeed(named)
              : provider.claimWallpaper(backgroundId),
          ),
          Effect.catch((error) =>
            Effect.map(Effect.logError(`Saving a row for ${backgroundId} failed:`, error), () => {
              const id = steamWallpaperKey(backgroundId)
              return id === null ? null : { id, kind: 'wallpaper-engine' as const }
            }),
          ),
        )
        if (wallpaper === null) {
          return { success: false, error: `No provider names the wallpaper at ${backgroundId}` }
        }
        return yield* showWallpaper(wallpaper.id, wallpaper.kind, screen)
      })

    // An installed wallpaper, preferring one that is not already showing. Only what
    // is on disk now: a wallpaper saved before its files went cannot play. In window
    // mode, only one that can open in the window
    const applyRandom = (screen?: string) =>
      Effect.gen(function* () {
        const { name: theme } = yield* systemTheme.getTheme()
        const installed = (yield* provider.readLibrary({ settled: true })).filter((wallpaper) =>
          isOffered(wallpaper, theme),
        )
        if (installed.length === 0) return { success: false, error: 'No wallpapers installed' }
        const { windowMode } = yield* settings.loadSettings
        const wallpapers = windowMode
          ? installed.filter(({ kind }) => KIND_CAPABILITIES[kind].windowed)
          : installed
        if (wallpapers.length === 0) {
          return { success: false, error: 'No installed wallpaper can open in window mode' }
        }

        const showing = new Set(
          [...supervisor.screens().values()].map(({ item }) => item.wallpaperId),
        )
        const pick = pickRandomWallpaper(wallpapers, showing)
        const result = yield* showWallpaper(wallpaperKey(pick.provider, pick.id), pick.kind, screen)
        return { ...result, wallpaperTitle: pick.title, wallpaperKind: pick.kind }
      })

    const stop = (screen?: string | string[]) =>
      Effect.gen(function* () {
        const requested = screen === undefined ? [] : [screen].flat()
        const screens = requested.length > 0 ? requested : undefined
        yield* rotation.dispatch({ kind: 'stop', screens })
        const { stopped } = yield* Effect.orDie(supervisor.dispatch({ kind: 'stop', screens }))
        return { success: true, screens: stopped.length > 0 ? stopped : requested }
      })

    // A screen playing a playlist pauses through its rotation, which stops its clock too
    const setPaused = (paused: boolean, screen?: string | string[]) =>
      Effect.gen(function* () {
        const kind = paused ? 'pause' : 'resume'
        const targets =
          screen === undefined ? [...supervisor.screens().keys()] : [...new Set([screen].flat())]
        const rotating = rotation.rotations()
        const rotated = yield* rotation.dispatch({
          kind,
          screens: targets.filter((key) => rotating.has(key)),
        })
        const supervised = yield* Effect.orDie(
          supervisor.dispatch({ kind, screens: targets.filter((key) => !rotating.has(key)) }),
        )
        const changed = [...rotated.changed, ...supervised.changed]
        const failed = [...rotated.failed.map((failure) => failure.screen), ...supervised.failed]
        const reason = paused ? 'process is not running' : 'failed to resume frozen process'
        return {
          success: failed.length === 0,
          error: failed.length > 0 ? failed.map((s) => `${s}: ${reason}`).join('; ') : undefined,
          screens: changed.length > 0 ? changed : undefined,
        }
      })

    // What each screen with a running backend shows, named from the library. Never
    // waits on a library scan; reads project.json only for a wallpaper no scan has saved
    const activeWallpapers = Effect.gen(function* () {
      const live = [...supervisor.screens()].filter(([, state]) => state.live)
      if (live.length === 0) return []
      const saved = yield* provider
        .findWallpapers(live.map(([, { item }]) => item.wallpaperId))
        .pipe(
          Effect.catch((error) =>
            Effect.as(Effect.logError('Looking up what the screens show failed:', error), []),
          ),
        )
      const { defaultScaling } = yield* settings.loadSettings

      const result: ActiveWallpaperEntry[] = []
      for (const [screen, { item, paused }] of live) {
        const wallpaper = saved.find(({ id }) => id === item.wallpaperId)
        const folder = wallpaper?.folder ?? ''
        const project =
          wallpaper?.title == null && folder !== '' ? yield* readProjectSummary(folder) : null
        result.push({
          screen,
          wallpaperId: item.wallpaperId,
          wallpaper: { backgroundId: folder, screen, scaling: defaultScaling },
          ...(item.playlistId && { playlistId: item.playlistId }),
          title:
            wallpaper?.title ??
            project?.title ??
            folder.split('/').findLast(Boolean) ??
            parseWallpaperKey(item.wallpaperId)?.id ??
            'Unknown',
          thumbnail: wallpaper?.thumbnail ?? project?.thumbnail ?? '',
          paused,
        })
      }
      return result
    })

    // ── Overrides: saved with the library, read by the renderer at start ───────

    // Whether a running backend shows wallpaper `wallpaperId`
    const isShowing = (wallpaperId: WallpaperKey): boolean =>
      [...supervisor.screens().values()].some(
        ({ live, item }) => live && item.wallpaperId === wallpaperId,
      )

    const saveWallpaperOverrides = (wallpaperId: WallpaperKey, overrides: WallpaperOverrides) =>
      Effect.gen(function* () {
        yield* Effect.orDie(provider.saveOverrides(wallpaperId, overrides))
        if (!isShowing(wallpaperId)) return
        yield* FiberHandle.run(
          pendingRestart,
          Effect.sleep(RESTART_DEBOUNCE_MS).pipe(
            Effect.andThen(supervisor.dispatch({ kind: 'restart', wallpaperId })),
            Effect.catch((error) => Effect.logError('Restarting the screens failed:', error)),
            Effect.asVoid,
          ),
        )
      })

    const resetWallpaperOverrides = (wallpaperId: WallpaperKey) =>
      Effect.gen(function* () {
        yield* Effect.orDie(provider.saveOverrides(wallpaperId, {}))
        if (isShowing(wallpaperId)) {
          yield* Effect.orDie(supervisor.dispatch({ kind: 'restart', wallpaperId }))
        }
      })

    // ── Compatibility ──────────────────────────────────────────────────────────

    const scanReport = Effect.gen(function* () {
      const [report, wallpapers] = yield* Effect.all(
        [Effect.orDie(compatibility.getScanReport), provider.readLibrary()],
        { concurrency: 'unbounded' },
      )
      const titleMap = new Map(wallpapers.map((w) => [wallpaperKey(w.provider, w.id), w.title]))
      return report.map((entry): ScanReportEntry => ({
        ...entry,
        // A wallpaper no longer on disk is named by its provider's id, such as its Workshop id
        title:
          titleMap.get(entry.wallpaperId) ??
          parseWallpaperKey(entry.wallpaperId)?.id ??
          entry.wallpaperId,
      }))
    })

    return {
      'wallpaper.getWallpapers': () =>
        provider.readCatalog({
          wallpaperEngineShowing: [...supervisor.screens().values()].some(
            ({ live, item }) => live && item.kind === 'wallpaper-engine',
          ),
        }),
      'wallpaper.invalidateCache': () => Effect.as(provider.refreshLibrary(), success),
      'wallpaper.remove': ({ id }) =>
        provider.mutate({ kind: 'remove', id }).pipe(Effect.catchTag('ProviderRejected', refused)),
      'wallpaper.getOverrides': ({ id }) => Effect.orDie(provider.readOverrides(id)),
      'wallpaper.listProperties': ({ path }) =>
        Effect.gen(function* () {
          const assetsDir =
            settings.getSetting('assetsDir') ?? (yield* playlists.resolveWallpaperEngineAssetsDir())
          const properties = yield* listProperties(path, { locale: app.getLocale(), assetsDir })
          // An older renderer ignores what the user picks for these
          const engine = (yield* backends.query([WALLPAPER_ENGINE_BACKEND])).get(
            WALLPAPER_ENGINE_BACKEND.command,
          )
          return engine?.accepts?.includes('scene-media')
            ? properties
            : properties.filter(({ type }) => !NEEDS_SCENE_MEDIA.includes(type))
        }),
      'wallpaper.getShortcutIcon': ({ path }) => shortcutIcon(path),
      'wallpaper.setWallpaper': ({ backgroundId, id, screen }) =>
        applyFolder(backgroundId, screen, id),
      'wallpaper.stopWalpaper': ({ screen }) => stop(screen),
      'wallpaper.pause': ({ screen }) => setPaused(true, screen),
      'wallpaper.resume': ({ screen }) => setPaused(false, screen),
      'wallpaper.random': ({ screen }) => applyRandom(screen),
      'wallpaper.getActiveWallpaper': () => activeWallpapers,
      'wallpaper.saveOverrides': ({ id, overrides }) =>
        Effect.as(saveWallpaperOverrides(id, overrides), success),
      'wallpaper.resetOverrides': ({ id }) => Effect.as(resetWallpaperOverrides(id), success),
      'wallpaper.setCompatibility': ({ id, status }) =>
        compatibility.setCompatibility(id, status).pipe(Effect.orDie, Effect.as(success)),
      'wallpaper.getCompatibilityMap': () => compatibility.getCompatibilityMap,
      'wallpaper.scanAll': () =>
        Effect.gen(function* () {
          // Only what is on disk now, so a wallpaper uninstalled since the last launch is not probed
          const wallpapers = yield* provider.readLibrary({ settled: true })
          // A still image has no Wallpaper Engine backend to probe
          const probed = wallpapers.filter(({ kind }) => KIND_CAPABILITIES[kind].compatibility)
          return yield* compatibility.scanAll(probed, (path) => renderer.probe(path))
        }),
      'wallpaper.getScanProgress': () => Effect.sync(() => compatibility.getScanProgress()),
      'wallpaper.getScanReport': () => scanReport,
      'wallpaper.abortScan': () =>
        Effect.sync(() => {
          compatibility.abortScan()
          return success
        }),
      'wallpaper.getDebugLogs': ({ screen }) =>
        Effect.sync(() => renderer.debugLog.read(screen) ?? { command: '', logs: [] }),
      'wallpaper.clearDebugLogs': ({ screen }) =>
        Effect.sync(() => {
          renderer.debugLog.clear(screen)
          return success
        }),
    }
  }),
)
