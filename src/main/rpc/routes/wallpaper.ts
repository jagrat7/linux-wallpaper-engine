import { Effect } from 'effect'
import type { ScanReportEntry } from '@wallpaperx/contracts/compatibility'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  parseWallpaperKey,
  steamWallpaperKey,
  wallpaperKey,
} from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  KIND_CAPABILITIES,
  type ActiveWallpaperEntry,
  type ApplyResult,
  type Catalog,
  type MutationResult,
  type WallpaperKind,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { backendService } from '../../services/backends/backend'
import { compatibilityService } from '../../services/compatibility'
import {
  claimWallpaper,
  PROVIDERS,
  providerSnapshots,
  findWallpapers,
  pickRandomWallpaper,
  readLibrary,
  readOverrides,
  readProjectSummary,
  refreshLibrary,
  removeWallpaper,
  rendererBackends,
  saveOverrides,
  stampApplied,
} from '../../services/providers/provider'
import {
  debugLog,
  detectRenderers,
  wallpaperEngineRenderer,
} from '../../services/renderers/renderer'
import { settingsService } from '../../services/settings'
import { showOutcome, supervisorService } from '../../services/supervisor/supervisor'
import { hostCommandExists } from '../../utils/host'
import { listProperties } from '../../utils/wallpaper-properties'

const success = { success: true }

// How long a wallpaper's overrides may keep changing before the screens start again with them
const RESTART_DEBOUNCE_MS = 500
let restartTimer: ReturnType<typeof setTimeout> | null = null

// The library, every provider with its status, wallpaper count and backends, and the
// renderers to pick from. A provider's backend for a kind is the renderer that draws it now
async function readCatalog(): Promise<Catalog> {
  const wallpaperEngineShowing = [...supervisorService.screens().values()].some(
    ({ live, item }) => live && item.kind === 'wallpaper-engine',
  )
  const [wallpapers, backends, renderers] = await Promise.all([
    readLibrary(),
    backendService.query(rendererBackends()),
    detectRenderers({ wallpaperEngineShowing }),
  ])
  const built = PROVIDERS.map((provider) => ({
    id: provider.descriptor.id,
    status: provider.status(),
  }))
  return {
    wallpapers,
    providers: providerSnapshots({ built, wallpapers, backends, renderers }),
    renderers,
  }
}

// ── Showing wallpapers: the library names it, the supervisor shows it ──────

// Last apply time, for the "recent" sort. A failure is logged, never failing the apply
const stamp = (wallpaperId: WallpaperKey): Promise<void> =>
  stampApplied(wallpaperId).catch((error: unknown) =>
    console.error('Recording when a wallpaper was applied failed:', error),
  )

// Show a wallpaper on `screen`, or on every connected screen. It replaces what
// the screens showed and plays, even on a paused screen. Stamps it on success
async function showWallpaper(
  wallpaperId: WallpaperKey,
  kind: WallpaperKind,
  screen?: string,
): Promise<MutationResult> {
  const result = await supervisorService.dispatch({
    kind: 'show',
    placements: [
      { screens: screen ? [screen] : undefined, item: { kind, wallpaperId }, paused: false },
    ],
  })
  const outcome = showOutcome(result)
  if (outcome.success) await stamp(wallpaperId)
  return outcome
}

// The UI names a wallpaper by its folder. The library gives the folder its id,
// and a Steam folder no scan has saved its row, so the screen can be saved and a
// failed first start recorded. When the database cannot be reached, a Steam
// folder is still named by its path
async function applyFolder(backgroundId: string, screen?: string): Promise<MutationResult> {
  const fromPath = (): { id: WallpaperKey; kind: WallpaperKind } | null => {
    const id = steamWallpaperKey(backgroundId)
    return id === null ? null : { id, kind: 'wallpaper-engine' }
  }
  const wallpaper = await claimWallpaper(backgroundId).catch((error: unknown) => {
    console.error(`Saving a row for ${backgroundId} failed:`, error)
    return fromPath()
  })
  if (wallpaper === null) {
    return { success: false, error: `No provider names the wallpaper at ${backgroundId}` }
  }
  return showWallpaper(wallpaper.id, wallpaper.kind, screen)
}

