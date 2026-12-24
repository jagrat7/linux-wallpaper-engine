import {
  KIND_RENDERERS,
  RENDERER_BACKENDS,
  isFolderAction,
  providerDescriptor,
  type LibraryAction,
  type ProviderAction,
  type ProviderId,
  type ProviderStatus,
  type WallpaperKey,
} from '@wallpaperx/contracts/provider'
import { parseWallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import type {
  Catalog,
  MutationResult,
  Wallpaper,
  WallpaperKind,
  WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { backendService } from '../backends/backend'
import { databaseService } from '../database/database'
import { invalidationService } from '../invalidation'
import type { IProvider, IProviderService } from './provider.interface'
import * as tables from './provider.sql'
import {
  providerBackends,
  providerSnapshots,
  rendererBackends,
  screenServices,
  providerStatusChanged,
  sortByTitle,
} from './provider.utils'
import { bjarneoProvider } from './index-catalog/bjarneo/bjarneo'
import { dharmxProvider } from './index-catalog/dharmx/dharmx'
import { localProvider } from './local/local'
import { steamProvider } from './steam/steam'
import { wallhavenProvider } from './wallhaven/wallhaven'

/**
 * The library: what every provider has on disk, kept in the database
 * (docs/adr/0005-sqlite-through-effect-sql.md), and what it holds on each
 * wallpaper. `providers` is every provider, a static list; there is no
 * registry service. Tests pass their own.
 */
export class ProviderService implements IProviderService {
  // The reconcile in progress, shared by every read until it settles
  private reconciling: Promise<void> | null = null
  // The reconcile that runs once the current one settles, shared by every request meanwhile
  private followUp: Promise<void> | null = null
  // The fresh reconcile a refresh started, which the next library read waits for
  private refreshing: Promise<void> | null = null
  // The scan each provider last answered with, once saved. A provider answers with the
  // same array while it remembers its scan, so an unchanged one is not compared again
  private savedScans = new Map<ProviderId, readonly Wallpaper[]>()
  // What each provider's status was after the last reconcile, to announce a change
  private statuses = new Map<ProviderId, ProviderStatus>()
  private catalogRead = false

  constructor(
    private readonly providers: readonly IProvider[] = [
      steamProvider,
      wallhavenProvider,
      dharmxProvider,
      bjarneoProvider,
      localProvider,
    ],
  ) {}

  // ── The library ──────────────────────────────────────────────────────────

  /**
   * The library by title, each wallpaper with when it was last applied, from the
   * database, which every provider's scan reconciles. Every read starts a
   * reconcile in the background, which announces `wallpaper.getWallpapers` when
   * it changes the library. A read waits for it when the database lists nothing
   * on disk, as on the first launch, and for a refresh in progress. A `settled`
   * read always waits, for callers that act on the wallpapers, such as probes
   * and a random pick, so none whose files went since the last launch slips in.
   * When the database cannot be read, or the save it waits for fails, the scans
   * answer, as before the database.
   */
  async readLibrary(options: { settled?: boolean } = {}): Promise<Wallpaper[]> {
    const pending = this.refreshing
    this.refreshing = null
    // A provider whose fresh scan failed keeps its saved rows; the refresh logged the error
    if (pending) await pending.catch(() => {})
    const reconcile = this.reconcileLibrary()
    reconcile.catch((error: unknown) => console.error('Saving the library scan failed:', error))
    try {
      if (options.settled) await reconcile
      const saved = await databaseService.run(tables.libraryOnDisk)
      if (saved.length > 0) return sortByTitle(saved)
      await reconcile
      return sortByTitle(await databaseService.run(tables.libraryOnDisk))
    } catch (error) {
      console.error('Reading the library from the database failed, scanning instead:', error)
      return sortByTitle((await this.scanProviders()).flatMap((scan) => scan.wallpapers))
    }
  }

  /**
   * Refresh: every provider starts a fresh scan. Does not wait for it; the next
   * `readLibrary` does, so the UI shows it is fetching while the scans run, and a
   * failed one is logged here.
   */
  refreshLibrary(): void {
    this.refreshing = this.reconcileLibrary({ fresh: true })
    this.refreshing.catch((error: unknown) =>
      console.error('Refreshing the library failed:', error),
    )
  }

  /**
   * The library, and every provider in `PROVIDER_DESCRIPTORS` as the Providers
   * section in Settings shows it: the status and wallpaper count of the ones
   * this version has, and where each backend their kinds need stands: installed,
   * how it would be installed here, and the install running for it. The first
   * read of a launch does not wait for the backend checks, which start programs:
   * while they run it answers the library alone, and announces
   * `wallpaper.getWallpapers` once they end. Every later read waits for them.
   */
  async readCatalog(): Promise<Catalog> {
    const library = this.readLibrary()
    const checks = this.checkBackends()
    if (!this.catalogRead) {
      this.catalogRead = true
      const libraryFirst = await Promise.race([library.then(() => true), checks.then(() => false)])
      if (libraryFirst) {
        void checks.catch(() => {}).then(() => invalidationService.emit('wallpaper.getWallpapers'))
        return { wallpapers: await library, providers: [], renderers: [] }
      }
    }
    const [wallpapers, { backends, renderers }] = await Promise.all([library, checks])
    const built = this.providers.map((provider) => ({
      id: provider.descriptor.id,
      status: provider.status(),
    }))
    return {
      wallpapers,
      providers: providerSnapshots({ built, wallpapers, backends, renderers }),
      renderers,
    }
  }

  private async checkBackends() {
    const { rendererService, supervisorService } = await screenServices()
    const wallpaperEngineShowing = [...supervisorService.screens().values()].some(
      ({ live, item }) => live && item.kind === 'wallpaper-engine',
    )
    const [backends, renderers] = await Promise.all([
      backendService.query(rendererBackends()),
      rendererService.detect({ wallpaperEngineShowing }),
    ])
    return { backends, renderers }
  }

  // ── One wallpaper: what the library holds on it ──────────────────────────
  // Each rejects when the database cannot be reached.

  /**
   * What the library holds on the wallpapers with these ids, in the order given:
   * kind, folder, whether the files are there, and the title and thumbnail once a
   * scan has read them. Leaves out an id it does not know. Never scans.
   */
  findWallpapers(ids: readonly WallpaperKey[]): Promise<tables.SavedWallpaper[]> {
    return databaseService.run(tables.savedWallpapers(ids))
  }

  /**
   * The wallpaper in `folder`, by id and kind, for callers that name it by its
   * folder, as the UI does. A Steam folder no scan has saved yet, such as one
   * applied from Workshop right after it downloaded, gets a row, so a screen
   * showing it can be saved. Null when no provider names the folder.
   */
  claimWallpaper(folder: string): Promise<{ id: WallpaperKey; kind: WallpaperKind } | null> {
    return databaseService.run(tables.claimWallpaper(folder))
  }

  /** Records that wallpaper `id` was applied now, for the "recent" sort, and announces `wallpaper.getWallpapers`. */
  async stampApplied(id: WallpaperKey): Promise<void> {
    await databaseService.run(tables.stampApplied(id, Date.now()))
    invalidationService.emit('wallpaper.getWallpapers')
  }

  /** The user's overrides of wallpaper `id`; empty when it has none. The renderer reads them when it starts. */
  readOverrides(id: WallpaperKey): Promise<WallpaperOverrides> {
    return databaseService.run(tables.readOverrides(id))
  }

  /**
   * Replaces the user's overrides of wallpaper `id`; saving none clears them.
   * Rejects when no wallpaper has that id. A screen showing it keeps playing as
   * it was until it starts again.
   */
  saveOverrides(id: WallpaperKey, overrides: WallpaperOverrides): Promise<void> {
    return databaseService.run(tables.saveOverrides(id, overrides, Date.now()))
  }

  /**
   * `remove` takes wallpaper `id` out of its provider's library (for example,
   * Steam unsubscribes through the Steam remote; the local provider moves the
   * file to the trash). Any other kind acts on provider `provider`: a folder
   * action goes to the provider; install, reinstall and cancel go to a backend
   * it uses, through the backend service: the named renderer's, when it draws
   * one of the provider's kinds; the one installing for cancel; else the first
   * missing or broken one the provider uses now, or for a reinstall the first
   * one. A provider uses one backend today.
   */
  mutate(action: LibraryAction): Promise<MutationResult> {
    if (action.kind === 'remove') return this.removeWallpaper(action.id)
    const { provider, ...providerAction } = action
    return this.mutateProvider(provider, providerAction)
  }

  private async removeWallpaper(key: WallpaperKey): Promise<MutationResult> {
    const parsed = parseWallpaperKey(key)
    if (!parsed) return { success: false, error: `Unknown wallpaper id: ${key}` }
    const provider = this.providers.find((candidate) => candidate.descriptor.id === parsed.provider)
    if (!provider) return { success: false, error: `Unknown provider: ${parsed.provider}` }
    return provider.mutate({ kind: 'remove', id: parsed.id })
  }

  private async mutateProvider(id: ProviderId, action: ProviderAction): Promise<MutationResult> {
    const { label, kinds } = providerDescriptor(id)
    const provider = this.providers.find((candidate) => candidate.descriptor.id === id)
    if (!provider) return { success: false, error: `${label} is not in this version yet.` }
    if (isFolderAction(action)) return provider.mutate(action)
    const { renderer } = action
    if (renderer) {
      if (!kinds.some((kind) => KIND_RENDERERS[kind].includes(renderer))) {
        return { success: false, error: `${label} does not use ${renderer}.` }
      }
      return backendService.mutate({ kind: action.kind, backend: RENDERER_BACKENDS[renderer] })
    }
    const { rendererService } = await screenServices()
    const backends = providerBackends(id, await rendererService.detect())
    const states = await backendService.query(backends)
    const target =
      action.kind === 'cancel'
        ? backends.find((backend) => states.get(backend.command)?.install?.state === 'running')
        : (backends.find((backend) => {
            const state = states.get(backend.command)
            return !state?.installed || Boolean(state.broken)
          }) ?? (action.kind === 'reinstall' ? backends[0] : undefined))
    if (!target) {
      return {
        success: false,
        error:
          action.kind === 'cancel'
            ? `Nothing is being installed for ${label}.`
            : `Everything ${label} needs is installed.`,
      }
    }
    return backendService.mutate({ kind: action.kind, backend: target })
  }

  /**
   * Saves what every provider's scan found and announces `wallpaper.getWallpapers`
   * when that changed the library. A provider whose scan fails keeps its saved rows.
   * A request while one runs gets one more after it: the read behind it may follow
   * a change on disk that the running scan started too early to see.
   */
  private reconcileLibrary(options: { fresh?: boolean } = {}): Promise<void> {
    const running = this.reconciling
    if (running && !options.fresh) {
      this.followUp ??= running
        .catch(() => {})
        .then(() => {
          this.followUp = null
          return this.reconcileLibrary()
        })
      return this.followUp
    }
    const run = (async () => {
      const scans = await this.scanProviders(options)
      const unsaved = scans.filter((scan) => this.savedScans.get(scan.provider) !== scan.wallpapers)
      const changed =
        unsaved.length > 0 ? await databaseService.run(tables.saveScans(unsaved, Date.now())) : 0
      for (const scan of unsaved) this.savedScans.set(scan.provider, scan.wallpapers)
      // A provider's status can change with no row changing, such as its library folder going
      const next = new Map(this.providers.map((p) => [p.descriptor.id, p.status()] as const))
      const statusChanged = providerStatusChanged(this.statuses, next)
      this.statuses = next
      if (changed > 0 || statusChanged) invalidationService.emit('wallpaper.getWallpapers')
    })().finally(() => {
      if (this.reconciling === run) this.reconciling = null
    })
    this.reconciling = run
    return run
  }

  // What every provider remembers, or a fresh scan. A provider whose scan fails is left out
  private async scanProviders(
    options: { fresh?: boolean } = {},
  ): Promise<{ provider: ProviderId; wallpapers: readonly Wallpaper[] }[]> {
    const results = await Promise.allSettled(
      this.providers.map((provider) =>
        options.fresh ? provider.query({ fresh: true }) : provider.query(),
      ),
    )
    return results.flatMap((result, index) => {
      const provider = this.providers[index].descriptor.id
      if (result.status === 'fulfilled') return [{ provider, wallpapers: result.value }]
      console.error(`Reading the ${provider} library failed:`, result.reason)
      return []
    })
  }
}

export const providerService = new ProviderService()
