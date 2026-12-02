import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  type IndexCatalogDownloadMeta,
  type IndexCatalogId,
  type IndexCatalogSource,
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
import { downloadFolder } from '../../../utils/downloads'
import { invalidationService } from '../../invalidation'
import type { IRemote } from '../remote.interface'
import { RemoteUnavailableError } from '../remote.utils'
import type {
  CatalogDownload,
  CatalogOutage,
  IndexCatalogDeps,
  IndexEntry,
  SavedIndex,
} from './index-catalog.types'
import {
  catalogControls,
  decodeCursor,
  encodeCursor,
  fileExists,
  fileUrl,
  isListablePath,
  isSavedIndex,
  matchesQuery,
  rawUrl,
  sortEntries,
  toRemoteItem,
  untitledEntry,
} from './index-catalog.utils'

// How long the catalog counts as unreachable after a failure: doubling from the first, up to the last
const OUTAGE_FIRST_MS = 30_000
const OUTAGE_MAX_MS = 5 * 60_000
// At most one progress announcement this often while a download runs
const PROGRESS_INTERVAL_MS = 250

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// Where saved indexes are kept. Electron loads on first use, so modules that read the remotes load without it
const savedIndexFolder = async (): Promise<string> =>
  path.join((await import('electron')).app.getPath('userData'), 'catalog-indexes')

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
 * an offset into it. When the catalog cannot be reached, `status()` says so for
 * a while that grows with each failure in a row, then reads ready again and
 * announces `remote.status`, so the Browse page tries again.
 *
 * A download fetches the one file into the catalog's download folder, with what
 * the index said about it beside it. The catalog's provider watches that
 * folder; the remote never touches the library.
 */
export abstract class IndexCatalogRemote implements IRemote {
  readonly id: IndexCatalogId

  private readonly label: string
  private readonly deps: IndexCatalogDeps
  // The index in memory, and the load in flight, which callers share
  private saved: SavedIndex | null = null
  private loading: Promise<SavedIndex> | null = null
  // Why the index could not be read
  private problem: string | null = null
  private outage: CatalogOutage | null = null
  private outageTimer: ReturnType<typeof setTimeout> | undefined
  private downloads = new Map<string, CatalogDownload>()

  constructor(
    private readonly source: IndexCatalogSource,
    deps: Partial<IndexCatalogDeps> = {},
  ) {
    this.id = source.id
    this.label = providerDescriptor(source.id).label
    this.deps = {
      fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
      folder: deps.folder ?? (() => downloadFolder(source.id)),
      indexFolder: deps.indexFolder ?? savedIndexFolder,
      emitStatusChange: deps.emitStatusChange ?? (() => invalidationService.emit('remote.status')),
      emitControlsChange:
        deps.emitControlsChange ?? (() => invalidationService.emit('remote.controls')),
      now: deps.now ?? Date.now,
    }
  }

  /** The images in the catalog's index file. Empty when it is not the expected shape. */
  protected abstract parse(raw: unknown): IndexEntry[]

  /**
   * Sorts, filters and home sections from the index read so far. Starts reading
   * it when it is not in memory, and announces `remote.controls` when it
   * arrives, so the Browse page draws its categories.
   */
  get controls(): RemoteControls {
    if (!this.saved && !this.currentOutage()) void this.load().catch(() => {})
    return catalogControls(this.saved?.entries ?? [])
  }

