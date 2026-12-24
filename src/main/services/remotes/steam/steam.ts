import { Clock, Effect, type Fiber, FiberHandle, FiberSet, Result, type Scope } from 'effect'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import type {
  BrowseQuery,
  RemoteAction,
  RemoteDownload,
  RemotePage,
  RemoteStatus,
} from '@wallpaperx/contracts/remote'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { UGC_TYPE_ITEMS_READY_TO_USE, WORKSHOP_MAX_RESULTS } from '@wallpaperx/contracts/workshop'
import { RemoteUnavailable } from '../../../../shared/rpc/schema'
import {
  decodeWorkshopCursor,
  encodeWorkshopCursor,
} from '../../../../shared/utils/workshop-cursor'
import type { IRemote } from '../remote.interface'
import { every, joinShared } from '../remote.utils'
import type {
  SteamClient,
  SteamRemoteDeps,
  SteamRemoteOptions,
  SteamworksModule,
  SteamWorkshopClient,
  TrackedDownload,
} from './steam.types'
import {
  AUTO_CONNECT_INTERVAL_MS,
  buildSteamFilterCombinations,
  defaultIsSteamRunning,
  DOWNLOAD_IDLE_TIMEOUT_MS,
  DOWNLOAD_POLL_INTERVAL_MS,
  mapSteamItems,
  mergeSteamItemsBySource,
  parseSteamWorkshopId,
  resolveSteamQueryType,
  settleSteamPageResults,
  STEAM_DISCONNECTED_MESSAGE,
  STEAM_ITEM_STATE_DOWNLOAD_PENDING,
  STEAM_ITEM_STATE_DOWNLOADING,
  STEAM_ITEM_STATE_INSTALLED,
  STEAM_NOT_RUNNING_MESSAGE,
  STEAM_PAGE_SIZE,
  STEAM_REMOTE_CONTROLS,
  toSafeNumber,
} from './steam.utils'

/**
 * The Steam Workshop online catalog, built on `steamworks.js`.
 * See docs/adr/0004-remote-is-its-own-driver.md.
 *
 * Starts idle and connects lazily on the first read or mutation. When Steam is
 * unreachable before the first connection, looks for the Steam process every
 * few seconds until it connects, and announces `remote.status` on the
 * invalidation service. After a connection succeeds, watches that Steam still
 * runs, so a later exit announces `remote.status` without risking a second
 * native `init`. While downloads are active, polls Steam for byte progress and
 * announces `remote.status` whenever progress changes. Each of these is a fiber
 * repeated on a `Schedule` in the remote's scope, so closing the scope stops it.
 */
export class SteamRemote implements IRemote {
  // steamworks.js@0.4.0 keeps one process-wide native client and starts a 30 Hz runCallbacks
  // interval on the first successful init; a throwing second init drops the native client while
  // leaving that interval running, causing a native panic. Share one owner for the process.
  private static processSteamClient: SteamClient | null = null
  private static processSteamInit: Promise<SteamClient> | null = null

  readonly id = 'steam' as const
  readonly controls = STEAM_REMOTE_CONTROLS

  private client: SteamWorkshopClient | null = null
  // The connection attempt in flight, which callers share
  private connecting = new Map<'connect', Fiber.Fiber<SteamWorkshopClient | null>>()
  private hasInitialized = false
  private connectionState: 'unknown' | 'ready' | 'unavailable' = 'unknown'
  private unavailableMessage = STEAM_NOT_RUNNING_MESSAGE
  // Whether the download poll runs, set in the same step that starts or ends it
  private polling = false
  private trackedDownloads = new Map<string, TrackedDownload>()

  private constructor(private readonly deps: SteamRemoteDeps) {}

  /**
   * A Steam remote. Its connection, its watch on Steam and its download polls
   * run in the current scope, and stop when the scope closes. Tests pass their
   * own `options`.
   */
  static make(
    options: Partial<SteamRemoteOptions> = {},
  ): Effect.Effect<SteamRemote, never, Scope.Scope> {
    return Effect.gen(function* () {
      return new SteamRemote({
        initClient: options.initClient ?? (() => SteamRemote.initSteamworksClient()),
        isSteamRunning: options.isSteamRunning ?? defaultIsSteamRunning,
        emitStatusChange: options.emitStatusChange ?? (() => {}),
        reconnectIntervalMs: options.reconnectIntervalMs ?? AUTO_CONNECT_INTERVAL_MS,
        downloadPollIntervalMs: options.downloadPollIntervalMs ?? DOWNLOAD_POLL_INTERVAL_MS,
        downloadIdleTimeoutMs: options.downloadIdleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS,
        fork: yield* FiberSet.makeRuntime(),
        reconnecting: yield* FiberHandle.make(),
        watching: yield* FiberHandle.make(),
        polling: yield* FiberHandle.make(),
      })
    })
  }

