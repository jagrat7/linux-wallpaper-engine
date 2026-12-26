import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  Cause,
  Clock,
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  FiberMap,
  FiberSet,
  Option,
  type Scope,
  Stream,
} from 'effect'
import { HttpClient, type HttpClientResponse } from 'effect/http'
import {
  type IndexCatalogDownloadMeta,
  type IndexCatalogId,
  type IndexCatalogSource,
  INDEX_CATALOG_IDLE_TIMEOUT_MS,
  INDEX_CATALOG_META_FOLDER,
  INDEX_CATALOG_PAGE_SIZE,
  INDEX_CATALOG_TTL_MS,
} from '@wallpaperx/contracts/index-catalog'
import { providerDescriptor } from '@wallpaperx/contracts/provider'
import type {
  BrowseQuery,
  RemoteAction,
  RemoteControls,
  RemotePage,
  RemoteStatus,
} from '@wallpaperx/contracts/remote'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { RemoteUnavailable } from '../../../../shared/rpc/schema'
import {
  downloadFolder,
  DownloadFailed,
  messageOf,
  onDisk,
  writeStream,
} from '../../../utils/downloads'
import type { IRemote } from '../remote.interface'
import { joinShared } from '../remote.utils'
import type {
  CatalogDownload,
  CatalogOutage,
  IndexCatalogDeps,
  IndexCatalogOptions,
  IndexCatalogParts,
  IndexEntry,
  SavedIndex,
} from './index-catalog.types'
import {
  catalogControls,
  decodeCursor,
  decodeJson,
  encodeCursor,
  fileExists,
  fileUrl,
  isListablePath,
  isSavedIndex,
  matchesQuery,
  rawUrl,
  sortEntries,
  toRemoteItem,
  uniqueEntries,
  untitledEntry,
  OUTAGE_FIRST_MS,
  OUTAGE_MAX_MS,
  PROGRESS_INTERVAL_MS,
  savedIndexFolder,
} from './index-catalog.utils'

/**
 * An index catalog: an online catalog read from the one list file it
 * publishes, such as dharmx/walls' `docs/manifest.json`. Each catalog is a
 * subclass that reads its own index format. See
 * docs/adr/0004-remote-is-its-own-driver.md and
 * docs/adr/0012-index-catalogs-are-searched-in-the-app.md.
 *
 * Nothing is cloned. The index is fetched from raw.githubusercontent.com, cut
 * down to what browsing reads and saved on disk; after `INDEX_CATALOG_TTL_MS`
 * it is checked again with its ETag, which costs a 304 when nothing changed.
 * Search, filters, sorting and paging run on the saved index, and the cursor is
 * an offset into it. A request that receives nothing for
 * `INDEX_CATALOG_IDLE_TIMEOUT_MS` fails. When the catalog cannot be reached, or
 * its index cannot be read, it is in an outage until a timer ends it, for a
 * while that grows with each failure in a row; then `remote.status` is
 * announced so the Browse page tries again. A saved index is browsed through an
 * outage, so `status()` is unavailable only when there is none. Waits and
 * timeouts run on the context's `Clock`.
 *
 * A download fetches the one file into the catalog's download folder, with what
 * the index said about it beside it. The catalog's provider watches that
 * folder; the remote never touches the library. Taking a download back
 * interrupts its fiber.
 */
export abstract class IndexCatalogRemote implements IRemote {
  readonly id: IndexCatalogId

  private readonly label: string
  private readonly deps: IndexCatalogDeps
  // The index in memory, and the load in flight, which callers share
  private saved: SavedIndex | null = null
  private loading = new Map<'index', Fiber.Fiber<SavedIndex, RemoteUnavailable>>()
  private outage: CatalogOutage | null = null
  private downloads = new Map<string, CatalogDownload>()

