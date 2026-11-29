import { Effect } from 'effect'
export type {
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  MutationResult,
} from './wallpaper.types'
import { displayService } from '../display'
import { settingsService } from '../settings'
import { supervisorService, type ScreenState } from '../supervisor/supervisor'
import { rotationService, type RotationCommand } from '../rotation/rotation'
import { debugLog, WINDOW_SCREEN } from '../renderers/renderer'
import { PROVIDERS } from '../providers/provider'
import { databaseService } from '../database/database'
import type { ProviderId, WallpaperKey } from '@wallpaperx/contracts/provider'
import { steamWallpaperKey, wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  type ApplyWallpaperOptions,
  type ScreenItem,
  type Wallpaper,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { invalidationService } from '../invalidation'
import { playlistService } from '../playlists/playlist'
import {
  readProjectSummary,
  buildApplyOptions,
  pickRandomWallpaper,
  reapplyPlacements,
  applyOutcome,
  reapplyOutcome,
  rotationOutcome,
  sortByTitle,
  folderExists,
  withoutPlaylists,
} from './wallpaper.utils'
import {
  claimWallpaperId,
  firstOnDisk,
  libraryOnDisk,
  readOverrides,
  saveOverrides,
  saveScans,
  stampApplied,
  wallpapersWithIds,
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
 * a supervisor command: apply and random are `show`; stop, pause and resume
 * are their own commands. The supervisor restarts what shared a backend,
 * pauses again and forgets failed screens. Playlists run in the rotation
 * service: starting one is a rotation `start`, a wallpaper applied on a screen
 * stops the screen's rotation first, stop, pause and resume act on a rotating
 * screen through its rotation, and reapply and restore are a rotation
 * `restore`, which places the rotating screens and asks this service for the rest.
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

  // A rotation command, from this service's promises
  private rotate(command: RotationCommand) {
    return Effect.runPromise(rotationService.dispatch(command))
  }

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
    const ids = [...this.supervisor.screens().values()].map(({ item }) => item.wallpaperId)
    const saved = await databaseService.run(wallpapersWithIds(ids)).catch((error: unknown) => {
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
        return this.startPlaylist(target.id, target.screens, target.stampLastApplied)
      case 'reapply':
        return this.reapply()
      case 'restore':
        return this.restore()
    }
    throw new Error('Unsupported wallpaper apply target', { cause: target satisfies never })
  }

  async stop(
    targetScreen?: string | string[],
    { exact = false }: { exact?: boolean } = {},
  ): Promise<MutationResult> {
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
        : settings.windowMode && !exact
          ? [...requested, WINDOW_SCREEN]
          : requested
    await this.rotate({ kind: 'stop', screens })
    const { stopped } = await this.supervisor.dispatch({ kind: 'stop', screens })
    invalidationService.emit('wallpaper.stopped')
    return { success: true, screens: stopped.length > 0 ? stopped : requested }
  }

  async setPaused(paused: boolean, screen?: string | string[]): Promise<MutationResult> {
    const named = screen === undefined ? undefined : [screen].flat()
    // A rotating screen pauses through its rotation, which stops its clock too
    const rotating = new Set(rotationService.rotations().keys())
    const rotated = [...rotating].filter((key) => !named || named.includes(key))
    // Every screen when none are named and none rotates, as the supervisor takes it
    const rest =
      named?.filter((key) => !rotating.has(key)) ??
      (rotating.size === 0
        ? undefined
        : [...this.supervisor.screens().keys()].filter((key) => !rotating.has(key)))
    const kind = paused ? 'pause' : 'resume'
    const rotation =
      rotated.length > 0
        ? await this.rotate({ kind, screens: rotated })
        : { changed: [], failed: [] }
    const supervised =
      rest === undefined || rest.length > 0
        ? await this.supervisor.dispatch({ kind, screens: rest })
        : { changed: [], failed: [] }
    const changed = [...rotation.changed, ...supervised.changed]
    const failed = [...rotation.failed.map((failure) => failure.screen), ...supervised.failed]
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
   * window mode it goes into the one window. Stamps it on success. The screens
   * name it by id: a folder no provider names cannot be shown.
   */
  private async applyWallpaper(options: ApplyWallpaperOptions): Promise<MutationResult> {
    const screens = options.windowed ? [WINDOW_SCREEN] : await this.targetScreens(options.screen)
    const wallpaperId =
      (await this.claimRow(options.backgroundId)) ?? steamWallpaperKey(options.backgroundId)
    if (wallpaperId === null) {
      return { success: false, error: `No provider names the wallpaper at ${options.backgroundId}` }
    }
    const item: ScreenItem = { kind: 'wallpaper-engine', wallpaperId, options }
    // A wallpaper applied by hand ends the screen's playlist, before any switch can land
    await this.rotate({ kind: 'stop', screens })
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
      [...this.supervisor.screens().values()].map((active) => active.item.wallpaperId),
    )
    const pick = pickRandomWallpaper(wallpapers, activeIds)
    const settings = await settingsService.loadSettings()
    const result = await this.applyWallpaper(
      buildApplyOptions(settings, { backgroundId: pick.path, screen }),
    )
    return { ...result, wallpaperTitle: pick.title }
  }

  /**
   * Start playlist `id` on `screens`, one rotation per screen, replacing
   * whatever they showed or rotated, in one rotation `start`. A playlist the
   * user starts plays, even on a screen that was paused. In window mode it
   * rotates in the one window.
   */
  private async startPlaylist(
    id: string,
    screens: string[],
    stampLastApplied: boolean,
  ): Promise<MutationResult> {
    const { windowMode } = await settingsService.loadSettings()
    const keys = windowMode ? [WINDOW_SCREEN] : screens
    const result = await this.rotate({ kind: 'start', screens: keys, playlistId: id })
    const outcome = rotationOutcome(result, keys)
    if (outcome.success) {
      if (stampLastApplied) await playlistService.stampLastApplied(id)
      invalidationService.emit('wallpaper.applied')
    }
    return outcome
  }

  /**
   * `item` with the folder it starts from as it is now. A wallpaper whose saved
   * folder is gone, as when the library moved while the app was closed, is
   * found where the library has it now, after the library is scanned and saved.
   * One the library cannot find keeps its item; the start then fails and
   * forgets the screen.
   */
  private async withCurrentFolder(item: ScreenItem): Promise<ScreenItem> {
    if (await folderExists(item.options.backgroundId)) return item
    return this.ledBy(item, [item.wallpaperId], { scan: true })
  }

  /**
   * `item` led by the first of `ids` installed, scanning the library first when
   * `scan`, or when the database has none of them on disk. Keeps `item` when none is.
   */
  private async ledBy(
    item: ScreenItem,
    ids: readonly WallpaperKey[],
    { scan }: { scan: boolean },
  ): Promise<ScreenItem> {
    const rescan = () =>
      this.reconcile().catch((error: unknown) =>
        console.error('Saving the library scan failed:', error),
      )
    try {
      if (scan) await rescan()
      let lead = await databaseService.run(firstOnDisk(ids))
      if (!lead && !scan) {
        await rescan()
        lead = await databaseService.run(firstOnDisk(ids))
      }
      return lead
        ? { ...item, wallpaperId: lead.id, options: { ...item.options, backgroundId: lead.path } }
        : item
    } catch (error) {
      console.error(`Finding where ${item.playlistId ?? item.wallpaperId} starts failed:`, error)
      return item
    }
  }

  /**
   * Bring back the wallpapers saved from the last run. Main calls this once,
   * after this instance holds the single-instance lock, so a second launch
   * never restores on top of the first. The rotation service's first restore
   * picks each playlist up from its saved row, and the supervisor clears
   * backends a crashed run left behind before starting them again.
   */
  private async restore(): Promise<MutationResult> {
    try {
      return await this.reapply()
    } finally {
      this.restored = true
    }
  }

  /**
   * Start every screen again with the current settings, keeping paused screens
   * paused, in one rotation `restore`: rotating screens show their item, and
   * the rest come from `placementsFor`.
   */
  private async reapply(): Promise<MutationResult> {
    const result = await this.rotate({
      kind: 'restore',
      others: (current) => this.placementsFor(current),
    })
    invalidationService.emit('wallpaper.applied')
    return reapplyOutcome(result.shown ?? { shown: [], failed: [], pauseFailed: [] })
  }

  /**
   * What reapply puts back on screens no rotation runs on: each wallpaper with
   * the current settings, from where its folder is now. A screen still naming a
   * playlist, which no rotation claimed because the playlist is gone or empty,
   * shows its own wallpaper.
   */
  private async placementsFor(current: ReadonlyMap<string, ScreenState>) {
    const placements = reapplyPlacements(
      withoutPlaylists(current),
      await settingsService.loadSettings(),
    )
    return Promise.all(
      placements.map(async (placement) => ({
        ...placement,
        item: await this.withCurrentFolder(placement.item),
      })),
    )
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
        if (this.isShowing(mutation.wallpaperId)) this.debouncedReapply()
        return

      case 'reset':
        await databaseService.run(saveOverrides(mutation.wallpaperId, {}, Date.now()))
        if (this.isShowing(mutation.wallpaperId)) await this.reapply()
        return
    }
  }

  // Whether a running backend shows wallpaper `wallpaperId`
  private isShowing(wallpaperId: WallpaperKey): boolean {
    return [...this.supervisor.screens().values()].some(
      ({ live, item }) => live && item.wallpaperId === wallpaperId,
    )
  }

  // The id of the wallpaper at `backgroundId`, giving a Steam folder no scan has
  // saved its row, so the compatibility check can record even a failed first
  // start and the screen can be saved. Null when no provider names it; a
  // failure is logged, never failing the apply
  private async claimRow(backgroundId: string): Promise<WallpaperKey | null> {
    try {
      return await databaseService.run(claimWallpaperId(backgroundId))
    } catch (error) {
      console.error(`Saving a row for ${backgroundId} failed:`, error)
      return null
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
      const { options: wallpaper, playlistId } = item
      const cached = saved.find((w) => wallpaperKey(w.provider, w.id) === item.wallpaperId)
      const project = cached ? null : await readProjectSummary(wallpaper.backgroundId)
      const title =
        cached?.title ??
        project?.title ??
        wallpaper.backgroundId.split('/').filter(Boolean).pop() ??
        'Unknown'
      const thumbnail = cached?.thumbnail ?? project?.thumbnail ?? ''

      result.push({
        screen,
        wallpaper,
        ...(playlistId && { playlistId }),
        title,
        thumbnail,
        paused,
      })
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
