export type {
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  MutationResult,
} from './wallpaper.types'
import { displayService } from '../display'
import { settingsService } from '../settings'
import { supervisorService } from '../supervisor/supervisor'
import { debugLog, WINDOW_SCREEN } from '../renderers/renderer'
import { PROVIDERS } from '../providers/provider'
import { databaseService } from '../database/database'
import type { ProviderId, WallpaperKey } from '../../../shared/contracts/provider'
import {
  type ApplyWallpaperOptions,
  type ScreenItem,
  type Wallpaper,
  type WallpaperOverrides,
} from '../../../shared/contracts/wallpaper'
import { invalidationService } from '../invalidation'
import { playlistService } from '../playlists/playlist'
import {
  readProjectSummary,
  buildApplyOptions,
  pickRandomWallpaper,
  reapplyPlacements,
  applyOutcome,
  reapplyOutcome,
  sortByTitle,
} from './wallpaper.utils'
import {
  claimWallpaperId,
  firstOnDisk,
  libraryOnDisk,
  readOverrides,
  saveOverrides,
  saveScans,
  stampApplied,
  wallpaperIdAt,
  wallpapersAt,
} from './wallpaper.sql'
import type { IWallpaperService } from './wallpaper.interface'
import type {
  MutationResult,
  ActiveWallpaperEntry,
  ApplyResult,
  ApplyTarget,
  OverrideMutation,
  ServiceAction,
  DebugInfo,
} from './wallpaper.types'

/**
 * What the library holds and what each screen shows. The library is answered
 * from the database, which each provider's scan reconciles in the background
 * (docs/adr/0005-sqlite-through-effect-sql.md). Turns each request into
 * a supervisor command: apply, random, playlists, reapply and restore are
 * `show`; stop, pause and resume are their own commands. The supervisor
 * restarts what shared a backend, pauses again and forgets failed screens.
 */
class WallpaperService implements IWallpaperService {
  private static instance: WallpaperService | null = null

  // The reconcile in progress, shared by every read until it settles
  private reconciling: Promise<void> | null = null
  // The reconcile that runs once the current one settles, shared by every request meanwhile
  private followUp: Promise<void> | null = null
  // The fresh reconcile Refresh started, which the next library read waits for
  private refreshing: Promise<void> | null = null
  // The scan each provider last answered with, once saved. A provider answers with the
  // same array while it remembers its scan, so an unchanged one is not compared again
  private savedScans = new Map<ProviderId, readonly Wallpaper[]>()
  private reapplyTimer: ReturnType<typeof setTimeout> | null = null
  private supervisor = supervisorService
  // Until restore has run, a saved screen with no backend is about to get one
  private restored = false

  private constructor() {}

  static getInstance(): WallpaperService {
    if (!WallpaperService.instance) {
      WallpaperService.instance = new WallpaperService()
    }
    return WallpaperService.instance
  }

  // ── Reads ──────────────────────────────────────────────────────────────

  async catalog(options: { settled?: boolean } = {}): Promise<{ wallpapers: Wallpaper[] }> {
    return { wallpapers: await this.library(options) }
  }

  async getActive(): Promise<ActiveWallpaperEntry[]> {
    const paths = [...this.supervisor.screens().values()].map(
      ({ item }) => item.options.backgroundId,
    )
    const saved = await databaseService
      .run(wallpapersAt([...new Set(paths)]))
      .catch((error: unknown) => {
        console.error('Looking up what the screens show failed:', error)
        return []
      })
    return this.getActiveWithTitles(saved)
  }

  // ── Mutations ──────────────────────────────────────────────────────────

  async apply(target: ApplyTarget): Promise<ApplyResult> {
    switch (target.kind) {
      case 'wallpaper':
        return this.applyWallpaper(
          buildApplyOptions(await settingsService.loadSettings(), target.options),
        )
      case 'random':
        return this.applyRandom(target.screen)
      case 'playlist':
        return this.startPlaylist(
          target.id,
          target.screens,
          target.stampLastApplied,
          target.paused ?? false,
        )
      case 'reapply':
        return this.reapply()
      case 'restore':
        return this.restore()
    }
    throw new Error('Unsupported wallpaper apply target', { cause: target satisfies never })
  }

  async stop(targetScreen?: string | string[]): Promise<MutationResult> {
    const settings = await settingsService.loadSettings()
    const requested = Array.isArray(targetScreen)
      ? targetScreen
      : targetScreen
        ? [targetScreen]
        : []
    // In window mode one windowed backend stands in for the screens; no screens means all
    const screens =
      requested.length === 0
        ? undefined
        : settings.windowMode
          ? [...requested, WINDOW_SCREEN]
          : requested
    const { stopped } = await this.supervisor.dispatch({ kind: 'stop', screens })
    invalidationService.emit('wallpaper.stopped')
    return { success: true, screens: stopped.length > 0 ? stopped : requested }
  }

