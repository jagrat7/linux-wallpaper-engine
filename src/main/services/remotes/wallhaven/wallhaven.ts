import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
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
import { downloadFolder } from '../../../utils/downloads'
import { invalidationService } from '../../invalidation'
import type { IRemote } from '../remote.interface'
import { RemoteUnavailableError } from '../remote.utils'
import type { WallhavenDownload, WallhavenOutage, WallhavenRemoteDeps } from './wallhaven.types'
import {
  WALLHAVEN_REMOTE_CONTROLS,
  backoffDelay,
  decodeInfoAnswer,
  decodeSearchAnswer,
  extensionOf,
  infoUrl,
  randomSeed,
  rateLimitWait,
  searchUrl,
  toDownloadMeta,
  toRemotePage,
  type WallhavenInfo,
} from './wallhaven.utils'

// Retries after a 429 before giving up for a while
const MAX_RATE_LIMIT_RETRIES = 3
// How long Wallhaven counts as unreachable after a failure: doubling from the first, up to the last
const OUTAGE_FIRST_MS = 30_000
const OUTAGE_MAX_MS = 5 * 60_000
const RATE_LIMITED_MS = 60_000
// At most one progress announcement this often while a download runs
const PROGRESS_INTERVAL_MS = 250

const OFFLINE_MESSAGE = "Wallhaven can't be reached. Check your internet connection."
const RATE_LIMITED_MESSAGE = 'Wallhaven is limiting requests. Trying again in a minute.'
const UNREADABLE_MESSAGE = "Wallhaven sent an answer this app can't read. Trying again shortly."
const serverDownMessage = (status: number) =>
  `Wallhaven is not answering right now (HTTP ${status}). Trying again shortly.`

/** An answer Wallhaven gave that says nothing about whether it can be reached, such as a 404. */
class WallhavenRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'WallhavenRequestError'
  }
}

/**
 * The Wallhaven online catalog, over its public API. See
 * docs/adr/0004-remote-is-its-own-driver.md and https://wallhaven.cc/help/api.
 *
 * Browses SFW wallpapers without an API key. Keeps every call under Wallhaven's
 * 45 a minute, waits and retries on a 429, and reuses an answer for
 * `WALLHAVEN_CACHE_TTL_MS`, sharing a request in flight. When Wallhaven cannot be
 * reached, or keeps refusing, `status()` says so for a while that grows with each
 * failure in a row, then reads ready again and announces `remote.status`, so the
 * Browse page tries again.
 *
 * A download fetches the wallpaper's details, for its tags and uploader, then the
 * image into the app's download folder, which the Wallhaven provider watches. It
 * never touches the library: the file landing on disk is what adds it.
 */
export class WallhavenRemote implements IRemote {
  readonly id = 'wallhaven' as const
  readonly controls = WALLHAVEN_REMOTE_CONTROLS

  private readonly deps: WallhavenRemoteDeps
  // When each API call in the last minute went out
  private sent: number[] = []
  // Answers by URL, and requests in flight, which callers share
  private answers = new Map<string, { at: number; value: unknown }>()
  private inFlight = new Map<string, Promise<unknown>>()
  private outage: WallhavenOutage | null = null
  private outageTimer: ReturnType<typeof setTimeout> | undefined
  private downloads = new Map<string, WallhavenDownload>()
  private seed: { value: string; at: number } | null = null

  constructor(deps: Partial<WallhavenRemoteDeps> = {}) {
    this.deps = {
      fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
      folder: deps.folder ?? (() => downloadFolder('wallhaven')),
      emitStatusChange: deps.emitStatusChange ?? (() => invalidationService.emit('remote.status')),
      now: deps.now ?? Date.now,
      sleep: deps.sleep ?? ((ms) => sleep(ms)),
      timeoutMs: deps.timeoutMs ?? WALLHAVEN_REQUEST_TIMEOUT_MS,
    }
  }

