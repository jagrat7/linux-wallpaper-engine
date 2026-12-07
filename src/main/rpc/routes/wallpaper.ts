import { Effect } from 'effect'
import type { ScanReportEntry } from '@wallpaperx/contracts/compatibility'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import {
  parseWallpaperKey,
  pickRandomWallpaper,
  steamWallpaperKey,
  wallpaperKey,
} from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  KIND_CAPABILITIES,
  type ActiveWallpaperEntry,
  type ApplyResult,
  type MutationResult,
  type WallpaperKind,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { CompatibilityService } from '../../services/compatibility'
import { ProviderService } from '../../services/providers/provider'
import { RendererService } from '../../services/renderers/renderer'
import { SettingsService } from '../../services/settings'
import { SupervisorService } from '../../services/supervisor/supervisor'
import { showOutcome } from '../../utils/supervisor'
import { listProperties, readProjectSummary } from '../../utils/wallpaper-properties'

export const WallpaperHandlers = WallpaperRpcs.toLayer(
  Effect.gen(function* () {
    const compatibility = yield* CompatibilityService
    const provider = yield* ProviderService
    const renderer = yield* RendererService
    const settings = yield* SettingsService
    const supervisor = yield* SupervisorService
    const run = Effect.runPromise

    const success = { success: true }

    // How long a wallpaper's overrides may keep changing before the screens start again with them
    const RESTART_DEBOUNCE_MS = 500
    let restartTimer: ReturnType<typeof setTimeout> | null = null

    // ── Showing wallpapers: the library names it, the supervisor shows it ──────

    // Last apply time, for the "recent" sort. A failure is logged, never failing the apply
    const stamp = (wallpaperId: WallpaperKey): Promise<void> =>
      run(provider.stampApplied(wallpaperId)).catch((error: unknown) =>
        console.error('Recording when a wallpaper was applied failed:', error),
      )

    // Show a wallpaper on `screen`, or on every connected screen. It replaces what
    // the screens showed and plays, even on a paused screen. Stamps it on success
    async function showWallpaper(
      wallpaperId: WallpaperKey,
      kind: WallpaperKind,
      screen?: string,
    ): Promise<MutationResult> {
      const result = await run(
        supervisor.dispatch({
          kind: 'show',
          placements: [
            { screens: screen ? [screen] : undefined, item: { kind, wallpaperId }, paused: false },
          ],
        }),
      )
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
      const wallpaper = await run(provider.claimWallpaper(backgroundId)).catch((error: unknown) => {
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
      const wallpapers = await run(provider.readLibrary({ settled: true }))
      if (wallpapers.length === 0) return { success: false, error: 'No wallpapers installed' }

      const showing = new Set(
        [...supervisor.screens().values()].map(({ item }) => item.wallpaperId),
      )
      const pick = pickRandomWallpaper(wallpapers, showing)
      const result = await showWallpaper(wallpaperKey(pick.provider, pick.id), pick.kind, screen)
      return { ...result, wallpaperTitle: pick.title }
    }

    async function stop(screen?: string | string[]): Promise<MutationResult> {
      const requested = screen === undefined ? [] : [screen].flat()
      const { stopped } = await run(
        supervisor.dispatch({
          kind: 'stop',
          screens: requested.length > 0 ? requested : undefined,
        }),
      )
      return { success: true, screens: stopped.length > 0 ? stopped : requested }
    }

    async function setPaused(paused: boolean, screen?: string | string[]): Promise<MutationResult> {
      const { changed, failed } = await run(
        supervisor.dispatch({
          kind: paused ? 'pause' : 'resume',
          screens: screen === undefined ? undefined : [screen].flat(),
        }),
      )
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
      const live = [...supervisor.screens()].filter(([, state]) => state.live)
      if (live.length === 0) return []
      const saved = await run(
        provider.findWallpapers(live.map(([, { item }]) => item.wallpaperId)),
      ).catch((error: unknown) => {
        console.error('Looking up what the screens show failed:', error)
        return []
      })
      const { defaultScaling } = await run(settings.loadSettings)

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
      [...supervisor.screens().values()].some(
        ({ live, item }) => live && item.wallpaperId === wallpaperId,
      )

    const restart = () => run(supervisor.dispatch({ kind: 'restart' }))

    async function saveWallpaperOverrides(
      wallpaperId: WallpaperKey,
      overrides: WallpaperOverrides,
    ): Promise<void> {
      await run(provider.saveOverrides(wallpaperId, overrides))
      if (!isShowing(wallpaperId)) return
      if (restartTimer) clearTimeout(restartTimer)
      restartTimer = setTimeout(() => {
        restart().catch((error: unknown) => console.error('Restarting the screens failed:', error))
      }, RESTART_DEBOUNCE_MS)
    }

    async function resetWallpaperOverrides(wallpaperId: WallpaperKey): Promise<void> {
      await run(provider.saveOverrides(wallpaperId, {}))
      if (isShowing(wallpaperId)) await restart()
    }

    // ── Compatibility ──────────────────────────────────────────────────────────

    async function scanReport(): Promise<ScanReportEntry[]> {
      const [report, wallpapers] = await Promise.all([
        run(compatibility.getScanReport),
        run(provider.readLibrary()),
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

    return {
      'wallpaper.getWallpapers': () =>
        provider.readCatalog({
          wallpaperEngineShowing: [...supervisor.screens().values()].some(
            ({ live, item }) => live && item.kind === 'wallpaper-engine',
          ),
        }),
      'wallpaper.invalidateCache': () =>
        Effect.sync(() => {
          provider.refreshLibrary()
          return success
        }),
      'wallpaper.remove': ({ id }) => provider.mutate({ kind: 'remove', id }),
      'wallpaper.getOverrides': ({ id }) => Effect.orDie(provider.readOverrides(id)),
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
        compatibility.setCompatibility(id, status).pipe(Effect.orDie, Effect.as(success)),
      'wallpaper.getCompatibilityMap': () => compatibility.getCompatibilityMap,
      'wallpaper.scanAll': () =>
        Effect.gen(function* () {
          // Only what is on disk now, so a wallpaper uninstalled since the last launch is not probed
          const wallpapers = yield* provider.readLibrary({ settled: true })
          // A still image has no Wallpaper Engine backend to probe
          const probed = wallpapers.filter(({ kind }) => KIND_CAPABILITIES[kind].compatibility)
          return yield* compatibility.scanAll(probed, (path) => run(renderer.probe(path)))
        }),
      'wallpaper.getScanProgress': () => Effect.sync(() => compatibility.getScanProgress()),
      'wallpaper.getScanReport': () => Effect.promise(scanReport),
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