  async setPaused(paused: boolean, screen?: string | string[]): Promise<MutationResult> {
    const screens = screen === undefined ? undefined : [screen].flat()
    const { changed, failed } = await this.supervisor.dispatch({
      kind: paused ? 'pause' : 'resume',
      screens,
    })
    if (changed.length > 0) {
      invalidationService.emit(paused ? 'wallpaper.paused' : 'wallpaper.resumed')
    }
    const reason = paused ? 'process is not running' : 'failed to resume frozen process'
    return {
      success: failed.length === 0,
      error: failed.length > 0 ? failed.map((s) => `${s}: ${reason}`).join('; ') : undefined,
      screens: changed.length > 0 ? changed : undefined,
    }
  }

  // ── Private: apply kinds ───────────────────────────────────────────────

  /**
   * Show a wallpaper on `options.screen`, or on every connected screen. It
   * replaces what the screens showed and plays, even on a paused screen. In
   * window mode it goes into the one window. Stamps it on success.
   */
  private async applyWallpaper(options: ApplyWallpaperOptions): Promise<MutationResult> {
    const screens = options.windowed ? [WINDOW_SCREEN] : await this.targetScreens(options.screen)
    await this.claimRow(options.backgroundId)
    const item: ScreenItem = { kind: 'wallpaper-engine', options }
    const result = await this.supervisor.dispatch({
      kind: 'show',
      placements: [{ screens, item, paused: false }],
    })
    const outcome = applyOutcome(result, screens)
    if (outcome.success) {
      invalidationService.emit('wallpaper.applied')
      await this.stampApplied(options.backgroundId)
    }
    return outcome
  }

  /** The one screen asked for, or every connected screen. */
  private async targetScreens(screen?: string): Promise<string[]> {
    if (screen) return [screen]
    try {
      return (await displayService.detectDisplays()).map((display) => display.name)
    } catch {
      return ['eDP-1']
    }
  }

  /** Apply an installed wallpaper, preferring one that is not already showing. */
  private async applyRandom(screen?: string): Promise<ApplyResult> {
    // Only what is on disk now: a wallpaper saved before its files went cannot play
    const wallpapers = await this.library({ settled: true })
    if (wallpapers.length === 0) return { success: false, error: 'No wallpapers installed' }

    const activeIds = new Set(
      [...this.supervisor.screens().values()].map((active) => active.item.options.backgroundId),
    )
    const pick = pickRandomWallpaper(wallpapers, activeIds)
    const settings = await settingsService.loadSettings()
    const result = await this.applyWallpaper(
      buildApplyOptions(settings, { backgroundId: pick.path, screen }),
    )
    return { ...result, wallpaperTitle: pick.title }
  }

  /**
   * Start playlist `id` on `screens`, replacing whatever they showed. A playlist
   * the user starts plays, even on a screen that was paused, unless `paused`. The screens
   * remember it by name until screen state moves to the database. The playlist
   * runner builds its command line; in window mode it draws the one window.
   */
  private async startPlaylist(
    id: string,
    screens: string[],
    stampLastApplied: boolean,
    paused: boolean,
  ): Promise<MutationResult> {
    const playlist = await playlistService.getPlaylist({ id })
    if (!playlist) return { success: false, error: 'Playlist not found' }
    if (playlist.items.length === 0) return { success: false, error: 'Playlist has no wallpapers' }

    const { windowMode } = await settingsService.loadSettings()
    const keys = windowMode ? [WINDOW_SCREEN] : screens
    const item: ScreenItem = {
      kind: 'wallpaper-engine',
      options: {
        backgroundId: '',
        screen: !windowMode && screens.length === 1 ? screens[0] : undefined,
      },
      playlist: playlist.name,
    }
    const result = await this.supervisor.dispatch({
      kind: 'show',
      // Inside the queue, just before the start: stamping shuffles a random
      // playlist's saved order, which the runner writes for the backend then
      placements: async () => {
        if (stampLastApplied) await playlistService.stampLastApplied(id)
        return [{ screens: keys, item: await this.withCurrentLead(item), paused }]
      },
    })
    const outcome = applyOutcome(result, keys)
    if (outcome.success) invalidationService.emit('wallpaper.applied')
    return outcome
  }

