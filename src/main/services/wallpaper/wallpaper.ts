export type {
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  MutationResult,
} from './wallpaper.types'
import { displayService } from '../display'
import { settingsService } from '../settings'
import { storeService } from '../store'
import { supervisorService } from '../supervisor/supervisor'
import { debugLog, WINDOW_SCREEN } from '../renderers/renderer'
import { PROVIDERS } from '../providers/provider'
import {
  pickScanManagedFields,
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
 * What the library holds and what each screen shows. Turns each request into
 * a supervisor command: apply, random, playlists, reapply and restore are
 * `show`; stop, pause and resume are their own commands. The supervisor
 * restarts what shared a backend, pauses again and forgets failed screens.
 */
class WallpaperService implements IWallpaperService {
  private static instance: WallpaperService | null = null

  // The last library read, so getActive can name what screens show without waiting on a scan
  private lastLibrary: Wallpaper[] = []
  private overridesStore = storeService.wallpaperOverrides
  private reapplyTimer: ReturnType<typeof setTimeout> | null = null
  private supervisor = supervisorService
  private activeStore = storeService.activeWallpapers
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

  async catalog(): Promise<{ wallpapers: Wallpaper[]; appliedHistory: Record<string, number> }> {
    return { wallpapers: await this.library(), appliedHistory: this.getAppliedHistory() }
  }

  async getActive(): Promise<ActiveWallpaperEntry[]> {
    return this.getActiveWithTitles(this.lastLibrary)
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
        return this.startPlaylist(target.name, target.screens, target.stampLastApplied)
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
    const item: ScreenItem = { kind: 'wallpaper-engine', options }
    const result = await this.supervisor.dispatch({
      kind: 'show',
      placements: [{ screens, item, paused: false }],
    })
    const outcome = applyOutcome(result, screens)
    if (outcome.success) {
      invalidationService.emit('wallpaper.applied')
      this.stampApplied(options.backgroundId)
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
    const wallpapers = await this.library()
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
   * Start a playlist on `screens`, replacing whatever they showed. A playlist
   * the user starts plays, even on a screen that was paused. The playlist
   * runner builds its command line; in window mode it draws the one window.
   */
  private async startPlaylist(
    name: string,
    screens: string[],
    stampLastApplied: boolean,
  ): Promise<MutationResult> {
    const playlist = await playlistService.getPlaylist(name)
    if (!playlist) return { success: false, error: 'Playlist not found' }
    if (playlist.items.length === 0) return { success: false, error: 'Playlist has no wallpapers' }

    const { windowMode } = await settingsService.loadSettings()
    const keys = windowMode ? [WINDOW_SCREEN] : screens
    const item: ScreenItem = {
      kind: 'wallpaper-engine',
      options: {
        backgroundId: playlist.items[0],
        screen: !windowMode && screens.length === 1 ? screens[0] : undefined,
      },
      playlist: name,
    }
    const result = await this.supervisor.dispatch({
      kind: 'show',
      // Inside the queue, just before the start: stamping shuffles a random
      // playlist on disk, and the backend starts on the order it reads then
      placements: async () => {
        if (stampLastApplied) await playlistService.stampLastApplied(name)
        return [{ screens: keys, item: await this.withCurrentLead(item), paused: false }]
      },
    })
    const outcome = applyOutcome(result, keys)
    if (outcome.success) invalidationService.emit('wallpaper.applied')
    return outcome
  }

  /**
   * `item` led by its playlist's first wallpaper as it is now, which is where
   * the playlist runner starts. A plain wallpaper, or a playlist that is gone,
   * keeps its item; the start then fails and forgets the screen.
   */
  private async withCurrentLead(item: ScreenItem): Promise<ScreenItem> {
    if (!item.playlist) return item
    const lead = (await playlistService.getPlaylist(item.playlist))?.items[0]
    return lead ? { ...item, options: { ...item.options, backgroundId: lead } } : item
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
    const all = this.overridesStore.get('overrides')

    switch (mutation.op) {
      case 'get':
        return all[mutation.wallpaperPath] ?? {}

      case 'save': {
        // Scan-managed fields live in the same record but are owned by the
        // compatibility service and stripped by the RPC schema — carry them
        // forward so saving user overrides can't erase a wallpaper's scan results.
        all[mutation.wallpaperPath] = {
          ...mutation.overrides,
          ...pickScanManagedFields(all[mutation.wallpaperPath]),
        }
        this.overridesStore.set('overrides', all)
        if (this.isShowing(mutation.wallpaperPath)) {
          this.debouncedReapply()
        }
        return
      }

      case 'reset': {
        // Reset only clears user overrides; scan results survive like in save
        const scanFields = pickScanManagedFields(all[mutation.wallpaperPath])
        if (Object.keys(scanFields).length > 0) {
          all[mutation.wallpaperPath] = scanFields
        } else {
          delete all[mutation.wallpaperPath]
        }
        this.overridesStore.set('overrides', all)
        if (this.isShowing(mutation.wallpaperPath)) {
          await this.reapply()
        }
        return
      }
    }
  }

  // Whether a running backend shows `backgroundId`
  private isShowing(backgroundId: string): boolean {
    return [...this.supervisor.screens().values()].some(
      ({ item, live }) => live && item.options.backgroundId === backgroundId,
    )
  }

  // Last apply time per wallpaper, for the "recent" sort
  private getAppliedHistory(): Record<string, number> {
    return this.activeStore.get('appliedHistory') ?? {}
  }

  private stampApplied(backgroundId: string): void {
    this.activeStore.set('appliedHistory', {
      ...this.getAppliedHistory(),
      [backgroundId]: Date.now(),
    })
    invalidationService.emit('wallpaper.getWallpapers')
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
        // Not awaited: the next catalog read joins these scans, so the UI shows it is
        // fetching while they run, and a failed one is logged there
        for (const provider of PROVIDERS) provider.query({ fresh: true }).catch(() => {})
        return
    }
  }

  // ── Private: catalog ───────────────────────────────────────────────────

  /**
   * What every provider remembers, sorted by title, kept as the last library read.
   * A provider whose scan fails is left out rather than hiding the rest of the library.
   */
  private async library(): Promise<Wallpaper[]> {
    const results = await Promise.allSettled(PROVIDERS.map((provider) => provider.query()))
    const wallpapers = results.flatMap((result, index) => {
      if (result.status === 'fulfilled') return result.value
      console.error(`Reading the ${PROVIDERS[index].descriptor.id} library failed:`, result.reason)
      return []
    })
    this.lastLibrary = sortByTitle(wallpapers)
    return this.lastLibrary
  }

  // ── Private: active wallpaper enrichment ───────────────────────────────

  private async getActiveWithTitles(allWallpapers: Wallpaper[]): Promise<ActiveWallpaperEntry[]> {
    const result: ActiveWallpaperEntry[] = []

    for (const [screen, { item, paused, live }] of this.supervisor.screens()) {
      // Kept for the next launch, such as after a missing backend, but not playing
      if (!live && this.restored) continue
      const { options: wallpaper, playlist } = item
      const cached = allWallpapers.find((w) => w.path === wallpaper.backgroundId)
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
