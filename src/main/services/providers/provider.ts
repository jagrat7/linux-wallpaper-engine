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
import { Cause, Clock, Context, Effect, Fiber, Layer, Stream } from 'effect'
import { BackendService } from '../backends/backend'
import { DatabaseService } from '../database/database'
import { InvalidationService } from '../invalidation'
import { PlaylistService } from '../playlists/playlist'
import { RemoteService } from '../remotes/remote'
import { RendererService } from '../renderers/renderer'
import { SettingsService } from '../settings'
import { ProviderRejected, type IProvider } from './provider.interface'
import * as tables from './provider.sql'
import {
  providerBackends,
  providerSnapshots,
  rendererBackends,
  providerStatusChanged,
  sortByTitle,
} from './provider.utils'
import { IndexCatalogProvider } from './index-catalog/index-catalog'
import { LocalProvider } from './local/local'
import { settingsFolders } from './local/local.utils'
import { SteamProvider } from './steam/steam'
import { ThemeProvider } from './theme/theme'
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
     * `readLibrary` does, so the UI shows it is fetching while the scans run. A
     * failed one is logged.
     */
    refreshLibrary(): void

    /**
     * The library, and every provider in `PROVIDER_DESCRIPTORS` as the Providers
     * section in Settings shows it: the status and wallpaper count of the ones
     * this version has, and where each backend their kinds need stands: installed,
     * how it would be installed here, and the install running for it. The first
     * read of a launch does not wait for the backend checks, which start programs:
     * while they run it answers the library alone, and announces
     * `wallpaper.getWallpapers` once they end. Every later read waits for them.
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
     * one. A provider uses one backend today. Fails with `ProviderRejected`, in
     * words the UI shows, when there is no such wallpaper or provider, or the
     * provider refuses.
     */
    mutate(action: LibraryAction): Effect.Effect<MutationResult, ProviderRejected>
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
      // Where reconcile passes run, so a pass outlives the read that asked for it
      const scope = yield* Effect.scope
      // For `refreshLibrary`, which starts a pass and returns at once
      const runSync = Effect.runSyncWith(yield* Effect.context())

      const detect = (options?: { wallpaperEngineShowing?: boolean }) =>
        RendererService.detectWith({ backend, settings }, options)
      const announce = () => invalidation.emit('wallpaper.getWallpapers')

      const lastSaved = database.run(tables.libraryOnDisk).pipe(Effect.orElseSucceed(() => []))

      const providers: readonly IProvider[] = [
        yield* SteamProvider.make({
          roots: playlist.resolveSteamLibraryPaths(),
          saved: lastSaved,
          remote: () => remotes.remoteFor('steam'),
          announce,
        }),
        yield* WallhavenProvider.make(() => remotes.remoteFor('wallhaven'), announce),
        yield* IndexCatalogProvider.make('dharmx', () => remotes.remoteFor('dharmx'), announce),
        yield* IndexCatalogProvider.make('bjarneo', () => remotes.remoteFor('bjarneo'), announce),
        yield* LocalProvider.make(settingsFolders(settings), announce),
        yield* ThemeProvider.make({
          themeChanges: Stream.filter(
            invalidation.subscribe,
            (key) => key === 'settings.systemTheme',
          ),
          saved: lastSaved,
          announce,
        }),
      ]

      // The reconcile in progress, shared by every read until it settles
      let reconciling: Fiber.Fiber<void, Error> | null = null
      // The reconcile that runs once the current one settles, shared by every request meanwhile
      let followUp: Fiber.Fiber<void, Error> | null = null
      // The fresh reconcile a refresh started, which the next library read waits for
      let refreshing: Fiber.Fiber<void, Error> | null = null
      // The scan each provider last answered with, once saved. A provider answers with the
      // same array while it remembers its scan, so an unchanged one is not compared again
      const savedScans = new Map<ProviderId, readonly Wallpaper[]>()
      // Whether this launch has read the catalog: only the first read answers before the checks
      let catalogRead = false
      // What each provider's status was after the last reconcile, to announce a change
      let statuses = new Map<ProviderId, ProviderStatus>()

      // ── The library ──────────────────────────────────────────────────────────

      // What every provider remembers, or a fresh scan. A provider whose scan fails is left out
      const scanProviders = (options: { fresh?: boolean } = {}) =>
        Effect.forEach(
          providers,
          (provider) =>
            provider.query(options.fresh ? { fresh: true } : undefined).pipe(
              Effect.map((wallpapers) => [{ provider: provider.descriptor.id, wallpapers }]),
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.interrupt
                  : Effect.as(
                      Effect.logError(
                        `Reading the ${provider.descriptor.id} library failed:`,
                        Cause.squash(cause),
                      ),
                      [],
                    ),
              ),
            ),
          { concurrency: 'unbounded' },
        ).pipe(Effect.map((scans) => scans.flat()))

      // One reconcile: saves what every provider's scan found, and announces
      // `wallpaper.getWallpapers` when that changed the library or any status
      const reconcilePass = (options: { fresh?: boolean }) =>
        Effect.gen(function* () {
          const scans = yield* scanProviders(options)
          const unsaved = scans.filter((scan) => savedScans.get(scan.provider) !== scan.wallpapers)
          const changed = unsaved.length > 0 ? yield* database.run(tables.saveScans(unsaved)) : 0
          for (const scan of unsaved) savedScans.set(scan.provider, scan.wallpapers)
          // A provider's status can change with no row changing, such as its library folder going
          const next = new Map(providers.map((p) => [p.descriptor.id, p.status()] as const))
          const statusChanged = providerStatusChanged(statuses, next)
          statuses = next
          if (changed > 0 || statusChanged) announce()
        }).pipe(
          Effect.tapError((error) => Effect.logError('Saving the library scan failed:', error)),
          Effect.ensuring(
            Effect.withFiber((self) =>
              Effect.sync(() => {
                if (reconciling === self) reconciling = null
              }),
            ),
          ),
        )

      /**
       * Saves what every provider's scan found and announces `wallpaper.getWallpapers`
       * when that changed the library. A provider whose scan fails keeps its saved rows.
       * A request while one runs gets one more after it: the read behind it may follow
       * a change on disk that the running scan started too early to see. Each pass is
       * a fiber in the layer's scope; the caller joins it, or not.
       */
      const reconcileLibrary = (
        options: { fresh?: boolean } = {},
      ): Effect.Effect<Fiber.Fiber<void, Error>> =>
        Effect.suspend(() => {
          const running = reconciling
          if (running && !options.fresh) {
            if (followUp) return Effect.succeed(followUp)
            const next = Fiber.await(running).pipe(
              Effect.andThen(
                Effect.suspend(() => {
                  followUp = null
                  return reconcileLibrary()
                }),
              ),
              Effect.flatMap(Fiber.join),
            )
            return Effect.tap(Effect.forkIn(next, scope), (fiber) =>
              Effect.sync(() => {
                followUp = fiber
              }),
            )
          }
          return Effect.tap(Effect.forkIn(reconcilePass(options), scope), (pass) =>
            Effect.sync(() => {
              reconciling = pass
            }),
          )
        })

      const readLibrary = Effect.fn('ProviderService.readLibrary')(function* (
        options: { settled?: boolean } = {},
      ) {
        const pending = refreshing
        refreshing = null
        // A provider whose fresh scan failed keeps its saved rows; the refresh logged the error
        if (pending) yield* Fiber.await(pending)
        const reconcile = yield* reconcileLibrary()
        return yield* Effect.gen(function* () {
          if (options.settled) yield* Fiber.join(reconcile)
          const saved = yield* database.run(tables.libraryOnDisk)
          if (saved.length > 0) return sortByTitle(saved)
          yield* Fiber.join(reconcile)
          return sortByTitle(yield* database.run(tables.libraryOnDisk))
        }).pipe(
          Effect.catch((error) =>
            Effect.gen(function* () {
              yield* Effect.logError(
                'Reading the library from the database failed, scanning instead:',
                error,
              )
              return sortByTitle((yield* scanProviders()).flatMap((scan) => scan.wallpapers))
            }),
          ),
        )
      })

      const readCatalog = Effect.fn('ProviderService.readCatalog')(function* (
        options: { wallpaperEngineShowing?: boolean } = {},
      ) {
        const first = !catalogRead
        catalogRead = true
        const library = yield* Effect.forkChild(readLibrary())
        // In the layer's scope, so the checks outlive a first read that answers before them
        const checks = yield* Effect.forkIn(
          Effect.all([backend.query(rendererBackends()), detect(options)], {
            concurrency: 'unbounded',
          }),
          scope,
        )
        if (first) {
          const libraryFirst = yield* Effect.raceFirst(
            Effect.as(Fiber.await(library), true),
            Effect.as(Fiber.await(checks), false),
          )
          if (libraryFirst) {
            yield* Effect.forkIn(Effect.andThen(Fiber.await(checks), Effect.sync(announce)), scope)
            return { wallpapers: yield* Fiber.join(library), providers: [], renderers: [] }
          }
        }
        const wallpapers = yield* Fiber.join(library)
        const [backends, renderers] = yield* Fiber.join(checks)
        const built = providers.map((provider) => ({
          id: provider.descriptor.id,
          status: provider.status(),
        }))
        return {
          wallpapers,
          providers: providerSnapshots({ built, wallpapers, backends, renderers }),
          renderers,
        }
      })

      // ── Acting on the library ────────────────────────────────────────────────

      const providerOf = (id: ProviderId) =>
        providers.find((candidate) => candidate.descriptor.id === id)

      const removeWallpaper = (key: WallpaperKey) =>
        Effect.gen(function* () {
          const parsed = parseWallpaperKey(key)
          if (!parsed)
            return yield* new ProviderRejected({ message: `Unknown wallpaper id: ${key}` })
          const provider = providerOf(parsed.provider)
          if (!provider) {
            return yield* new ProviderRejected({ message: `Unknown provider: ${parsed.provider}` })
          }
          return yield* provider.mutate({ kind: 'remove', id: parsed.id })
        })

      const mutateProvider = (id: ProviderId, action: ProviderAction) =>
        Effect.gen(function* () {
          const { label, kinds } = providerDescriptor(id)
          const provider = providerOf(id)
          if (!provider) {
            return yield* new ProviderRejected({ message: `${label} is not in this version yet.` })
          }
          if (isFolderAction(action)) return yield* provider.mutate(action)
          const { renderer } = action
          if (renderer) {
            if (!kinds.some((kind) => KIND_RENDERERS[kind].includes(renderer))) {
              return yield* new ProviderRejected({ message: `${label} does not use ${renderer}.` })
            }
            return yield* backend.mutate({
              kind: action.kind,
              backend: RENDERER_BACKENDS[renderer],
            })
          }
          const backends = providerBackends(id, yield* detect())
          const states = yield* backend.query(backends)
          const target =
            action.kind === 'cancel'
              ? backends.find(({ command }) => states.get(command)?.install?.state === 'running')
              : (backends.find(({ command }) => {
                  const state = states.get(command)
                  return !state?.installed || Boolean(state.broken)
                }) ?? (action.kind === 'reinstall' ? backends[0] : undefined))
          if (!target) {
            return yield* new ProviderRejected({
              message:
                action.kind === 'cancel'
                  ? `Nothing is being installed for ${label}.`
                  : `Everything ${label} needs is installed.`,
            })
          }
          return yield* backend.mutate({ kind: action.kind, backend: target })
        })

      return ProviderService.of({
        readLibrary,

        refreshLibrary: () => {
          refreshing = runSync(reconcileLibrary({ fresh: true }))
        },

        readCatalog,

        findWallpapers: (ids) => database.run(tables.savedWallpapers(ids)),

        claimWallpaper: (folder) => database.run(tables.claimWallpaper(folder)),

        stampApplied: (id) =>
          Effect.gen(function* () {
            yield* database.run(tables.stampApplied(id, yield* Clock.currentTimeMillis))
            announce()
          }),

        readOverrides: (id) => database.run(tables.readOverrides(id)),

        saveOverrides: (id, overrides) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            database.run(tables.saveOverrides(id, overrides, now)),
          ),

        mutate: (action) => {
          if (action.kind === 'remove') return removeWallpaper(action.id)
          const { provider, ...providerAction } = action
          return mutateProvider(provider, providerAction)
        },
      })
    }),
  )
}