// An installed wallpaper, preferring one that is not already showing. Only what
// is on disk now: a wallpaper saved before its files went cannot play
async function applyRandom(screen?: string): Promise<ApplyResult> {
  const wallpapers = await readLibrary({ settled: true })
  if (wallpapers.length === 0) return { success: false, error: 'No wallpapers installed' }

  const showing = new Set(
    [...supervisorService.screens().values()].map(({ item }) => item.wallpaperId),
  )
  const pick = pickRandomWallpaper(wallpapers, showing)
  const result = await showWallpaper(wallpaperKey(pick.provider, pick.id), pick.kind, screen)
  return { ...result, wallpaperTitle: pick.title }
}

async function stop(screen?: string | string[]): Promise<MutationResult> {
  const requested = screen === undefined ? [] : [screen].flat()
  const { stopped } = await supervisorService.dispatch({
    kind: 'stop',
    screens: requested.length > 0 ? requested : undefined,
  })
  return { success: true, screens: stopped.length > 0 ? stopped : requested }
}

async function setPaused(paused: boolean, screen?: string | string[]): Promise<MutationResult> {
  const { changed, failed } = await supervisorService.dispatch({
    kind: paused ? 'pause' : 'resume',
    screens: screen === undefined ? undefined : [screen].flat(),
  })
  const reason = paused ? 'process is not running' : 'failed to resume frozen process'
  return {
    success: failed.length === 0,
    error: failed.length > 0 ? failed.map((s) => `${s}: ${reason}`).join('; ') : undefined,
    screens: changed.length > 0 ? changed : undefined,
  }
}