  /**
   * Returns the process-wide `steamworks.js` client, initializing it at most once per process
   * so concurrent callers never trigger a second native `init`.
   */
  private static initSteamworksClient(): Promise<SteamClient> {
    if (SteamRemote.processSteamClient) return Promise.resolve(SteamRemote.processSteamClient)
    if (SteamRemote.processSteamInit) return SteamRemote.processSteamInit

    const pending = import('steamworks.js')
      .then((steamworksModule: SteamworksModule) => {
        const client = steamworksModule.init(WALLPAPER_ENGINE_APP_ID)
        SteamRemote.processSteamClient = client
        return client
      })
      .finally(() => {
        if (SteamRemote.processSteamInit === pending) SteamRemote.processSteamInit = null
      })

    SteamRemote.processSteamInit = pending
    return pending
  }

  /**
   * Ready before the first connection attempt, which has not looked yet, and
   * while connected to Steam. Starts a one-shot connection check on the first
   * call so callers that only read status still learn when Steam is unavailable.
   */
  status(): RemoteStatus {
    if (this.connectionState === 'unknown' && this.connecting.size === 0) {
      this.deps.fork(this.attemptConnect)
    }

    if (this.connectionState === 'unavailable') {
      return {
        state: 'unavailable',
        message: this.unavailableMessage,
        downloads: [],
      }
    }

    return {
      state: 'ready',
      downloads: this.snapshotDownloads(),
    }
  }

  /** Queries one page of Steam Workshop items matching `query`. */
  browse(query: BrowseQuery): Effect.Effect<RemotePage, RemoteUnavailable> {
    return Effect.gen({ self: this }, function* () {
      const client = yield* this.ensureClient
      const page = decodeWorkshopCursor(query.cursor)
      const search = query.search?.trim() || undefined
      const { queryType, rankedByTrendDays } = resolveSteamQueryType(query.sort, search)
      const combinations = buildSteamFilterCombinations(query.filters)

      const results = yield* Effect.tryPromise({
        try: () =>
          settleSteamPageResults(
            combinations.map((requiredTags) =>
              client.workshop.getAllItems(
                page,
                queryType,
                UGC_TYPE_ITEMS_READY_TO_USE,
                WALLPAPER_ENGINE_APP_ID,
                WALLPAPER_ENGINE_APP_ID,
                {
                  searchText: search,
                  matchAnyTag: false,
                  requiredTags: requiredTags.length > 0 ? requiredTags : undefined,
                  rankedByTrendDays,
                  includeAdditionalPreviews: false,
                  includeLongDescription: false,
                  includeMetadata: true,
                },
              ),
            ),
            page,
          ),
        catch: (error) => error,
      }).pipe(
        Effect.catch((error) =>
          Effect.gen({ self: this }, function* () {
            // Steam answered with an error while it runs: a bug, not an outage
            if (yield* this.isSteamRunning) return yield* Effect.die(error)
            yield* this.markUnavailable(
              this.hasInitialized ? STEAM_DISCONNECTED_MESSAGE : STEAM_NOT_RUNNING_MESSAGE,
            )
            return yield* new RemoteUnavailable({ message: this.unavailableMessage })
          }),
        ),
      )

      const mergedRawItems = mergeSteamItemsBySource(
        results.map((result) => result.items),
        query.limit,
      )
      const mapped = mapSteamItems(mergedRawItems)
      const items = query.limit != null ? mapped.slice(0, query.limit) : mapped
      const total = Math.min(
        results.reduce((sum, result) => sum + result.totalResults, 0),
        WORKSHOP_MAX_RESULTS,
      )
      const pageSize = Math.max(results.length * STEAM_PAGE_SIZE, 1)
      const hasNextPage = results.some(
        (result) =>
          result.returnedResults > 0 &&
          page * STEAM_PAGE_SIZE < Math.min(result.totalResults, WORKSHOP_MAX_RESULTS),
      )

      return {
        items,
        nextCursor: query.limit == null && hasNextPage ? encodeWorkshopCursor(page + 1) : undefined,
        total,
        pageSize,
      }
    })
  }