  /**
   * `item` led by the folder of its playlist's first installed wallpaper as it
   * is now, which is where the playlist runner starts. When none has a folder,
   * as on the first launch after the playlist import, which saved its items
   * before any scan, it waits for the library to be scanned and saved first.
   * A plain wallpaper, or a playlist that is gone or has nothing installed,
   * keeps its item; the start then fails and forgets the screen.
   */
  private async withCurrentLead(item: ScreenItem): Promise<ScreenItem> {
    if (!item.playlist) return item
    const playlist = await playlistService.getPlaylist({ name: item.playlist })
    if (!playlist) return item
    try {
      let lead = await databaseService.run(firstOnDisk(playlist.items))
      if (!lead) {
        await this.reconcile().catch((error: unknown) =>
          console.error('Saving the library scan failed:', error),
        )
        lead = await databaseService.run(firstOnDisk(playlist.items))
      }
      return lead ? { ...item, options: { ...item.options, backgroundId: lead.path } } : item
    } catch (error) {
      console.error(`Finding where playlist ${playlist.name} starts failed:`, error)
      return item
    }
  }

  /**
   * Bring back the wallpapers saved from the last run. Main calls this once,
   * after this instance holds the single-instance lock, so a second launch
   * never restores on top of the first. The supervisor clears backends a
   * crashed run left behind before starting them again.
   */
  private async restore(): Promise<MutationResult> {
    try {
      if (this.supervisor.screens().size === 0) return { success: true }
      return await this.reapply()
    } finally {
      this.restored = true
    }
  }

  /** Start every screen again with the current settings, keeping paused screens paused. */
  private async reapply(): Promise<MutationResult> {
    const result = await this.supervisor.dispatch({
      kind: 'show',
      replace: true,
      placements: async (current) => {
        const placements = reapplyPlacements(current, await settingsService.loadSettings())
        return Promise.all(
          placements.map(async (placement) => ({
            ...placement,
            item: await this.withCurrentLead(placement.item),
          })),
        )
      },
    })
    invalidationService.emit('wallpaper.applied')
    return reapplyOutcome(result)
  }

  // ── Overrides ──────────────────────────────────────────────────────────

  async overrides(mutation: OverrideMutation): Promise<WallpaperOverrides | void> {
    switch (mutation.op) {
      case 'get':
        return databaseService.run(readOverrides(mutation.wallpaperId))

      case 'save':
        await databaseService.run(
          saveOverrides(mutation.wallpaperId, mutation.overrides, Date.now()),
        )
        if (await this.isShowing(mutation.wallpaperId)) this.debouncedReapply()
        return

      case 'reset':
        await databaseService.run(saveOverrides(mutation.wallpaperId, {}, Date.now()))
        if (await this.isShowing(mutation.wallpaperId)) await this.reapply()
        return
    }
  }

  // Whether a running backend shows wallpaper `wallpaperId`
  private async isShowing(wallpaperId: WallpaperKey): Promise<boolean> {
    const paths = new Set(
      [...this.supervisor.screens().values()]
        .filter(({ live }) => live)
        .map(({ item }) => item.options.backgroundId),
    )
    for (const backgroundId of paths) {
      if ((await databaseService.run(wallpaperIdAt(backgroundId))) === wallpaperId) return true
    }
    return false
  }

  // A row for a Steam folder no scan has saved, so the compatibility check can
  // record even a failed first start. A failure is logged, never failing the apply
  private async claimRow(backgroundId: string): Promise<void> {
    try {
      await databaseService.run(claimWallpaperId(backgroundId))
    } catch (error) {
      console.error(`Saving a row for ${backgroundId} failed:`, error)
    }
  }

  // Last apply time, for the "recent" sort. A failure is logged, never failing the apply
  private async stampApplied(backgroundId: string): Promise<void> {
    try {
      if (await databaseService.run(stampApplied(backgroundId, Date.now()))) {
        invalidationService.emit('wallpaper.getWallpapers')
      } else {
        console.warn(`Not recording the apply of ${backgroundId}: no provider names it`)
      }
    } catch (error) {
      console.error('Recording when a wallpaper was applied failed:', error)
    }
  }

  // ── Diagnose ───────────────────────────────────────────────────────────

  async diagnose(action: ServiceAction): Promise<DebugInfo | MutationResult | void> {
    switch (action.kind) {
      case 'getLogs':
        return debugLog.read(action.screen) ?? { command: '', logs: [] }

      case 'clearLogs':
        debugLog.clear(action.screen)
        return

      case 'invalidateCache':
        // Not awaited: the next catalog read waits for this refresh, so the UI shows
        // it is fetching while the scans run, and a failed one is logged there
        this.refreshing = this.reconcile({ fresh: true })
        this.refreshing.catch((error: unknown) =>
          console.error('Refreshing the library failed:', error),
        )
        return
    }
  }

