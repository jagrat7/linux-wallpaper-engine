import * as fs from 'node:fs/promises'
export type {
  ActiveWallpaperEntry,
  ApplyResult,
  DebugInfo,
  MutationResult,
} from './wallpaper.types'
import * as fsSync from 'node:fs'
import * as path from 'node:path'
import { glob } from 'glob'
import { displayService } from '../display'
import { settingsService } from '../settings'
import { storeService } from '../store'
import { hostExecFileAsync } from '../../utils/host'
import { supervisorService } from '../supervisor/supervisor'
import { debugLog, WINDOW_SCREEN } from '../renderers/renderer'
import { WALLPAPER_ENGINE_APP_ID } from '../../../shared/contracts/app'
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
  expandPath,
  parseWallpaperType,
  parseContentRating,
  detectResolution,
  readProjectSummary,
  resolveTimedCache,
  buildApplyOptions,
  pickRandomWallpaper,
  reapplyPlacements,
  applyOutcome,
  reapplyOutcome,
  type TimedCache,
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

  private wallpaperCacheEntry: TimedCache<Wallpaper[]> | null = null
  // The library scan in progress, shared by every caller until it settles
  private wallpaperScan: Promise<Wallpaper[]> | null = null
  private overridesStore = storeService.wallpaperOverrides
  private fsWatchers: fsSync.FSWatcher[] = []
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
    return { wallpapers: await this.getWallpapers(), appliedHistory: this.getAppliedHistory() }
  }

  async getActive(): Promise<ActiveWallpaperEntry[]> {
    return this.getActiveWithTitles(this.wallpaperCacheEntry?.value ?? [])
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
    const wallpapers = await this.getWallpapers()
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
        this.invalidateCatalog()
        return

      case 'cleanup':
        this.stopWatchers()
        return
    }
  }

  // ── Private: catalog ───────────────────────────────────────────────────

  // Callers that arrive during a scan share it. Every UI query at launch
  // otherwise started its own full scan, and they slowed each other down.
  private getWallpapers(): Promise<Wallpaper[]> {
    if (this.wallpaperScan) return this.wallpaperScan
    const scan = resolveTimedCache(this.wallpaperCacheEntry, () => this.scanWallpapers())
      .then((entry) => {
        // A scan invalidated while it ran still answers its callers, but isn't cached
        if (this.wallpaperScan === scan) this.wallpaperCacheEntry = entry
        return entry.value
      })
      .finally(() => {
        if (this.wallpaperScan === scan) this.wallpaperScan = null
      })
    this.wallpaperScan = scan
    return scan
  }

  private invalidateCatalog(): void {
    this.wallpaperCacheEntry = null
    this.wallpaperScan = null
  }

  private async scanWallpapers(): Promise<Wallpaper[]> {
    const workshopDirs: Set<string> = new Set()
    const wallpapers: Wallpaper[] = []
    const seen: Set<string> = new Set()

    const steamLibraryPaths = await playlistService.resolveSteamLibraryPaths()

    for (const expanded of steamLibraryPaths) {
      const workshopPath = path.join(
        expanded,
        'steamapps/workshop/content',
        String(WALLPAPER_ENGINE_APP_ID),
      )
      try {
        await fs.access(workshopPath)
        workshopDirs.add(workshopPath)
      } catch {
        /* path doesn't exist */
      }

      const presetsPath = path.join(expanded, 'steamapps/common/wallpaper_engine/assets/presets')
      try {
        await fs.access(presetsPath)
        workshopDirs.add(presetsPath)
      } catch {
        /* path doesn't exist */
      }
    }

    const snapPaths = await glob(expandPath('~/snap/steam/*/.local/share/Steam'))
    for (const snapPath of snapPaths) {
      const workshopPath = path.join(
        snapPath,
        'steamapps/workshop/content',
        String(WALLPAPER_ENGINE_APP_ID),
      )
      try {
        await fs.access(workshopPath)
        workshopDirs.add(workshopPath)
      } catch {
        /* skip */
      }
    }

    for (const workshopDir of workshopDirs) {
      try {
        const items = await fs.readdir(workshopDir)

        for (const itemId of items) {
          if (seen.has(itemId)) continue

          const wallpaperPath = path.join(workshopDir, itemId)
          const projectFile = path.join(wallpaperPath, 'project.json')

          try {
            const projectData = await fs.readFile(projectFile, 'utf-8')
            const project = JSON.parse(projectData)

            let fileSize = 0
            try {
              const { stdout } = await hostExecFileAsync('du', ['-sb', wallpaperPath])
              fileSize = parseInt(stdout.split('\t')[0], 10) || 0
            } catch {
              /* ignore */
            }

            let dateAdded = 0
            try {
              const stat = await fs.stat(wallpaperPath)
              dateAdded = stat.mtimeMs
            } catch {
              /* ignore */
            }

            const type = parseWallpaperType(project.type)

            let thumbnail = ''
            if (project.preview) {
              thumbnail = path.join(wallpaperPath, project.preview)
            }

            const resolution = await detectResolution(wallpaperPath)

            wallpapers.push({
              id: itemId,
              provider: 'steam',
              kind: 'wallpaper-engine',
              workshopId: itemId,
              ageRating: parseContentRating(project.contentrating),
              title: project.title ?? 'Untitled',
              author: project.author ?? (project.workshopurl ? 'Workshop' : 'Unknown'),
              type,
              thumbnail,
              previewUrl: project.preview ? path.join(wallpaperPath, project.preview) : undefined,
              resolution,
              fileSize,
              dateAdded,
              tags: project.tags ?? [],
              installed: true,
              path: wallpaperPath,
            })

            seen.add(itemId)
          } catch {
            /* skip wallpapers without valid project.json */
          }
        }
      } catch {
        /* skip unreadable directories */
      }
    }

    wallpapers.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))
    this.startWatchers([...workshopDirs])

    return wallpapers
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

  // ── Private: file watchers ─────────────────────────────────────────────

  private startWatchers(dirs: string[]): void {
    this.stopWatchers()
    let debounce: ReturnType<typeof setTimeout>
    for (const dir of dirs) {
      try {
        const watcher = fsSync.watch(dir, { recursive: false }, () => {
          clearTimeout(debounce)
          debounce = setTimeout(() => {
            this.invalidateCatalog()
            invalidationService.emit('wallpaper.getWallpapers')
          }, 500)
        })
        watcher.on('error', () => watcher.close())
        this.fsWatchers.push(watcher)
      } catch {
        /* directory may have disappeared */
      }
    }
  }

  private stopWatchers(): void {
    for (const watcher of this.fsWatchers) {
      watcher.close()
    }
    this.fsWatchers = []
  }
}

export const wallpaperService = WallpaperService.getInstance()
