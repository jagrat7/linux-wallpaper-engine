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
  type Scope,
} from 'effect'
import { HttpClient } from 'effect/http'
import type {
  BrowseQuery,
  RemoteAction,
  RemotePage,
  RemoteStatus,
} from '@wallpaperx/contracts/remote'
import {
  WALLHAVEN_CACHE_TTL_MS,
  WALLHAVEN_ID_PATTERN,
  WALLHAVEN_META_FOLDER,
  WALLHAVEN_RATE_LIMIT,
  WALLHAVEN_REQUEST_TIMEOUT_MS,
  parseWallhavenFileName,
} from '@wallpaperx/contracts/wallhaven'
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
  WallhavenAnswer,
  WallhavenDownload,
  WallhavenOutage,
  WallhavenRemoteDeps,
  WallhavenRemoteOptions,
} from './wallhaven.types'
import {
  WALLHAVEN_REMOTE_CONTROLS,
  decodeInfoAnswer,
  decodeSearchAnswer,
  extensionOf,
  infoUrl,
  randomSeed,
  rateLimitBackoff,
  rateLimitWait,
  searchUrl,
  toDownloadMeta,
  toRemotePage,
  type WallhavenInfo,
  type WallhavenRequestError,
  OUTAGE_FIRST_MS,
  OUTAGE_MAX_MS,
  RATE_LIMITED_MS,
  PROGRESS_INTERVAL_MS,
  OFFLINE_MESSAGE,
  RATE_LIMITED_MESSAGE,
  UNREADABLE_MESSAGE,
  serverDownMessage,
  requestError,
  downloadError,
} from './wallhaven.utils'

/**
 * The Wallhaven online catalog, over its public API. See
 * docs/adr/0004-remote-is-its-own-driver.md and https://wallhaven.cc/help/api.
 *
 * Browses SFW wallpapers without an API key. Keeps every call under Wallhaven's
 * 45 a minute, waits and retries on a 429 as `rateLimitBackoff` says, and reuses
 * an answer for `WALLHAVEN_CACHE_TTL_MS`, sharing a request in flight. When
 * Wallhaven cannot be reached, or keeps refusing, `status()` says so until a
 * timer ends the outage, for a while that grows with each failure in a row; it
 * then reads ready again and announces `remote.status`, so the Browse page tries
 * again. Waits and timeouts run on the context's `Clock`.
 *
 * A download fetches the wallpaper's details, for its tags and uploader, then the
 * image into the app's download folder, which the Wallhaven provider watches. It
 * never touches the library: the file landing on disk is what adds it. Taking a
 * download back interrupts its fiber.
 */
export class WallhavenRemote implements IRemote {
  readonly id = 'wallhaven' as const
  readonly controls = WALLHAVEN_REMOTE_CONTROLS

  // When each API call in the last minute went out
  private sent: number[] = []
  // Answers by URL, and requests in flight, which callers share
  private answers = new Map<string, { at: number; value: unknown }>()
  private inFlight = new Map<
    string,
    Fiber.Fiber<unknown, RemoteUnavailable | WallhavenRequestError>
  >()
  private outage: WallhavenOutage | null = null
  private downloads = new Map<string, WallhavenDownload>()
  private seed: { value: string; at: number } | null = null

  private constructor(private readonly deps: WallhavenRemoteDeps) {}

  /**
   * A Wallhaven remote. Its requests, outage timer and downloads run in the
   * current scope, with the context it is made in, and stop when the scope
   * closes. Tests pass their own `options`.
   */
  static make(
    options: Partial<WallhavenRemoteOptions> = {},
  ): Effect.Effect<WallhavenRemote, never, HttpClient.HttpClient | Scope.Scope> {
    return Effect.gen(function* () {
      const downloads = yield* FiberMap.make<string, MutationResult>()
      return new WallhavenRemote({
        client: yield* HttpClient.HttpClient,
        fork: yield* FiberSet.makeRuntime(),
        outageTimer: yield* FiberHandle.make(),
        downloads,
        runDownload: yield* FiberMap.runtime(downloads)(),
        folder: options.folder ?? (() => downloadFolder('wallhaven')),
        emitStatusChange: options.emitStatusChange ?? (() => {}),
        timeoutMs: options.timeoutMs ?? WALLHAVEN_REQUEST_TIMEOUT_MS,
      })
    })
  }