  // ── Private: catalog ───────────────────────────────────────────────────

  /**
   * The library by title, from the database. Every read starts a reconcile in the
   * background. A read waits for it when the database lists nothing on disk, as
   * on the first launch, and for a refresh in progress. A `settled` read always
   * waits, so it holds only what is on disk now. When the database cannot be read,
   * or the save it waits for fails, the scans answer, as before the database.
   */
  private async library(options: { settled?: boolean } = {}): Promise<Wallpaper[]> {
    const refreshing = this.refreshing
    this.refreshing = null
    // A provider whose fresh scan failed keeps its saved rows; diagnose logged the error
    if (refreshing) await refreshing.catch(() => {})
    const reconcile = this.reconcile()
    reconcile.catch((error: unknown) => console.error('Saving the library scan failed:', error))
    try {
      if (options.settled) await reconcile
      const saved = await databaseService.run(libraryOnDisk)
      if (saved.length > 0) return sortByTitle(saved)
      await reconcile
      return sortByTitle(await databaseService.run(libraryOnDisk))
    } catch (error) {
      console.error('Reading the library from the database failed, scanning instead:', error)
      return sortByTitle((await this.scan()).flatMap((scan) => scan.wallpapers))
    }
  }

  /**
   * Saves what every provider's scan found and announces `wallpaper.getWallpapers`
   * when that changed the library. A provider whose scan fails keeps its saved rows.
   * A request while one runs gets one more after it: the read behind it may follow
   * a change on disk that the running scan started too early to see.
   */
  private reconcile(options: { fresh?: boolean } = {}): Promise<void> {
    const running = this.reconciling
    if (running && !options.fresh) {
      this.followUp ??= running
        .catch(() => {})
        .then(() => {
          this.followUp = null
          return this.reconcile()
        })
      return this.followUp
    }
    const run = (async () => {
      const scans = await this.scan(options)
      const unsaved = scans.filter((scan) => this.savedScans.get(scan.provider) !== scan.wallpapers)
      const changed =
        unsaved.length > 0 ? await databaseService.run(saveScans(unsaved, Date.now())) : 0
      for (const scan of unsaved) this.savedScans.set(scan.provider, scan.wallpapers)
      if (changed > 0) invalidationService.emit('wallpaper.getWallpapers')
    })().finally(() => {
      if (this.reconciling === run) this.reconciling = null
    })
    this.reconciling = run
    return run
  }

  // What every provider remembers, or a fresh scan. A provider whose scan fails is left out
  private async scan(
    options: { fresh?: boolean } = {},
  ): Promise<{ provider: ProviderId; wallpapers: readonly Wallpaper[] }[]> {
    const results = await Promise.allSettled(
      PROVIDERS.map((provider) =>
        options.fresh ? provider.query({ fresh: true }) : provider.query(),
      ),
    )
    return results.flatMap((result, index) => {
      const provider = PROVIDERS[index].descriptor.id
      if (result.status === 'fulfilled') return [{ provider, wallpapers: result.value }]
      console.error(`Reading the ${provider} library failed:`, result.reason)
      return []
    })
  }

  // ── Private: active wallpaper enrichment ───────────────────────────────

  // Names what each screen shows from the saved wallpapers; reads project.json
  // only for a wallpaper no scan has saved
  private async getActiveWithTitles(saved: Wallpaper[]): Promise<ActiveWallpaperEntry[]> {
    const result: ActiveWallpaperEntry[] = []

    for (const [screen, { item, paused, live }] of this.supervisor.screens()) {
      // Kept for the next launch, such as after a missing backend, but not playing
      if (!live && this.restored) continue
      const { options: wallpaper, playlist } = item
      const cached = saved.find((w) => w.path === wallpaper.backgroundId)
      const project = cached ? null : await readProjectSummary(wallpaper.backgroundId)
      const title =
        cached?.title ??
        project?.title ??
        wallpaper.backgroundId.split('/').filter(Boolean).pop() ??
        'Unknown'
      const thumbnail = cached?.thumbnail ?? project?.thumbnail ?? ''

      result.push({ screen, wallpaper, ...(playlist && { playlist }), title, thumbnail, paused })
    }

    return result
  }

  private debouncedReapply(): void {
    if (this.reapplyTimer) clearTimeout(this.reapplyTimer)
    this.reapplyTimer = setTimeout(() => {
      this.reapply().catch((error: unknown) =>
        console.error('Reapplying wallpapers failed:', error),
      )
    }, 500)
  }
}

export const wallpaperService = WallpaperService.getInstance()
