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
import { Context, Effect, Layer } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { fromPromise } from '../../utils/effect'
import { BackendService } from '../backends/backend'
import { DatabaseService } from '../database/database'
import { InvalidationService } from '../invalidation'
import { PlaylistService } from '../playlists/playlist'
import { RemoteService } from '../remotes/remote'
import { RendererService } from '../renderers/renderer'
import { SettingsService } from '../settings'
import type { IProvider } from './provider.interface'
import * as tables from './provider.sql'
import {
  providerBackends,
  providerSnapshots,
  rendererBackends,
  remoteOf,
  providerStatusChanged,
  sortByTitle,
} from './provider.utils'
import { BjarneoProvider } from './index-catalog/bjarneo/bjarneo'
import { DharmxProvider } from './index-catalog/dharmx/dharmx'
import { LocalProvider } from './local/local'
import { settingsFolders } from './local/local.utils'
import { SteamProvider } from './steam/steam'
import { WallhavenProvider } from './wallhaven/wallhaven'

/**
 * The library: what every provider has on disk, kept in the database
 * (docs/adr/0005-sqlite-through-effect-sql.md), and what it holds on each
 * wallpaper. Its providers are a static list, built with the layer; there is no
 * registry service. Each read and write on one wallpaper fails when the
 * database cannot be reached.
 */
export class ProviderService extends Context.Service<
  ProviderService,
  {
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
    readLibrary(options?: { settled?: boolean }): Effect.Effect<Wallpaper[]>

    /**
     * Refresh: every provider starts a fresh scan. Does not wait for it; the next
     * `readLibrary` does, so the UI shows it is fetching while the scans run, and a
     * failed one is logged here.
     */
    refreshLibrary(): void

    /**
     * The library, and every provider in `PROVIDER_DESCRIPTORS` as the Providers
     * section in Settings shows it: the status and wallpaper count of the ones
     * this version has, and where each backend their kinds need stands: installed,
     * how it would be installed here, and the install running for it.
     * `wallpaperEngineShowing` adds awww's warning, as in `RendererService.detect`.
     */
    readCatalog(options?: { wallpaperEngineShowing?: boolean }): Effect.Effect<Catalog>

    /**
     * What the library holds on the wallpapers with these ids, in the order given:
     * kind, folder, whether the files are there, and the title and thumbnail once a
     * scan has read them. Leaves out an id it does not know. Never scans.
     */
    findWallpapers(ids: readonly WallpaperKey[]): Effect.Effect<tables.SavedWallpaper[], Error>

    /**
     * The wallpaper in `folder`, by id and kind, for callers that name it by its
     * folder, as the UI does. A Steam folder no scan has saved yet, such as one
     * applied from Workshop right after it downloaded, gets a row, so a screen
     * showing it can be saved. Null when no provider names the folder.
     */
    claimWallpaper(
      folder: string,
    ): Effect.Effect<{ id: WallpaperKey; kind: WallpaperKind } | null, Error>

    /** Records that wallpaper `id` was applied now, for the "recent" sort, and announces `wallpaper.getWallpapers`. */
    stampApplied(id: WallpaperKey): Effect.Effect<void, Error>

    /** The user's overrides of wallpaper `id`; empty when it has none. The renderer reads them when it starts. */
    readOverrides(id: WallpaperKey): Effect.Effect<WallpaperOverrides, Error>

    /**
     * Replaces the user's overrides of wallpaper `id`; saving none clears them.
     * Fails when no wallpaper has that id. A screen showing it keeps playing as
     * it was until it starts again.
     */
    saveOverrides(id: WallpaperKey, overrides: WallpaperOverrides): Effect.Effect<void, Error>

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
    mutate(action: LibraryAction): Effect.Effect<MutationResult>
  }