  constructor(
    private readonly source: IndexCatalogSource,
    deps: IndexCatalogParts & Partial<IndexCatalogOptions>,
  ) {
    this.id = source.id
    this.label = providerDescriptor(source.id).label
    this.deps = {
      ...deps,
      folder: deps.folder ?? (() => downloadFolder(source.id)),
      indexFolder: deps.indexFolder ?? savedIndexFolder,
      emitStatusChange: deps.emitStatusChange ?? (() => {}),
      emitControlsChange: deps.emitControlsChange ?? (() => {}),
      timeoutMs: deps.timeoutMs ?? INDEX_CATALOG_IDLE_TIMEOUT_MS,
    }
  }

  /**
   * A catalog's remote. Its loads, outage timer and downloads run in the
   * current scope, with the context it is made in, and stop when the scope
   * closes. Tests pass their own `options`.
   */
  static make<T extends IndexCatalogRemote>(
    this: new (deps: IndexCatalogParts & Partial<IndexCatalogOptions>) => T,
    options: Partial<IndexCatalogOptions> = {},
  ): Effect.Effect<T, never, HttpClient.HttpClient | Scope.Scope> {
    return Effect.gen({ self: this }, function* () {
      const downloads = yield* FiberMap.make<string, MutationResult>()
      return new this({
        ...options,
        client: yield* HttpClient.HttpClient,
        fork: yield* FiberSet.makeRuntime(),
        outageTimer: yield* FiberHandle.make(),
        downloads,
        runDownload: yield* FiberMap.runtime(downloads)(),
      })
    })
  }

  /** The images in the catalog's index file. Empty when it is not the expected shape. */
  protected abstract parse(raw: unknown): IndexEntry[]

  /**
   * Sorts, filters and home sections from the index read so far. Starts reading
   * it when it is not in memory, and announces `remote.controls` when it
   * arrives, so the Browse page draws its categories.
   */
  get controls(): RemoteControls {
    if (!this.saved && !this.outage?.active) this.deps.fork(Effect.ignore(this.load))
    return catalogControls(this.saved?.entries ?? [])
  }