  /** Subscribes and starts a high-priority download, or unsubscribes from a Workshop item. */
  mutate(action: RemoteAction): Effect.Effect<MutationResult> {
    const itemId = parseSteamWorkshopId(action.id)
    if (itemId == null) {
      return Effect.succeed({ success: false, error: 'Invalid Steam Workshop item id' })
    }

    return Effect.gen({ self: this }, function* () {
      const connected = yield* Effect.result(this.ensureClient)
      if (Result.isFailure(connected)) return { success: false, error: connected.failure.message }
      const client = connected.success

      if (action.kind === 'download') {
        return yield* Effect.tryPromise(() => client.workshop.subscribe(itemId)).pipe(
          Effect.andThen(
            Effect.try(() => {
              client.workshop.download(itemId, true)
            }),
          ),
          Effect.andThen(this.trackDownload(action.id, client, itemId)),
          Effect.as<MutationResult>({ success: true }),
          Effect.catch(() =>
            Effect.succeed({
              success: false,
              error: 'Steam could not subscribe to this wallpaper',
            }),
          ),
        )
      }

      return yield* Effect.tryPromise(() => client.workshop.unsubscribe(itemId)).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            if (!this.trackedDownloads.delete(action.id)) return Effect.void
            this.deps.emitStatusChange()
            return this.trackedDownloads.size === 0 ? this.stopPolling : Effect.void
          }),
        ),
        Effect.as<MutationResult>({ success: true }),
        Effect.catch(() =>
          Effect.succeed({
            success: false,
            error: 'Steam could not unsubscribe from this wallpaper',
          }),
        ),
      )
    })
  }

  // ── The connection ─────────────────────────────────────────────────────

  private readonly isSteamRunning: Effect.Effect<boolean> = Effect.promise(() =>
    this.deps.isSteamRunning(),
  )

  private readonly ensureClient: Effect.Effect<SteamWorkshopClient, RemoteUnavailable> =
    Effect.suspend(() => {
      if (this.client) return Effect.succeed(this.client)
      const unavailable = () => new RemoteUnavailable({ message: this.unavailableMessage })
      if (this.hasInitialized) return Effect.fail(unavailable())
      return Effect.flatMap(this.attemptConnect, (client) =>
        client ? Effect.succeed(client) : Effect.fail(unavailable()),
      )
    })

  /** The client, connecting once when it never has. Callers share an attempt in flight. */
  private readonly attemptConnect: Effect.Effect<SteamWorkshopClient | null> = Effect.suspend(
    () => {
      if (this.client) return Effect.succeed(this.client)
      if (this.hasInitialized) return Effect.succeed(null)
      return joinShared(this.connecting, 'connect', this.deps.fork, this.connect)
    },
  )

  private readonly connect: Effect.Effect<SteamWorkshopClient | null> = Effect.tryPromise(() =>
    this.deps.initClient(),
  ).pipe(
    Effect.flatMap((client) =>
      Effect.gen({ self: this }, function* () {
        const wasUnavailable = this.connectionState === 'unavailable'
        this.client = client
        this.hasInitialized = true
        this.connectionState = 'ready'
        yield* FiberHandle.clear(this.deps.reconnecting)
        if (yield* this.isSteamRunning) yield* this.startWatching
        if (wasUnavailable) this.deps.emitStatusChange()
        return client
      }),
    ),
    Effect.catch(() => Effect.as(this.markUnavailable(STEAM_NOT_RUNNING_MESSAGE), null)),
  )

  /**
   * Steam can't be used: forget the client and its downloads, and look for the
   * Steam process again unless it connected once. Never stops the fiber it is
   * called from: the watch on Steam ends by itself once there is no client.
   */
  private markUnavailable(message: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const wasUnavailable = this.connectionState === 'unavailable'
      const hadDownloads = this.trackedDownloads.size > 0
      this.client = null
      this.connectionState = 'unavailable'
      this.unavailableMessage = message
      this.trackedDownloads.clear()
      if (!wasUnavailable || hadDownloads) this.deps.emitStatusChange()
      return Effect.andThen(
        this.stopPolling,
        this.hasInitialized ? Effect.void : this.startReconnecting,
      )
    })
  }

  /** Looks for the Steam process every few seconds, and connects once it runs. */
  private readonly startReconnecting: Effect.Effect<void> = Effect.suspend(() =>
    FiberHandle.run(
      this.deps.reconnecting,
      every(
        this.deps.reconnectIntervalMs,
        Effect.gen({ self: this }, function* () {
          if (this.hasInitialized) return false
          if (this.client || this.connecting.size > 0) return true
          if (yield* this.isSteamRunning) this.deps.fork(this.attemptConnect)
          return true
        }),
      ),
      { onlyIfMissing: true },
    ),
  ).pipe(Effect.asVoid)

  /** Checks every few seconds that Steam still runs, until it exits. */
  private readonly startWatching: Effect.Effect<void> = Effect.suspend(() =>
    FiberHandle.run(
      this.deps.watching,
      every(
        this.deps.reconnectIntervalMs,
        Effect.gen({ self: this }, function* () {
          if (!this.client) return false
          const running = yield* this.isSteamRunning
          if (running || !this.client) return true
          yield* this.markUnavailable(STEAM_DISCONNECTED_MESSAGE)
          return false
        }),
      ),
      { onlyIfMissing: true },
    ),
  ).pipe(Effect.asVoid)

  // ── Downloads ──────────────────────────────────────────────────────────

  private trackDownload(
    id: string,
    client: SteamWorkshopClient,
    itemId: bigint,
  ): Effect.Effect<void> {
    return Clock.clockWith((clock) =>
      Effect.suspend(() => {
        const info = client.workshop.downloadInfo(itemId)
        const current = info ? toSafeNumber(info.current) : 0
        const total = info ? toSafeNumber(info.total) : 0
        this.trackedDownloads.set(id, {
          current,
          total,
          lastProgressAt: clock.currentTimeMillisUnsafe(),
        })
        this.deps.emitStatusChange()
        return this.startPolling
      }),
    )
  }

  /** Polls the downloads every second while there are any. */
  private readonly startPolling: Effect.Effect<void> = Effect.suspend(() => {
    if (this.polling) return Effect.void
    this.polling = true
    return FiberHandle.run(
      this.deps.polling,
      every(this.deps.downloadPollIntervalMs, this.pollDownloads),
    ).pipe(Effect.asVoid)
  })

  private readonly stopPolling: Effect.Effect<void> = Effect.suspend(() => {
    this.polling = false
    return FiberHandle.clear(this.deps.polling)
  })

  /** One poll of the downloads' progress. Answers whether to poll again. */
  private readonly pollDownloads: Effect.Effect<boolean> = Clock.clockWith((clock) =>
    Effect.sync(() => {
      if (!this.client) {
        if (this.trackedDownloads.size > 0) {
          this.trackedDownloads.clear()
          this.deps.emitStatusChange()
        }
        this.polling = false
        return false
      }

      let changed = false
      const now = clock.currentTimeMillisUnsafe()

      for (const [id, entry] of this.trackedDownloads) {
        const itemId = parseSteamWorkshopId(id)
        if (itemId == null) {
          this.trackedDownloads.delete(id)
          changed = true
          continue
        }

        const downloadInfo = this.client.workshop.downloadInfo(itemId)
        const activeDownload =
          downloadInfo && downloadInfo.total > 0n && downloadInfo.current < downloadInfo.total

        if (activeDownload) {
          const current = toSafeNumber(downloadInfo.current)
          const total = toSafeNumber(downloadInfo.total)
          if (current !== entry.current || total !== entry.total) {
            this.trackedDownloads.set(id, { current, total, lastProgressAt: now })
            changed = true
          }
          continue
        }

        const itemState = this.client.workshop.state(itemId)
        const isInstalledAndIdle =
          (itemState & STEAM_ITEM_STATE_INSTALLED) !== 0 &&
          (itemState & (STEAM_ITEM_STATE_DOWNLOADING | STEAM_ITEM_STATE_DOWNLOAD_PENDING)) === 0

        if (isInstalledAndIdle || now - entry.lastProgressAt >= this.deps.downloadIdleTimeoutMs) {
          this.trackedDownloads.delete(id)
          changed = true
        }
      }

      if (changed) this.deps.emitStatusChange()
      this.polling = this.trackedDownloads.size > 0
      return this.polling
    }),
  )

  private snapshotDownloads(): RemoteDownload[] {
    return Array.from(this.trackedDownloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
  }
}