>()('wallpaperx/ProviderService') {
  static readonly layer = Layer.effect(
    ProviderService,
    Effect.gen(function* () {
      const backend = yield* BackendService
      const database = yield* DatabaseService
      const invalidation = yield* InvalidationService
      const playlist = yield* PlaylistService
      const remotes = yield* RemoteService
      const settings = yield* SettingsService

      const run = <A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> =>
        Effect.runPromise(database.run(program))
      const detect = (options?: { wallpaperEngineShowing?: boolean }) =>
        Effect.runPromise(RendererService.detectWith({ backend, settings }, options))
      const announce = () => invalidation.emit('wallpaper.getWallpapers')

      const providers: readonly IProvider[] = [
        new SteamProvider(
          () => Effect.runPromise(playlist.resolveSteamLibraryPaths()),
          () => remotes.remoteFor('steam'),
          announce,
        ),
        new WallhavenProvider(() => remotes.remoteFor('wallhaven'), announce),
        new DharmxProvider(remoteOf(remotes, 'dharmx'), announce),
        new BjarneoProvider(remoteOf(remotes, 'bjarneo'), announce),
        new LocalProvider(settingsFolders(settings), announce),
      ]

      // The reconcile in progress, shared by every read until it settles
      let reconciling: Promise<void> | null = null
      // The reconcile that runs once the current one settles, shared by every request meanwhile
      let followUp: Promise<void> | null = null
      // The fresh reconcile a refresh started, which the next library read waits for
      let refreshing: Promise<void> | null = null
      // The scan each provider last answered with, once saved. A provider answers with the
      // same array while it remembers its scan, so an unchanged one is not compared again
      let savedScans = new Map<ProviderId, readonly Wallpaper[]>()
      // What each provider's status was after the last reconcile, to announce a change
      let statuses = new Map<ProviderId, ProviderStatus>()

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
      async function readLibrary(options: { settled?: boolean } = {}): Promise<Wallpaper[]> {
        const pending = refreshing
        refreshing = null
        // A provider whose fresh scan failed keeps its saved rows; the refresh logged the error
        if (pending) await pending.catch(() => {})
        const reconcile = reconcileLibrary()
        reconcile.catch((error: unknown) => console.error('Saving the library scan failed:', error))
        try {
          if (options.settled) await reconcile
          const saved = await run(tables.libraryOnDisk)
          if (saved.length > 0) return sortByTitle(saved)
          await reconcile
          return sortByTitle(await run(tables.libraryOnDisk))
        } catch (error) {
          console.error('Reading the library from the database failed, scanning instead:', error)
          return sortByTitle((await scanProviders()).flatMap((scan) => scan.wallpapers))
        }
      }

      /**
       * Refresh: every provider starts a fresh scan. Does not wait for it; the next
       * `readLibrary` does, so the UI shows it is fetching while the scans run, and a
       * failed one is logged here.
       */
      function refreshLibrary(): void {
        refreshing = reconcileLibrary({ fresh: true })
        refreshing.catch((error: unknown) => console.error('Refreshing the library failed:', error))
      }

      /**
       * The library, and every provider in `PROVIDER_DESCRIPTORS` as the Providers
       * section in Settings shows it: the status and wallpaper count of the ones
       * this version has, and where each backend their kinds need stands: installed,
       * how it would be installed here, and the install running for it.
       */
      async function readCatalog(
        options: { wallpaperEngineShowing?: boolean } = {},
      ): Promise<Catalog> {
        const [wallpapers, backends, renderers] = await Promise.all([
          readLibrary(),
          Effect.runPromise(backend.query(rendererBackends())),
          detect(options),
        ])
        const built = providers.map((provider) => ({
          id: provider.descriptor.id,
          status: provider.status(),
        }))
        return {
          wallpapers,
          providers: providerSnapshots({ built, wallpapers, backends, renderers }),
          renderers,
        }
      }

      // ── One wallpaper: what the library holds on it ──────────────────────────
      // Each rejects when the database cannot be reached.

      /**
       * What the library holds on the wallpapers with these ids, in the order given:
       * kind, folder, whether the files are there, and the title and thumbnail once a
       * scan has read them. Leaves out an id it does not know. Never scans.
       */
      function findWallpapers(ids: readonly WallpaperKey[]): Promise<tables.SavedWallpaper[]> {
        return run(tables.savedWallpapers(ids))
      }

      /**
       * The wallpaper in `folder`, by id and kind, for callers that name it by its
       * folder, as the UI does. A Steam folder no scan has saved yet, such as one
       * applied from Workshop right after it downloaded, gets a row, so a screen
       * showing it can be saved. Null when no provider names the folder.
       */
      function claimWallpaper(
        folder: string,
      ): Promise<{ id: WallpaperKey; kind: WallpaperKind } | null> {
        return run(tables.claimWallpaper(folder))
      }

      /** Records that wallpaper `id` was applied now, for the "recent" sort, and announces `wallpaper.getWallpapers`. */
      async function stampApplied(id: WallpaperKey): Promise<void> {
        await run(tables.stampApplied(id, Date.now()))
        invalidation.emit('wallpaper.getWallpapers')
      }

      /** The user's overrides of wallpaper `id`; empty when it has none. The renderer reads them when it starts. */
      function readOverrides(id: WallpaperKey): Promise<WallpaperOverrides> {
        return run(tables.readOverrides(id))
      }

      /**
       * Replaces the user's overrides of wallpaper `id`; saving none clears them.
       * Rejects when no wallpaper has that id. A screen showing it keeps playing as
       * it was until it starts again.
       */
      function saveOverrides(id: WallpaperKey, overrides: WallpaperOverrides): Promise<void> {
        return run(tables.saveOverrides(id, overrides, Date.now()))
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
      function mutate(action: LibraryAction): Promise<MutationResult> {
        if (action.kind === 'remove') return removeWallpaper(action.id)
        const { provider, ...providerAction } = action
        return mutateProvider(provider, providerAction)
      }

      async function removeWallpaper(key: WallpaperKey): Promise<MutationResult> {
        const parsed = parseWallpaperKey(key)
        if (!parsed) return { success: false, error: `Unknown wallpaper id: ${key}` }
        const provider = providers.find((candidate) => candidate.descriptor.id === parsed.provider)
        if (!provider) return { success: false, error: `Unknown provider: ${parsed.provider}` }
        return provider.mutate({ kind: 'remove', id: parsed.id })
      }

      async function mutateProvider(
        id: ProviderId,
        action: ProviderAction,
      ): Promise<MutationResult> {
        const { label, kinds } = providerDescriptor(id)
        const provider = providers.find((candidate) => candidate.descriptor.id === id)
        if (!provider) return { success: false, error: `${label} is not in this version yet.` }
        if (isFolderAction(action)) return provider.mutate(action)
        const { renderer } = action
        if (renderer) {
          if (!kinds.some((kind) => KIND_RENDERERS[kind].includes(renderer))) {
            return { success: false, error: `${label} does not use ${renderer}.` }
          }
          return Effect.runPromise(
            backend.mutate({ kind: action.kind, backend: RENDERER_BACKENDS[renderer] }),
          )
        }
        const backends = providerBackends(id, await detect())
        const states = await Effect.runPromise(backend.query(backends))
        const target =
          action.kind === 'cancel'
            ? backends.find(({ command }) => states.get(command)?.install?.state === 'running')
            : (backends.find(({ command }) => {
                const state = states.get(command)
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
        return Effect.runPromise(backend.mutate({ kind: action.kind, backend: target }))
      }

      /**
       * Saves what every provider's scan found and announces `wallpaper.getWallpapers`
       * when that changed the library. A provider whose scan fails keeps its saved rows.
       * A request while one runs gets one more after it: the read behind it may follow
       * a change on disk that the running scan started too early to see.
       */
      function reconcileLibrary(options: { fresh?: boolean } = {}): Promise<void> {
        const running = reconciling
        if (running && !options.fresh) {
          followUp ??= running
            .catch(() => {})
            .then(() => {
              followUp = null
              return reconcileLibrary()
            })
          return followUp
        }
        const pass = (async () => {
          const scans = await scanProviders(options)
          const unsaved = scans.filter((scan) => savedScans.get(scan.provider) !== scan.wallpapers)
          const changed = unsaved.length > 0 ? await run(tables.saveScans(unsaved, Date.now())) : 0
          for (const scan of unsaved) savedScans.set(scan.provider, scan.wallpapers)
          // A provider's status can change with no row changing, such as its library folder going
          const next = new Map(providers.map((p) => [p.descriptor.id, p.status()] as const))
          const statusChanged = providerStatusChanged(statuses, next)
          statuses = next
          if (changed > 0 || statusChanged) invalidation.emit('wallpaper.getWallpapers')
        })().finally(() => {
          if (reconciling === pass) reconciling = null
        })
        reconciling = pass
        return pass
      }

      // What every provider remembers, or a fresh scan. A provider whose scan fails is left out
      async function scanProviders(
        options: { fresh?: boolean } = {},
      ): Promise<{ provider: ProviderId; wallpapers: readonly Wallpaper[] }[]> {
        const results = await Promise.allSettled(
          providers.map((provider) =>
            options.fresh ? provider.query({ fresh: true }) : provider.query(),
          ),
        )
        return results.flatMap((result, index) => {
          const provider = providers[index].descriptor.id
          if (result.status === 'fulfilled') return [{ provider, wallpapers: result.value }]
          console.error(`Reading the ${provider} library failed:`, result.reason)
          return []
        })
      }

      return ProviderService.of({
        readLibrary: (options) => Effect.promise(() => readLibrary(options)),
        refreshLibrary,
        readCatalog: (options) => Effect.promise(() => readCatalog(options)),
        findWallpapers: (ids) => fromPromise(() => findWallpapers(ids)),
        claimWallpaper: (folder) => fromPromise(() => claimWallpaper(folder)),
        stampApplied: (id) => fromPromise(() => stampApplied(id)),
        readOverrides: (id) => fromPromise(() => readOverrides(id)),
        saveOverrides: (id, overrides) => fromPromise(() => saveOverrides(id, overrides)),
        mutate: (action) => Effect.promise(() => mutate(action)),
      })
    }),
  )
}