  /** Unavailable while the catalog cannot be reached, or its index read, and no saved index is in memory. */
  status(): RemoteStatus {
    const downloads = Array.from(this.downloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
    if (this.outage?.active && !this.saved) {
      return { state: 'unavailable', message: this.outage.message, downloads }
    }
    return { state: 'ready', downloads }
  }

  /**
   * One page of the catalog's images matching `query`, searched and filtered on
   * the saved index. A `limit` answers a preview with no next page. Fails with
   * `RemoteUnavailable` when there is no saved index and the catalog cannot be
   * reached or its index cannot be read.
   */
  browse(query: BrowseQuery): Effect.Effect<RemotePage, RemoteUnavailable> {
    return Effect.map(this.load, ({ entries }) => {
      const matching = sortEntries(
        entries.filter((entry) => matchesQuery(entry, query)),
        query.sort,
      )
      const toItems = (slice: IndexEntry[]) =>
        slice.map((entry) => toRemoteItem(this.source, this.label, entry))

      if (query.limit != null) {
        return { items: toItems(matching.slice(0, query.limit)), total: matching.length }
      }
      const offset = decodeCursor(query.cursor)
      const end = offset + INDEX_CATALOG_PAGE_SIZE
      return {
        items: toItems(matching.slice(offset, end)),
        nextCursor: end < matching.length ? encodeCursor(end) : undefined,
        total: matching.length,
        pageSize: INDEX_CATALOG_PAGE_SIZE,
      }
    })
  }

  /**
   * `download` saves one image, and what the index says about it, into the
   * download folder, and answers once it is there. `remove` stops a download in
   * progress, or deletes a finished one; the provider's watcher sees it go.
   */
  mutate(action: RemoteAction): Effect.Effect<MutationResult> {
    if (!isListablePath(action.id)) {
      return Effect.succeed({ success: false, error: `Not an image in ${this.label}'s catalog` })
    }
    return action.kind === 'download' ? this.download(action.id) : this.remove(action.id)
  }

  // ── The index ──────────────────────────────────────────────────────────

  /**
   * The index: the one in memory or on disk while it is younger than
   * `INDEX_CATALOG_TTL_MS` or the catalog is in an outage, else fetched or
   * confirmed with its ETag. When the check fails, a saved one is used as it
   * is. Callers share a load in flight.
   */
  private readonly load: Effect.Effect<SavedIndex, RemoteUnavailable> = Effect.suspend(() =>
    joinShared(this.loading, 'index', this.deps.fork, this.loadIndex),
  )

  private readonly loadIndex: Effect.Effect<SavedIndex, RemoteUnavailable> = Effect.gen(
    { self: this },
    function* () {
      const known = this.saved ?? (yield* this.readSavedIndex)
      const now = yield* Clock.currentTimeMillis
      const fresh = known !== null && now - known.checkedAt < INDEX_CATALOG_TTL_MS
      const index =
        known && (fresh || this.outage?.active)
          ? known
          : yield* this.fetchIndex(known).pipe(
              Effect.tap((fetched) =>
                this.saveIndex(fetched).pipe(
                  Effect.catch((error) =>
                    Effect.logError(`Saving the ${this.label} index failed:`, error.message),
                  ),
                ),
              ),
              Effect.catch((error) =>
                known
                  ? Effect.as(
                      Effect.logError(
                        `Checking the ${this.label} index failed, using the saved one:`,
                        error.message,
                      ),
                      known,
                    )
                  : Effect.fail(error),
              ),
            )
      const changed = index.entries !== this.saved?.entries
      this.saved = index
      // New categories for the home view and the filters
      if (changed) this.deps.emitControlsChange()
      return index
    },
  )

  /**
   * Fetches the index, or confirms `known` with its ETag. Anything but a
   * readable index, or a 304 for `known`, starts an outage, so a broken index
   * is not fetched again on every browse.
   */
  private fetchIndex(known: SavedIndex | null): Effect.Effect<SavedIndex, RemoteUnavailable> {
    return Effect.gen({ self: this }, function* () {
      const headers: Record<string, string> = known?.etag ? { 'If-None-Match': known.etag } : {}
      const response = yield* this.send(rawUrl(this.source, this.source.index), headers)
      if (response.status === 304 && known) {
        yield* this.recover
        return { ...known, checkedAt: yield* Clock.currentTimeMillis }
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* this.fail(`${this.label}'s wallpaper list answered HTTP ${response.status}.`)
      }
      const body = yield* this.whileSending(response.stream, () => new Cause.TimeoutError()).pipe(
        Stream.decodeText,
        Stream.mkString,
        Effect.catch(() => this.fail(this.unreachableMessage())),
      )
      const entries = Option.match(decodeJson(body), {
        onNone: (): IndexEntry[] => [],
        onSome: (raw) => uniqueEntries(this.parse(raw)),
      })
      if (entries.length === 0) {
        return yield* this.fail(`${this.label}'s wallpaper list has no images the app can read.`)
      }
      yield* this.recover
      return {
        index: this.source.index,
        entries,
        checkedAt: yield* Clock.currentTimeMillis,
        etag: response.headers.etag,
      }
    })
  }

  private readonly savedIndexFile: Effect.Effect<string> = Effect.promise(async () =>
    path.join(await this.deps.indexFolder(), `${this.id}.json`),
  )

  /** The saved index, unless it was read from a file the catalog no longer publishes. */
  private readonly readSavedIndex: Effect.Effect<SavedIndex | null> = Effect.flatMap(
    this.savedIndexFile,
    (file) =>
      Effect.promise(() => fs.readFile(file, 'utf8').catch(() => '')).pipe(
        Effect.map((text) => {
          const raw = Option.getOrNull(decodeJson(text))
          return isSavedIndex(raw) && raw.index === this.source.index ? raw : null
        }),
      ),
  )

  /** Saves `index` through a temporary file, so a crash never leaves half of one. */
  private saveIndex(index: SavedIndex): Effect.Effect<void, DownloadFailed> {
    return Effect.flatMap(this.savedIndexFile, (file) =>
      onDisk(async () => {
        await fs.mkdir(path.dirname(file), { recursive: true })
        await fs.writeFile(`${file}.part`, JSON.stringify(index))
        await fs.rename(`${file}.part`, file)
      }),
    )
  }

  // ── Requests and outages ───────────────────────────────────────────────

  /**
   * Asks for `url`. Fails with `RemoteUnavailable` during an outage, and
   * starts one when the server cannot be reached, sends nothing for
   * `timeoutMs`, or answers 429 or 5xx. The caller ends an outage once the
   * answer is readable.
   */
  private send(
    url: string,
    headers: Record<string, string> = {},
  ): Effect.Effect<HttpClientResponse.HttpClientResponse, RemoteUnavailable> {
    return Effect.suspend(() => {
      if (this.outage?.active) {
        return Effect.fail(new RemoteUnavailable({ message: this.outage.message }))
      }
      return this.deps.client.get(url, { headers }).pipe(
        Effect.timeout(this.deps.timeoutMs),
        Effect.catch(() => this.fail(this.unreachableMessage())),
        Effect.flatMap((response) =>
          response.status === 429 || response.status >= 500
            ? this.fail(
                `${this.label} is not answering right now (HTTP ${response.status}). Trying again shortly.`,
              )
            : Effect.succeed(response),
        ),
      )
    })
  }

  /** `body`, failing with `stopped()` once the server sends nothing of it for `timeoutMs`. */
  private whileSending<E, E2>(
    body: Stream.Stream<Uint8Array, E>,
    stopped: () => E2,
  ): Stream.Stream<Uint8Array, E | E2> {
    return Stream.timeoutOrElse(body, {
      duration: this.deps.timeoutMs,
      orElse: () => Stream.fail(stopped()),
    })
  }

  private unreachableMessage(): string {
    return `${this.label} can't be reached. Check your internet connection.`
  }

  /**
   * Starts an outage, announces `remote.status` and fails with why. It doubles
   * with each one in a row; when its timer ends it, `remote.status` is
   * announced again so the Browse page tries once more. An outage that ran out
   * still counts as a strike if the next request fails.
   */
  private fail(message: string): Effect.Effect<never, RemoteUnavailable> {
    return Effect.suspend(() => {
      const strikes = (this.outage?.strikes ?? 0) + 1
      const length = Math.min(OUTAGE_FIRST_MS * 2 ** (strikes - 1), OUTAGE_MAX_MS)
      const outage: CatalogOutage = { message, strikes, active: true }
      this.outage = outage
      this.deps.emitStatusChange()
      const end = Effect.sync(() => {
        outage.active = false
        this.deps.emitStatusChange()
      })
      return FiberHandle.run(this.deps.outageTimer, Effect.delay(end, length))
    }).pipe(Effect.andThen(Effect.fail(new RemoteUnavailable({ message }))))
  }

  /** The catalog answered something readable: any outage is over. */
  private readonly recover: Effect.Effect<void> = Effect.suspend(() => {
    if (!this.outage) return Effect.void
    this.outage = null
    this.deps.emitStatusChange()
    return FiberHandle.clear(this.deps.outageTimer)
  })

  // ── Downloads ──────────────────────────────────────────────────────────

  /** Where `file` lands, and what is saved beside it. */
  private filesOf(file: string): Effect.Effect<{ image: string; meta: string }> {
    return Effect.promise(async () => {
      const folder = await this.deps.folder()
      return {
        image: path.join(folder, file),
        meta: path.join(folder, INDEX_CATALOG_META_FOLDER, `${file}.json`),
      }
    })
  }

  private download(file: string): Effect.Effect<MutationResult> {
    return Effect.gen({ self: this }, function* () {
      if (this.downloads.has(file)) return { success: true }
      const target = yield* this.filesOf(file)
      if (yield* Effect.promise(() => fileExists(target.image))) return { success: true }

      const entry = this.saved?.entries.find((candidate) => candidate.path === file)
      const download: CatalogDownload = { current: 0, total: entry?.bytes ?? 0 }
      this.downloads.set(file, download)
      this.deps.emitStatusChange()
      const saving = this.saveImage(
        fileUrl(this.source, file),
        target,
        entry ?? untitledEntry(file),
        download,
      ).pipe(
        Effect.as<MutationResult>({ success: true }),
        Effect.catch((error) =>
          Effect.succeed({
            success: false,
            error:
              error instanceof RemoteUnavailable
                ? error.message
                : `Downloading from ${this.label} failed: ${error.message}`,
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.downloads.delete(file)
            this.deps.emitStatusChange()
          }),
        ),
      )
      const exit = yield* Fiber.await(this.deps.runDownload(file, saving))
      if (Exit.isSuccess(exit)) return exit.value
      // Taken back while it ran
      if (Cause.hasInterruptsOnly(exit.cause)) return { success: true }
      return {
        success: false,
        error: `Downloading from ${this.label} failed: ${messageOf(Cause.squash(exit.cause))}`,
      }
    })
  }

  /**
   * Streams the image into a hidden part file beside it, saves what the index
   * says about it, then moves the image into place: the provider sees it only
   * once it is whole and its details are there. Fails when the server sends
   * nothing for `timeoutMs`, before the answer or during it. The part file goes
   * however it ends.
   */
  private saveImage(
    url: string,
    target: { image: string; meta: string },
    entry: IndexEntry,
    download: CatalogDownload,
  ): Effect.Effect<void, RemoteUnavailable | DownloadFailed> {
    const partFile = path.join(path.dirname(target.image), `.${path.basename(target.image)}.part`)
    return Effect.gen({ self: this }, function* () {
      yield* onDisk(() => fs.mkdir(path.dirname(target.image), { recursive: true }))
      const response = yield* this.send(url).pipe(
        // Any answer for the image means the catalog is reachable
        Effect.tap(() => this.recover),
        Effect.filterOrFail(
          (answer) => answer.status >= 200 && answer.status < 300,
          (answer) => new DownloadFailed({ message: `the server answered HTTP ${answer.status}` }),
        ),
      )
      download.total = Number(response.headers['content-length']) || download.total
      const body = this.whileSending(
        response.stream,
        () => new DownloadFailed({ message: 'it stopped sending the image' }),
      )
      let announcedAt = 0
      yield* writeStream(body, partFile, (bytes) =>
        Clock.clockWith((clock) =>
          Effect.sync(() => {
            download.current += bytes
            const now = clock.currentTimeMillisUnsafe()
            if (now - announcedAt >= PROGRESS_INTERVAL_MS) {
              announcedAt = now
              this.deps.emitStatusChange()
            }
          }),
        ),
      )

      const meta: IndexCatalogDownloadMeta = {
        title: entry.title,
        category: entry.category,
        tags: entry.tags,
        width: entry.width,
        height: entry.height,
      }
      yield* onDisk(async () => {
        await fs.mkdir(path.dirname(target.meta), { recursive: true })
        await fs.writeFile(target.meta, `${JSON.stringify(meta, null, 2)}\n`)
        await fs.rename(partFile, target.image)
      })
    }).pipe(
      Effect.catchTag('HttpClientError', (error) =>
        Effect.fail(new DownloadFailed({ message: error.message })),
      ),
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Effect.promise(() => fs.rm(partFile, { force: true })) : Effect.void,
      ),
    )
  }

  private remove(file: string): Effect.Effect<MutationResult> {
    return Effect.gen({ self: this }, function* () {
      if (this.downloads.has(file)) {
        yield* FiberMap.remove(this.deps.downloads, file)
        return { success: true }
      }
      const target = yield* this.filesOf(file)
      if (!(yield* Effect.promise(() => fileExists(target.image)))) {
        return { success: false, error: 'This wallpaper is not downloaded' }
      }
      return yield* onDisk(async () => {
        await fs.rm(target.image)
        await fs.rm(target.meta, { force: true })
      }).pipe(
        Effect.as<MutationResult>({ success: true }),
        Effect.catch((error) => Effect.succeed({ success: false, error: error.message })),
      )
    })
  }
}