  /** Unavailable while an outage lasts, with why; otherwise ready, with the downloads in progress. */
  status(): RemoteStatus {
    const downloads = Array.from(this.downloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
    if (this.outage?.active) {
      return { state: 'unavailable', message: this.outage.message, downloads }
    }
    return { state: 'ready', downloads }
  }

  /** One page of SFW wallpapers matching `query`. Fails with `RemoteUnavailable` during an outage. */
  browse(query: BrowseQuery): Effect.Effect<RemotePage, RemoteUnavailable> {
    return this.randomSeed.pipe(
      Effect.flatMap((seed) => this.request(searchUrl(query, seed), decodeSearchAnswer)),
      Effect.map((answer) => toRemotePage(answer, query)),
      // A search Wallhaven refuses with a 4xx is a bug in the query, not an outage
      Effect.catchTag('WallhavenRequestError', (error) => Effect.die(error)),
    )
  }

  /**
   * `download` saves the wallpaper and what Wallhaven says about it into the
   * download folder, and answers once it is there. `remove` stops a download in
   * progress, or deletes a finished one; the provider's watcher sees it go.
   */
  mutate(action: RemoteAction): Effect.Effect<MutationResult> {
    if (!WALLHAVEN_ID_PATTERN.test(action.id)) {
      return Effect.succeed({ success: false, error: 'Invalid Wallhaven wallpaper id' })
    }
    return action.kind === 'download' ? this.download(action.id) : this.remove(action.id)
  }

  // ── Requests ───────────────────────────────────────────────────────────

  /**
   * The answer at `url`, checked by `decode`: remembered, shared while in
   * flight, or fetched within the rate limit. An answer that is not JSON, or not
   * what `decode` expects, starts an outage like a server error.
   */
  private request<A>(
    url: string,
    decode: (body: string) => Effect.Effect<A, unknown>,
  ): Effect.Effect<A, RemoteUnavailable | WallhavenRequestError> {
    return Clock.clockWith((clock) => {
      if (this.outage?.active) {
        return Effect.fail(new RemoteUnavailable({ message: this.outage.message }))
      }
      const remembered = this.answers.get(url)
      if (remembered && clock.currentTimeMillisUnsafe() - remembered.at < WALLHAVEN_CACHE_TTL_MS) {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- remembered under the URL `decode` checked it for
        return Effect.succeed(remembered.value as A)
      }
      const fetched = this.fetchAnswer(url, decode).pipe(
        Effect.tap((value) =>
          Effect.map(Clock.currentTimeMillis, (at) => {
            this.answers.set(url, { at, value })
            this.forgetStaleAnswers(at)
          }),
        ),
      )
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shared under the URL `decode` checks it for
      return joinShared(this.inFlight, url, this.deps.fork, fetched) as Effect.Effect<
        A,
        RemoteUnavailable | WallhavenRequestError
      >
    })
  }

  /**
   * Asks Wallhaven within the rate limit, backing off on 429. Any outage ends
   * only once Wallhaven answered something readable, so an unreadable answer
   * after one lengthens the next.
   */
  private fetchAnswer<A>(
    url: string,
    decode: (body: string) => Effect.Effect<A, unknown>,
  ): Effect.Effect<A, RemoteUnavailable | WallhavenRequestError> {
    return Effect.gen({ self: this }, function* () {
      const answer = yield* this.call(url).pipe(
        Effect.repeat({ schedule: rateLimitBackoff, while: (last) => last.status === 429 }),
      )
      if (answer.status === 429) return yield* this.fail(RATE_LIMITED_MESSAGE, RATE_LIMITED_MS)
      if (answer.status >= 500) return yield* this.fail(serverDownMessage(answer.status))
      if (answer.status < 200 || answer.status >= 300) {
        yield* this.recover
        return yield* requestError(answer.status)
      }
      const value = yield* decode(answer.body).pipe(
        Effect.catch(() => this.fail(UNREADABLE_MESSAGE)),
      )
      yield* this.recover
      return value
    })
  }

  /**
   * One call once it fits in the rate limit, read whole. The answer's body
   * counts against the timeout too: a stalled one fails like no answer, and
   * starts an outage.
   */
  private call(url: string): Effect.Effect<WallhavenAnswer, RemoteUnavailable> {
    const ask = this.deps.client.get(url, { headers: { Accept: 'application/json' } }).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (body) => ({
          status: response.status,
          body,
          retryAfter: response.headers['retry-after'] ?? null,
        })),
      ),
      Effect.timeout(this.deps.timeoutMs),
      Effect.catch(() => this.fail(OFFLINE_MESSAGE)),
    )
    return Effect.andThen(this.waitForSlot, ask)
  }

  /** Waits until another call fits in Wallhaven's rate limit, then counts it. */
  private readonly waitForSlot: Effect.Effect<void> = Effect.gen({ self: this }, function* () {
    for (;;) {
      const now = yield* Clock.currentTimeMillis
      this.sent = this.sent.filter((at) => now - at < WALLHAVEN_RATE_LIMIT.windowMs)
      const wait = rateLimitWait(this.sent, now, WALLHAVEN_RATE_LIMIT)
      if (wait <= 0) {
        this.sent.push(now)
        return
      }
      yield* Effect.sleep(wait)
    }
  })

  private forgetStaleAnswers(now: number): void {
    for (const [url, { at }] of this.answers) {
      if (now - at >= WALLHAVEN_CACHE_TTL_MS) this.answers.delete(url)
    }
  }

  /** One seed for random sorts until the cache forgets the answers it gave. */
  private readonly randomSeed: Effect.Effect<string> = Effect.map(
    Clock.currentTimeMillis,
    (now) => {
      if (!this.seed || now - this.seed.at >= WALLHAVEN_CACHE_TTL_MS) {
        this.seed = { value: randomSeed(), at: now }
      }
      return this.seed.value
    },
  )

  // ── Outages ────────────────────────────────────────────────────────────

  /**
   * Starts an outage, announces `remote.status` and fails with why. It lasts
   * `duration`, or doubles with each one in a row; when its timer ends it,
   * `remote.status` is announced again so the Browse page tries once more. An
   * outage that ran out still counts as a strike if the next request fails.
   */
  private fail(message: string, duration?: number): Effect.Effect<never, RemoteUnavailable> {
    return Effect.suspend(() => {
      const strikes = (this.outage?.strikes ?? 0) + 1
      const length = duration ?? Math.min(OUTAGE_FIRST_MS * 2 ** (strikes - 1), OUTAGE_MAX_MS)
      const outage: WallhavenOutage = { message, strikes, active: true }
      this.outage = outage
      this.deps.emitStatusChange()
      const end = Effect.sync(() => {
        outage.active = false
        this.deps.emitStatusChange()
      })
      return FiberHandle.run(this.deps.outageTimer, Effect.delay(end, length))
    }).pipe(Effect.andThen(Effect.fail(new RemoteUnavailable({ message }))))
  }

  /** Wallhaven answered: any outage is over, and the next failure starts the count again. */
  private readonly recover: Effect.Effect<void> = Effect.suspend(() => {
    if (!this.outage) return Effect.void
    this.outage = null
    this.deps.emitStatusChange()
    return FiberHandle.clear(this.deps.outageTimer)
  })

  // ── Downloads ──────────────────────────────────────────────────────────

  private readonly folder: Effect.Effect<string> = Effect.promise(async () => this.deps.folder())

  private download(id: string): Effect.Effect<MutationResult> {
    return Effect.gen({ self: this }, function* () {
      if (this.downloads.has(id)) return { success: true }
      const folder = yield* this.folder
      if (yield* this.downloadedFile(folder, id)) return { success: true }

      const download: WallhavenDownload = { current: 0, total: 0 }
      this.downloads.set(id, download)
      this.deps.emitStatusChange()
      const saving = this.request(infoUrl(id), decodeInfoAnswer).pipe(
        Effect.flatMap((info) => this.saveImage(folder, info, download)),
        Effect.as<MutationResult>({ success: true }),
        Effect.catch((error) => Effect.succeed({ success: false, error: downloadError(error) })),
        Effect.ensuring(
          Effect.sync(() => {
            this.downloads.delete(id)
            this.deps.emitStatusChange()
          }),
        ),
      )
      const exit = yield* Fiber.await(this.deps.runDownload(id, saving))
      if (Exit.isSuccess(exit)) return exit.value
      // Taken back while it ran
      if (Cause.hasInterruptsOnly(exit.cause)) return { success: true }
      return {
        success: false,
        error: `Downloading from Wallhaven failed: ${messageOf(Cause.squash(exit.cause))}`,
      }
    })
  }

  /**
   * Streams the image into a hidden part file, saves its details, then moves
   * the image into place: the provider sees it only once it is whole and its
   * details are there. The part file goes however it ends.
   */
  private saveImage(
    folder: string,
    info: WallhavenInfo,
    download: WallhavenDownload,
  ): Effect.Effect<void, DownloadFailed> {
    const metaFolder = path.join(folder, WALLHAVEN_META_FOLDER)
    const fileName = `wallhaven-${info.id}.${extensionOf(info.path)}`
    const partFile = path.join(folder, `.${fileName}.part`)
    return Effect.gen({ self: this }, function* () {
      yield* onDisk(() => fs.mkdir(metaFolder, { recursive: true }))
      const response = yield* this.deps.client.get(info.path).pipe(
        Effect.filterOrFail(
          (answer) => answer.status >= 200 && answer.status < 300,
          (answer) => new DownloadFailed({ message: `The image answered HTTP ${answer.status}` }),
        ),
      )
      download.total = Number(response.headers['content-length']) || info.file_size
      let announcedAt = 0
      yield* writeStream(response.stream, partFile, (bytes) =>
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
      yield* onDisk(() =>
        fs.writeFile(
          path.join(metaFolder, `${info.id}.json`),
          `${JSON.stringify(toDownloadMeta(info), null, 2)}\n`,
        ),
      )
      yield* onDisk(() => fs.rename(partFile, path.join(folder, fileName)))
    }).pipe(
      Effect.catchTag('HttpClientError', (error) =>
        Effect.fail(new DownloadFailed({ message: error.message })),
      ),
      Effect.onExit((exit) =>
        Exit.isFailure(exit) ? Effect.promise(() => fs.rm(partFile, { force: true })) : Effect.void,
      ),
    )
  }

  private remove(id: string): Effect.Effect<MutationResult> {
    return Effect.gen({ self: this }, function* () {
      if (this.downloads.has(id)) {
        yield* FiberMap.remove(this.deps.downloads, id)
        return { success: true }
      }

      const folder = yield* this.folder
      const file = yield* this.downloadedFile(folder, id)
      if (!file) return { success: false, error: 'This wallpaper is not downloaded' }
      const metaFolder = path.join(folder, WALLHAVEN_META_FOLDER)
      return yield* Effect.gen(function* () {
        yield* onDisk(() => fs.rm(path.join(folder, file)))
        const meta = yield* Effect.promise(() => fs.readdir(metaFolder).catch((): string[] => []))
        yield* onDisk(() =>
          Promise.all(
            meta
              .filter((name) => name.startsWith(`${id}.`))
              .map((name) => fs.rm(path.join(metaFolder, name), { force: true })),
          ),
        )
        return { success: true }
      }).pipe(
        Effect.catch((error) => Effect.succeed({ success: false, error: downloadError(error) })),
      )
    })
  }

  /** The file name of `id`'s download in `folder`, or null when it has none. */
  private downloadedFile(folder: string, id: string): Effect.Effect<string | null> {
    return Effect.promise(async () => {
      const names = await fs.readdir(folder).catch((): string[] => [])
      return names.find((name) => parseWallhavenFileName(name) === id) ?? null
    })
  }
}