  /** Unavailable while an outage lasts, with why; otherwise ready, with the downloads in progress. */
  status(): RemoteStatus {
    const downloads = Array.from(this.downloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
    const outage = this.currentOutage()
    if (outage) return { state: 'unavailable', message: outage.message, downloads }
    return { state: 'ready', downloads }
  }

  /** One page of SFW wallpapers matching `query`. Rejects with `RemoteUnavailableError` during an outage. */
  async browse(query: BrowseQuery): Promise<RemotePage> {
    const answer = await this.request(searchUrl(query, this.randomSeed()), decodeSearchAnswer)
    return toRemotePage(answer, query)
  }

  /**
   * `download` saves the wallpaper and what Wallhaven says about it into the
   * download folder, and answers once it is there. `remove` stops a download in
   * progress, or deletes a finished one; the provider's watcher sees it go.
   */
  async mutate(action: RemoteAction): Promise<MutationResult> {
    if (!WALLHAVEN_ID_PATTERN.test(action.id)) {
      return { success: false, error: 'Invalid Wallhaven wallpaper id' }
    }
    return action.kind === 'download' ? this.download(action.id) : this.remove(action.id)
  }

  /** Stops downloads and the outage timer. Called when the app quits, and in tests. */
  dispose(): void {
    clearTimeout(this.outageTimer)
    for (const download of this.downloads.values()) download.abort.abort()
    this.downloads.clear()
  }

  // ── Requests ───────────────────────────────────────────────────────────

  /**
   * The answer at `url`, checked by `decode`: remembered, shared while in
   * flight, or fetched within the rate limit. An answer that is not JSON, or not
   * what `decode` expects, starts an outage like a server error.
   */
  private request<A>(url: string, decode: (input: unknown) => A): Promise<A> {
    const outage = this.currentOutage()
    if (outage) return Promise.reject(new RemoteUnavailableError(outage.message))

    const remembered = this.answers.get(url)
    if (remembered && this.deps.now() - remembered.at < WALLHAVEN_CACHE_TTL_MS) {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- remembered under the URL `decode` checked it for
      return Promise.resolve(remembered.value as A)
    }
    const pending = this.inFlight.get(url)
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- shared under the URL `decode` checks it for
    if (pending) return pending as Promise<A>

    const request = this.fetchAnswer(url, decode)
      .then((value) => {
        this.answers.set(url, { at: this.deps.now(), value })
        this.forgetStaleAnswers()
        return value
      })
      .finally(() => this.inFlight.delete(url))
    this.inFlight.set(url, request)
    return request
  }

  /**
   * Asks Wallhaven within the rate limit, backing off on 429. Any outage ends
   * only once Wallhaven answered something readable, so an unreadable answer
   * after one lengthens the next.
   */
  private async fetchAnswer<A>(url: string, decode: (input: unknown) => A): Promise<A> {
    for (let attempt = 1; ; attempt += 1) {
      await this.waitForSlot()
      // The answer's body counts against the timeout too: a stalled one fails like no answer
      const signal = AbortSignal.timeout(this.deps.timeoutMs)
      let response: Response
      let body: string
      try {
        response = await this.deps.fetch(url, { headers: { Accept: 'application/json' }, signal })
        body = await response.text()
      } catch {
        throw this.fail(OFFLINE_MESSAGE)
      }

      if (response.status === 429) {
        if (attempt > MAX_RATE_LIMIT_RETRIES) throw this.fail(RATE_LIMITED_MESSAGE, RATE_LIMITED_MS)
        await this.deps.sleep(backoffDelay(attempt, response.headers.get('retry-after')))
        continue
      }
      if (response.status >= 500) throw this.fail(serverDownMessage(response.status))
      if (!response.ok) {
        this.recover()
        throw requestError(response.status)
      }

      let value: A
      try {
        value = decode(JSON.parse(body))
      } catch {
        throw this.fail(UNREADABLE_MESSAGE)
      }
      this.recover()
      return value
    }
  }

  /** Waits until another call fits in Wallhaven's rate limit, then counts it. */
  private async waitForSlot(): Promise<void> {
    for (;;) {
      const now = this.deps.now()
      this.sent = this.sent.filter((at) => now - at < WALLHAVEN_RATE_LIMIT.windowMs)
      const wait = rateLimitWait(this.sent, now, WALLHAVEN_RATE_LIMIT)
      if (wait <= 0) {
        this.sent.push(now)
        return
      }
      await this.deps.sleep(wait)
    }
  }

  private forgetStaleAnswers(): void {
    const now = this.deps.now()
    for (const [url, { at }] of this.answers) {
      if (now - at >= WALLHAVEN_CACHE_TTL_MS) this.answers.delete(url)
    }
  }

  /** One seed for random sorts until the cache forgets the answers it gave. */
  private randomSeed(): string {
    const now = this.deps.now()
    if (!this.seed || now - this.seed.at >= WALLHAVEN_CACHE_TTL_MS) {
      this.seed = { value: randomSeed(), at: now }
    }
    return this.seed.value
  }

  // ── Outages ────────────────────────────────────────────────────────────

  private currentOutage(): WallhavenOutage | null {
    if (this.outage && this.deps.now() >= this.outage.until) {
      // Over: the next request tries Wallhaven again, and counts as a strike if it fails
      return null
    }
    return this.outage
  }

  /**
   * Starts an outage and announces `remote.status`. It lasts `duration`, or
   * doubles with each one in a row; when it ends, `remote.status` is announced
   * again so the Browse page tries once more.
   */
  private fail(message: string, duration?: number): RemoteUnavailableError {
    const strikes = (this.outage?.strikes ?? 0) + 1
    const length = duration ?? Math.min(OUTAGE_FIRST_MS * 2 ** (strikes - 1), OUTAGE_MAX_MS)
    this.outage = { message, until: this.deps.now() + length, strikes }
    clearTimeout(this.outageTimer)
    this.outageTimer = setTimeout(() => this.deps.emitStatusChange(), length)
    this.outageTimer.unref?.()
    this.deps.emitStatusChange()
    return new RemoteUnavailableError(message)
  }

  /** Wallhaven answered: any outage is over. */
  private recover(): void {
    if (!this.outage) return
    this.outage = null
    clearTimeout(this.outageTimer)
    this.deps.emitStatusChange()
  }

  // ── Downloads ──────────────────────────────────────────────────────────

  private async download(id: string): Promise<MutationResult> {
    if (this.downloads.has(id)) return { success: true }
    const folder = await this.deps.folder()
    if (await this.downloadedFile(folder, id)) return { success: true }

    const download: WallhavenDownload = { current: 0, total: 0, abort: new AbortController() }
    this.downloads.set(id, download)
    this.deps.emitStatusChange()
    try {
      const info = await this.request(infoUrl(id), decodeInfoAnswer)
      await this.saveImage(folder, info, download)
      return { success: true }
    } catch (error) {
      if (download.abort.signal.aborted) return { success: true }
      return { success: false, error: downloadError(error) }
    } finally {
      this.downloads.delete(id)
      this.deps.emitStatusChange()
    }
  }

  /**
   * Streams the image into a hidden part file, saves its details, then moves
   * the image into place: the provider sees it only once
   * it is whole and its details are there.
   */
  private async saveImage(
    folder: string,
    info: WallhavenInfo,
    download: WallhavenDownload,
  ): Promise<void> {
    const metaFolder = path.join(folder, WALLHAVEN_META_FOLDER)
    await fs.mkdir(metaFolder, { recursive: true })
    const fileName = `wallhaven-${info.id}.${extensionOf(info.path)}`
    const partFile = path.join(folder, `.${fileName}.part`)
    const { signal } = download.abort

    try {
      const response = await this.deps.fetch(info.path, { signal })
      if (!response.ok || !response.body)
        throw new Error(`The image answered HTTP ${response.status}`)
      download.total = Number(response.headers.get('content-length')) || info.file_size
      await this.streamTo(response.body, partFile, download)

      await fs.writeFile(
        path.join(metaFolder, `${info.id}.json`),
        `${JSON.stringify(toDownloadMeta(info), null, 2)}\n`,
      )
      await fs.rename(partFile, path.join(folder, fileName))
    } catch (error) {
      await fs.rm(partFile, { force: true })
      throw error
    }
  }

  private async streamTo(
    body: ReadableStream<Uint8Array>,
    file: string,
    download: WallhavenDownload,
  ): Promise<void> {
    const handle = await fs.open(file, 'w')
    let announcedAt = 0
    try {
      for await (const chunk of body) {
        await handle.write(chunk)
        download.current += chunk.byteLength
        const now = this.deps.now()
        if (now - announcedAt >= PROGRESS_INTERVAL_MS) {
          announcedAt = now
          this.deps.emitStatusChange()
        }
      }
    } finally {
      await handle.close()
    }
  }

  private async remove(id: string): Promise<MutationResult> {
    const download = this.downloads.get(id)
    if (download) {
      download.abort.abort()
      return { success: true }
    }

    const folder = await this.deps.folder()
    const file = await this.downloadedFile(folder, id)
    if (!file) return { success: false, error: 'This wallpaper is not downloaded' }
    try {
      await fs.rm(path.join(folder, file))
      const metaFolder = path.join(folder, WALLHAVEN_META_FOLDER)
      const meta = await fs.readdir(metaFolder).catch(() => [])
      await Promise.all(
        meta
          .filter((name) => name.startsWith(`${id}.`))
          .map((name) => fs.rm(path.join(metaFolder, name), { force: true })),
      )
      return { success: true }
    } catch (error) {
      return { success: false, error: downloadError(error) }
    }
  }

  /** The file name of `id`'s download in `folder`, or null when it has none. */
  private async downloadedFile(folder: string, id: string): Promise<string | null> {
    const names = await fs.readdir(folder).catch(() => [])
    return names.find((name) => parseWallhavenFileName(name) === id) ?? null
  }
}

/** What a 4xx answer means, other than 429. */
function requestError(status: number): WallhavenRequestError {
  if (status === 404)
    return new WallhavenRequestError('Wallhaven has no wallpaper with this id', 404)
  if (status === 401)
    return new WallhavenRequestError('This wallpaper needs a Wallhaven API key', 401)
  return new WallhavenRequestError(`Wallhaven answered HTTP ${status}`, status)
}

function downloadError(error: unknown): string {
  if (error instanceof RemoteUnavailableError || error instanceof WallhavenRequestError) {
    return error.message
  }
  return `Downloading from Wallhaven failed: ${error instanceof Error ? error.message : String(error)}`
}

export const wallhavenRemote = new WallhavenRemote()