// What each screen with a running backend shows, named from the library. Never
// waits on a library scan; reads project.json only for a wallpaper no scan has saved
async function activeWallpapers(): Promise<ActiveWallpaperEntry[]> {
  const live = [...supervisorService.screens()].filter(([, state]) => state.live)
  if (live.length === 0) return []
  const saved = await findWallpapers(live.map(([, { item }]) => item.wallpaperId)).catch(
    (error: unknown) => {
      console.error('Looking up what the screens show failed:', error)
      return []
    },
  )
  const { defaultScaling } = await settingsService.loadSettings()

  const result: ActiveWallpaperEntry[] = []
  for (const [screen, { item, paused }] of live) {
    const wallpaper = saved.find(({ id }) => id === item.wallpaperId)
    const folder = wallpaper?.folder ?? ''
    const project =
      wallpaper?.title == null && folder !== '' ? await readProjectSummary(folder) : null
    result.push({
      screen,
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
}

// ── Overrides: saved with the library, read by the renderer at start ───────

// Whether a running backend shows wallpaper `wallpaperId`
const isShowing = (wallpaperId: WallpaperKey): boolean =>
  [...supervisorService.screens().values()].some(
    ({ live, item }) => live && item.wallpaperId === wallpaperId,
  )

const restart = () => supervisorService.dispatch({ kind: 'restart' })

async function saveWallpaperOverrides(
  wallpaperId: WallpaperKey,
  overrides: WallpaperOverrides,
): Promise<void> {
  await saveOverrides(wallpaperId, overrides)
  if (!isShowing(wallpaperId)) return
  if (restartTimer) clearTimeout(restartTimer)
  restartTimer = setTimeout(() => {
    restart().catch((error: unknown) => console.error('Restarting the screens failed:', error))
  }, RESTART_DEBOUNCE_MS)
}

async function resetWallpaperOverrides(wallpaperId: WallpaperKey): Promise<void> {
  await saveOverrides(wallpaperId, {})
  if (isShowing(wallpaperId)) await restart()
}

// ── Compatibility ──────────────────────────────────────────────────────────

async function scanReport(): Promise<ScanReportEntry[]> {
  const [report, wallpapers] = await Promise.all([
    compatibilityService.getScanReport(),
    readLibrary(),
  ])
  const titleMap = new Map(wallpapers.map((w) => [wallpaperKey(w.provider, w.id), w.title]))
  return report.map((entry) => ({
    ...entry,
    // A wallpaper no longer on disk is named by its provider's id, such as its Workshop id
    title:
      titleMap.get(entry.wallpaperId) ??
      parseWallpaperKey(entry.wallpaperId)?.id ??
      entry.wallpaperId,
  }))
}

export const WallpaperHandlers = WallpaperRpcs.toLayer({
  'wallpaper.checkBackend': () =>
    Effect.promise(async () => ({
      installed: await hostCommandExists(WALLPAPER_ENGINE_BACKEND.command),
    })),
  'wallpaper.getWallpapers': () => Effect.promise(readCatalog),
  'wallpaper.invalidateCache': () =>
    Effect.sync(() => {
      refreshLibrary()
      return success
    }),
  'wallpaper.remove': ({ id }) => Effect.promise(() => removeWallpaper(id)),
  'wallpaper.getOverrides': ({ id }) => Effect.promise(() => readOverrides(id)),
  'wallpaper.listProperties': ({ path }) => Effect.promise(() => listProperties(path)),
  'wallpaper.setWallpaper': ({ backgroundId, screen }) =>
    Effect.promise(() => applyFolder(backgroundId, screen)),
  'wallpaper.stopWalpaper': ({ screen }) => Effect.promise(() => stop(screen)),
  'wallpaper.pause': ({ screen }) => Effect.promise(() => setPaused(true, screen)),
  'wallpaper.resume': ({ screen }) => Effect.promise(() => setPaused(false, screen)),
  'wallpaper.random': ({ screen }) => Effect.promise(() => applyRandom(screen)),
  'wallpaper.getActiveWallpaper': () => Effect.promise(activeWallpapers),
  'wallpaper.saveOverrides': ({ id, overrides }) =>
    Effect.promise(() => saveWallpaperOverrides(id, overrides)).pipe(Effect.as(success)),
  'wallpaper.resetOverrides': ({ id }) =>
    Effect.promise(() => resetWallpaperOverrides(id)).pipe(Effect.as(success)),
  'wallpaper.setCompatibility': ({ id, status }) =>
    Effect.promise(() => compatibilityService.setCompatibility(id, status)).pipe(
      Effect.as(success),
    ),
  'wallpaper.getCompatibilityMap': () =>
    Effect.promise(() => compatibilityService.getCompatibilityMap()),
  'wallpaper.scanAll': () =>
    Effect.promise(async () => {
      // Only what is on disk now, so a wallpaper uninstalled since the last launch is not probed
      const wallpapers = await readLibrary({ settled: true })
      // A still image has no Wallpaper Engine backend to probe
      const probed = wallpapers.filter(({ kind }) => KIND_CAPABILITIES[kind].compatibility)
      return compatibilityService.scanAll(probed, (path) => wallpaperEngineRenderer.probe(path))
    }),
  'wallpaper.getScanProgress': () => Effect.sync(() => compatibilityService.getScanProgress()),
  'wallpaper.getScanReport': () => Effect.promise(scanReport),
  'wallpaper.abortScan': () =>
    Effect.sync(() => {
      compatibilityService.abortScan()
      return success
    }),
  'wallpaper.getDebugLogs': ({ screen }) =>
    Effect.sync(() => debugLog.read(screen) ?? { command: '', logs: [] }),
  'wallpaper.clearDebugLogs': ({ screen }) =>
    Effect.sync(() => {
      debugLog.clear(screen)
      return success
    }),
})