  /** Unavailable while the catalog cannot be reached or its index cannot be read. */
  status(): RemoteStatus {
    const downloads = Array.from(this.downloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
    const outage = this.currentOutage()
    if (outage) return { state: 'unavailable', message: outage.message, downloads }
    if (this.problem) return { state: 'unavailable', message: this.problem, downloads }
    return { state: 'ready', downloads }
  }

  /**
   * One page of the catalog's images matching `query`, searched and filtered on
   * the saved index. A `limit` answers a preview with no next page. Rejects with
   * `RemoteUnavailableError` while the catalog cannot be reached or its index
   * cannot be read.
   */
  async browse(query: BrowseQuery): Promise<RemotePage> {
    const outage = this.currentOutage()
    if (outage) throw new RemoteUnavailableError(outage.message)
    const { entries } = await this.load()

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
  }

  /**
   * `download` saves one image, and what the index says about it, into the
   * download folder, and answers once it is there. `remove` stops a download in
   * progress, or deletes a finished one; the provider's watcher sees it go.
   */
  async mutate(action: RemoteAction): Promise<MutationResult> {
    if (!isListablePath(action.id)) {
      return { success: false, error: `Not an image in ${this.label}'s catalog` }
    }
    return action.kind === 'download' ? this.download(action.id) : this.remove(action.id)
  }

  /** Stops downloads and the outage timer. Called when the app quits, and in tests. */
  dispose(): void {
    clearTimeout(this.outageTimer)
    for (const download of this.downloads.values()) download.abort.abort()
    this.downloads.clear()
  }

  // ── The index ──────────────────────────────────────────────────────────

  /**
   * The index: the one in memory or on disk while it is younger than
   * `INDEX_CATALOG_TTL_MS`, else fetched or confirmed with its ETag. When the
   * check fails, a saved one is used as it is. Callers share a load in flight.
   */
  private load(): Promise<SavedIndex> {
    if (this.loading) return this.loading
    const load = (async () => {
      const known = this.saved ?? (await this.readSavedIndex())
      if (known && this.deps.now() - known.checkedAt < INDEX_CATALOG_TTL_MS) return known
      try {
        const index = await this.fetchIndex(known)
        await this.saveIndex(index).catch((error: unknown) =>
          console.error(`Saving the ${this.label} index failed:`, error),
        )
        return index
      } catch (error) {
        if (!known) throw error
        console.error(`Checking the ${this.label} index failed, using the saved one:`, error)
        return known
      }
    })()
      .then(
        (index) => {
          const first = this.saved === null
          this.saved = index
          this.setProblem(null)
          if (first) this.deps.emitControlsChange()
          return index
        },
        (error: unknown) => {
          if (!(error instanceof RemoteUnavailableError)) this.setProblem(errorMessage(error))
          throw error instanceof RemoteUnavailableError
            ? error
            : new RemoteUnavailableError(errorMessage(error))
        },
      )
      .finally(() => {
        this.loading = null
      })
    this.loading = load
    return load
  }

  /** Records why the index cannot be read, and announces `remote.status` when that changes. */
  private setProblem(problem: string | null): void {
    if (this.problem === problem) return
    this.problem = problem
    this.deps.emitStatusChange()
  }

  /** Fetches the index, or confirms `known` with its ETag. */
  private async fetchIndex(known: SavedIndex | null): Promise<SavedIndex> {
    const headers: Record<string, string> = known?.etag ? { 'If-None-Match': known.etag } : {}
    const response = await this.send(rawUrl(this.source, this.source.index), { headers })
    if (response.status === 304 && known) return { ...known, checkedAt: this.deps.now() }
    if (!response.ok) {
      throw new Error(`${this.label}'s wallpaper list answered HTTP ${response.status}.`)
    }
    const entries = this.parse(await response.json().catch(() => null))
    if (entries.length === 0) {
      throw new Error(`${this.label}'s wallpaper list has no images the app can read.`)
    }
    return {
      index: this.source.index,
      entries,
      checkedAt: this.deps.now(),
      etag: response.headers.get('etag') ?? undefined,
    }
  }

  private async savedIndexFile(): Promise<string> {
    return path.join(await this.deps.indexFolder(), `${this.id}.json`)
  }

  /** The saved index, unless it was read from a file the catalog no longer publishes. */
  private async readSavedIndex(): Promise<SavedIndex | null> {
    const raw: unknown = await fs
      .readFile(await this.savedIndexFile(), 'utf8')
      .then((text) => JSON.parse(text))
      .catch(() => null)
    return isSavedIndex(raw) && raw.index === this.source.index ? raw : null
  }

  /** Saves `index` through a temporary file, so a crash never leaves half of one. */
  private async saveIndex(index: SavedIndex): Promise<void> {
    const file = await this.savedIndexFile()
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(`${file}.part`, JSON.stringify(index))
    await fs.rename(`${file}.part`, file)
  }

  // ── Requests and outages ───────────────────────────────────────────────

  /**
   * Fetches `url`. Rejects with `RemoteUnavailableError` during an outage, and
   * starts one when the server cannot be reached or answers 429 or 5xx. Any
   * other answer ends an outage.
   */
  private async send(url: string, init: RequestInit = {}): Promise<Response> {
    const outage = this.currentOutage()
    if (outage) throw new RemoteUnavailableError(outage.message)
    let response: Response
    try {
      response = await this.deps.fetch(url, init)
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw this.fail(`${this.label} can't be reached. Check your internet connection.`)
    }
    if (response.status === 429 || response.status >= 500) {
      throw this.fail(
        `${this.label} is not answering right now (HTTP ${response.status}). Trying again shortly.`,
      )
    }
    this.recover()
    return response
  }

  private currentOutage(): CatalogOutage | null {
    // Over: the next request tries again, and counts as a strike if it fails
    if (this.outage && this.deps.now() >= this.outage.until) return null
    return this.outage
  }

  /**
   * Starts an outage and announces `remote.status`. It doubles with each one in
   * a row; when it ends, `remote.status` is announced again so the Browse page
   * tries once more.
   */
  private fail(message: string): RemoteUnavailableError {
    const strikes = (this.outage?.strikes ?? 0) + 1
    const length = Math.min(OUTAGE_FIRST_MS * 2 ** (strikes - 1), OUTAGE_MAX_MS)
    this.outage = { message, until: this.deps.now() + length, strikes }
    clearTimeout(this.outageTimer)
    this.outageTimer = setTimeout(() => this.deps.emitStatusChange(), length)
    this.outageTimer.unref?.()
    this.deps.emitStatusChange()
    return new RemoteUnavailableError(message)
  }

  /** The server answered: any outage is over. */
  private recover(): void {
    if (!this.outage) return
    this.outage = null
    clearTimeout(this.outageTimer)
    this.deps.emitStatusChange()
  }

  // ── Downloads ──────────────────────────────────────────────────────────

  /** Where `file` lands, and what is saved beside it. */
  private async filesOf(file: string): Promise<{ image: string; meta: string }> {
    const folder = await this.deps.folder()
    return {
      image: path.join(folder, file),
      meta: path.join(folder, INDEX_CATALOG_META_FOLDER, `${file}.json`),
    }
  }

  private async download(file: string): Promise<MutationResult> {
    if (this.downloads.has(file)) return { success: true }
    const target = await this.filesOf(file)
    if (await fileExists(target.image)) return { success: true }

    const entry = this.saved?.entries.find((candidate) => candidate.path === file)
    const download: CatalogDownload = {
      current: 0,
      total: entry?.bytes ?? 0,
      abort: new AbortController(),
    }
    this.downloads.set(file, download)
    this.deps.emitStatusChange()
    try {
      await this.saveImage(
        fileUrl(this.source, file),
        target,
        entry ?? untitledEntry(file),
        download,
      )
      return { success: true }
    } catch (error) {
      if (download.abort.signal.aborted) return { success: true }
      return { success: false, error: errorMessage(error) }
    } finally {
      this.downloads.delete(file)
      this.deps.emitStatusChange()
    }
  }

  /**
   * Streams the image into a hidden part file beside it, saves what the index
   * says about it, then moves the image into place: the provider sees it only
   * once it is whole and its details are there.
   */
  private async saveImage(
    url: string,
    target: { image: string; meta: string },
    entry: IndexEntry,
    download: CatalogDownload,
  ): Promise<void> {
    const partFile = path.join(path.dirname(target.image), `.${path.basename(target.image)}.part`)
    await fs.mkdir(path.dirname(target.image), { recursive: true })
    try {
      const response = await this.send(url, { signal: download.abort.signal })
      if (!response.ok || !response.body) {
        throw new Error(`The image answered HTTP ${response.status}`)
      }
      download.total = Number(response.headers.get('content-length')) || download.total
      await this.streamTo(response.body, partFile, download)

      const meta: IndexCatalogDownloadMeta = {
        title: entry.title,
        category: entry.category,
        tags: entry.tags,
        width: entry.width,
        height: entry.height,
      }
      await fs.mkdir(path.dirname(target.meta), { recursive: true })
      await fs.writeFile(target.meta, `${JSON.stringify(meta, null, 2)}\n`)
      await fs.rename(partFile, target.image)
    } catch (error) {
      await fs.rm(partFile, { force: true })
      throw error
    }
  }

  private async streamTo(
    body: ReadableStream<Uint8Array>,
    file: string,
    download: CatalogDownload,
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

  private async remove(file: string): Promise<MutationResult> {
    const download = this.downloads.get(file)
    if (download) {
      download.abort.abort()
      return { success: true }
    }
    const target = await this.filesOf(file)
    if (!(await fileExists(target.image))) {
      return { success: false, error: 'This wallpaper is not downloaded' }
    }
    try {
      await fs.rm(target.image)
      await fs.rm(target.meta, { force: true })
      return { success: true }
    } catch (error) {
      return { success: false, error: errorMessage(error) }
    }
  }
}
