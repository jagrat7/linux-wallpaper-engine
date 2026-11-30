import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  GIT_INDEX_CANDIDATES,
  type GitDownloadMeta,
  GIT_INDEX_TTL_MS,
  GIT_META_FOLDER,
  GIT_PAGE_SIZE,
  type GitRepository,
} from '@wallpaperx/contracts/git'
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
import { settingsService } from '../../settings'
import type { IRemote } from '../remote.interface'
import { RemoteUnavailableError } from '../remote.utils'
import type { GitDownload, GitIndex, GitIndexEntry, GitOutage, GitRemoteDeps } from './git.types'
import {
  decodeGitCursor,
  encodeGitCursor,
  fileExists,
  gitControls,
  gitFileUrl,
  gitRawUrl,
  isGitImagePath,
  isSavedGitIndex,
  matchesGitQuery,
  parseGitIndex,
  parseGitItemId,
  sortGitEntries,
  toGitRemoteItem,
  untitledEntry,
} from './git.utils'

// How long GitHub counts as unreachable after a failure: doubling from the first, up to the last
const OUTAGE_FIRST_MS = 30_000
const OUTAGE_MAX_MS = 5 * 60_000
// At most one progress announcement this often while a download runs
const PROGRESS_INTERVAL_MS = 250

const OFFLINE_MESSAGE = "GitHub can't be reached. Check your internet connection."
const NO_REPOSITORIES_MESSAGE = 'No git repositories added yet.'
const NO_INDEX_MESSAGE = 'None of the git repositories has an index the app can read.'
const serverDownMessage = (status: number) =>
  `GitHub is not answering right now (HTTP ${status}). Trying again shortly.`

/** An answer GitHub gave that says nothing about whether it can be reached, such as a 404. */
class GitRequestError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitRequestError'
  }
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

// "dharmx/walls" → "dharmx__walls.json": one saved index per repository
const savedIndexName = (slug: string): string => `${slug.replace('/', '__')}.json`

const settingsRepositories = (): readonly GitRepository[] =>
  settingsService.getSetting('gitRepositories') ?? []

// Where saved indexes are kept. Electron loads on first use, so modules that read the remotes load without it
const savedIndexFolder = async (): Promise<string> =>
  path.join((await import('electron')).app.getPath('userData'), 'git-indexes')

/**
 * Git repositories of wallpapers, such as dharmx/walls, browsed through the
 * index file each one ships. See docs/adr/0004-remote-is-its-own-driver.md and
 * docs/adr/0013-git-repositories-browse-their-index.md.
 *
 * Nothing is cloned. The index is fetched from raw.githubusercontent.com, cut
 * down to what browsing reads and saved on disk; after `GIT_INDEX_TTL_MS` it is
 * checked again with its ETag, which costs a 304 when nothing changed. Search,
 * filters, sorting and paging run on the saved index, and the cursor is an
 * offset into it. When GitHub cannot be reached, `status()` says so for a while
 * that grows with each failure in a row, then reads ready again and announces
 * `remote.status`, so the Browse page tries again.
 *
 * A download fetches the one file into the app's download folder, under its
 * repository's slug, with what the index said about it beside it. The git
 * provider watches that folder; the remote never touches the library.
 */
export class GitRemote implements IRemote {
  readonly id = 'git' as const

  private readonly deps: GitRemoteDeps
  // Indexes in memory by repository slug, and loads in flight, which callers share
  private indexes = new Map<string, GitIndex>()
  private loading = new Map<string, Promise<GitIndex>>()
  // Why a repository's index could not be read, by slug
  private problems = new Map<string, string>()
  private outage: GitOutage | null = null
  private outageTimer: ReturnType<typeof setTimeout> | undefined
  private downloads = new Map<string, GitDownload>()

  constructor(deps: Partial<GitRemoteDeps> = {}) {
    this.deps = {
      fetch: deps.fetch ?? ((input, init) => fetch(input, init)),
      repositories: deps.repositories ?? settingsRepositories,
      folder: deps.folder ?? (() => downloadFolder('git')),
      indexFolder: deps.indexFolder ?? savedIndexFolder,
      emitStatusChange: deps.emitStatusChange ?? (() => invalidationService.emit('remote.status')),
      emitControlsChange:
        deps.emitControlsChange ?? (() => invalidationService.emit('remote.controls')),
      now: deps.now ?? Date.now,
    }
  }

  /**
   * Sorts, filters and home sections from the repositories in settings and the
   * indexes read so far: each repository is a section and a `repository`
   * filter value. Starts reading the indexes it lacks, and announces
   * `remote.controls` when they bring categories, tones or colours.
   */
  get controls(): RemoteControls {
    const repositories = this.deps.repositories()
    if (!this.currentOutage() && repositories.some(({ slug }) => !this.indexes.has(slug))) {
      void this.loadIndexes(repositories).catch(() => {})
    }
    return gitControls(repositories, this.entriesBySlug())
  }

  /**
   * Unavailable while GitHub cannot be reached, or with no repositories.
   * Ready otherwise, naming any repository whose index cannot be read.
   */
  status(): RemoteStatus {
    const downloads = Array.from(this.downloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
    const outage = this.currentOutage()
    if (outage) return { state: 'unavailable', message: outage.message, downloads }
    const repositories = this.deps.repositories()
    if (repositories.length === 0) {
      return { state: 'unavailable', message: NO_REPOSITORIES_MESSAGE, downloads }
    }
    const problems = repositories.flatMap(({ slug }) => this.problems.get(slug) ?? [])
    if (problems.length === repositories.length) {
      return { state: 'unavailable', message: problems.join(' '), downloads }
    }
    return problems.length > 0
      ? { state: 'ready', message: problems.join(' '), downloads }
      : { state: 'ready', downloads }
  }

  /**
   * One page of images from every repository in settings matching `query`,
   * searched and filtered on the saved indexes. A `limit` answers a preview
   * with no next page. Rejects with `RemoteUnavailableError` while GitHub cannot
   * be reached, and when no repository's index can be read.
   */
  async browse(query: BrowseQuery): Promise<RemotePage> {
    const repositories = this.deps.repositories()
    if (repositories.length === 0) throw new RemoteUnavailableError(NO_REPOSITORIES_MESSAGE)
    const outage = this.currentOutage()
    if (outage) throw new RemoteUnavailableError(outage.message)

    const loaded = await this.loadIndexes(repositories)
    if (loaded.length === 0) {
      throw new RemoteUnavailableError(this.currentOutage()?.message ?? NO_INDEX_MESSAGE)
    }

    const matching = sortGitEntries(
      loaded
        .flatMap(({ repository, index }) => index.entries.map((entry) => ({ repository, entry })))
        .filter((item) => matchesGitQuery(item, query)),
      query.sort,
    )
    const toItems = (slice: typeof matching) =>
      slice.map(({ repository, entry }) => toGitRemoteItem(repository, entry))

    if (query.limit != null) {
      return { items: toItems(matching.slice(0, query.limit)), total: matching.length }
    }
    const offset = decodeGitCursor(query.cursor)
    const end = offset + GIT_PAGE_SIZE
    return {
      items: toItems(matching.slice(offset, end)),
      nextCursor: end < matching.length ? encodeGitCursor(end) : undefined,
      total: matching.length,
      pageSize: GIT_PAGE_SIZE,
    }
  }

  /**
   * `download` saves one image, and what the index says about it, into the
   * download folder, and answers once it is there. `remove` stops a download in
   * progress, or deletes a finished one; the provider's watcher sees it go.
   */
  async mutate(action: RemoteAction): Promise<MutationResult> {
    const parsed = parseGitItemId(action.id)
    if (!parsed) return { success: false, error: 'Invalid git wallpaper id' }
    return action.kind === 'download'
      ? this.download(action.id, parsed.slug, parsed.path)
      : this.remove(action.id, parsed.slug, parsed.path)
  }

  /** Stops downloads and the outage timer. Called when the app quits, and in tests. */
  dispose(): void {
    clearTimeout(this.outageTimer)
    for (const download of this.downloads.values()) download.abort.abort()
    this.downloads.clear()
  }

  // ── Indexes ────────────────────────────────────────────────────────────

  private entriesBySlug(): Map<string, readonly GitIndexEntry[]> {
    return new Map(Array.from(this.indexes, ([slug, index]) => [slug, index.entries]))
  }

  /** Every repository's index that can be read, in the order of `repositories`. */
  private async loadIndexes(
    repositories: readonly GitRepository[],
  ): Promise<{ repository: GitRepository; index: GitIndex }[]> {
    const before = this.indexes.size
    const results = await Promise.allSettled(
      repositories.map((repository) => this.indexFor(repository)),
    )
    const loaded = results.flatMap((result, i) => {
      const { slug } = repositories[i]
      if (result.status === 'fulfilled') {
        this.problems.delete(slug)
        return [{ repository: repositories[i], index: result.value }]
      }
      if (result.reason instanceof GitRequestError) this.problems.set(slug, result.reason.message)
      return []
    })
    if (this.indexes.size !== before) this.deps.emitControlsChange()
    return loaded
  }

  /**
   * `repository`'s index: the one in memory or on disk while it is younger
   * than `GIT_INDEX_TTL_MS`, else fetched or confirmed with its ETag. When the
   * check fails, a saved one is used as it is, and GitHub counts as unreachable.
   */
  private indexFor(repository: GitRepository): Promise<GitIndex> {
    const pending = this.loading.get(repository.slug)
    if (pending) return pending

    const load = (async () => {
      const known = this.indexes.get(repository.slug) ?? (await this.readSavedIndex(repository))
      if (known && this.deps.now() - known.checkedAt < GIT_INDEX_TTL_MS) {
        this.indexes.set(repository.slug, known)
        return known
      }
      try {
        const index = await this.fetchIndex(repository, known)
        this.indexes.set(repository.slug, index)
        await this.saveIndex(index).catch((error: unknown) =>
          console.error(`Saving the ${repository.slug} index failed:`, error),
        )
        return index
      } catch (error) {
        if (!known) throw error
        console.error(`Checking the ${repository.slug} index failed, using the saved one:`, error)
        this.indexes.set(repository.slug, known)
        return known
      }
    })().finally(() => this.loading.delete(repository.slug))
    this.loading.set(repository.slug, load)
    return load
  }

  /**
   * Fetches `repository`'s index: the file settings name, else the one found
   * before, else each of `GIT_INDEX_CANDIDATES` until one parses with images.
   */
  private async fetchIndex(repository: GitRepository, known?: GitIndex): Promise<GitIndex> {
    const candidates =
      repository.index && repository.format
        ? [{ index: repository.index, format: repository.format }]
        : [
            ...(known ? [{ index: known.index, format: known.format }] : []),
            ...GIT_INDEX_CANDIDATES.filter(({ index }) => index !== known?.index),
          ]

    for (const candidate of candidates) {
      const same = known?.index === candidate.index && known.format === candidate.format
      const headers: Record<string, string> =
        same && known.etag ? { 'If-None-Match': known.etag } : {}
      const response = await this.send(gitRawUrl(repository, candidate.index), { headers })
      if (response.status === 304 && same) return { ...known, checkedAt: this.deps.now() }
      if (response.status === 404) continue
      if (!response.ok) {
        throw new GitRequestError(`GitHub answered HTTP ${response.status} for ${repository.slug}.`)
      }
      const entries = parseGitIndex(candidate.format, await response.json().catch(() => null))
      if (entries.length === 0) continue
      return {
        slug: repository.slug,
        index: candidate.index,
        format: candidate.format,
        entries,
        checkedAt: this.deps.now(),
        etag: response.headers.get('etag') ?? undefined,
      }
    }
    throw new GitRequestError(`${repository.slug} has no wallpaper index the app can read.`)
  }

  /** The index saved for `repository`, unless it was read from a file settings no longer name. */
  private async readSavedIndex(repository: GitRepository): Promise<GitIndex | undefined> {
    const file = path.join(await this.deps.indexFolder(), savedIndexName(repository.slug))
    const raw: unknown = await fs
      .readFile(file, 'utf8')
      .then((text) => JSON.parse(text))
      .catch(() => null)
    if (!isSavedGitIndex(raw) || raw.slug !== repository.slug) return undefined
    if (repository.index && repository.index !== raw.index) return undefined
    return raw
  }

  /** Saves `index` through a temporary file, so a crash never leaves half of one. */
  private async saveIndex(index: GitIndex): Promise<void> {
    const folder = await this.deps.indexFolder()
    await fs.mkdir(folder, { recursive: true })
    const file = path.join(folder, savedIndexName(index.slug))
    await fs.writeFile(`${file}.part`, JSON.stringify(index))
    await fs.rename(`${file}.part`, file)
  }

  // ── Requests and outages ───────────────────────────────────────────────

  /**
   * Fetches `url`. Rejects with `RemoteUnavailableError` during an outage, and
   * starts one when GitHub cannot be reached or answers 429 or 5xx. Any other
   * answer ends an outage.
   */
  private async send(url: string, init: RequestInit = {}): Promise<Response> {
    const outage = this.currentOutage()
    if (outage) throw new RemoteUnavailableError(outage.message)
    let response: Response
    try {
      response = await this.deps.fetch(url, init)
    } catch (error) {
      if (init.signal?.aborted) throw error
      throw this.fail(OFFLINE_MESSAGE)
    }
    if (response.status === 429 || response.status >= 500) {
      throw this.fail(serverDownMessage(response.status))
    }
    this.recover()
    return response
  }

  private currentOutage(): GitOutage | null {
    // Over: the next request tries GitHub again, and counts as a strike if it fails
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

  /** GitHub answered: any outage is over. */
  private recover(): void {
    if (!this.outage) return
    this.outage = null
    clearTimeout(this.outageTimer)
    this.deps.emitStatusChange()
  }

  // ── Downloads ──────────────────────────────────────────────────────────

  /** Where `slug`'s `file` lands, and what is saved beside it. */
  private async filesOf(slug: string, file: string): Promise<{ image: string; meta: string }> {
    const folder = await this.deps.folder()
    return {
      image: path.join(folder, slug, file),
      meta: path.join(folder, GIT_META_FOLDER, slug, `${file}.json`),
    }
  }

  private async download(id: string, slug: string, file: string): Promise<MutationResult> {
    const repository = this.deps.repositories().find((candidate) => candidate.slug === slug)
    if (!repository) return { success: false, error: `${slug} is not one of your git repositories` }
    if (!isGitImagePath(file)) return { success: false, error: 'Only images can be downloaded' }
    if (this.downloads.has(id)) return { success: true }
    const target = await this.filesOf(slug, file)
    if (await fileExists(target.image)) return { success: true }

    const entry = this.indexes.get(slug)?.entries.find((candidate) => candidate.path === file)
    const download: GitDownload = {
      current: 0,
      total: entry?.bytes ?? 0,
      abort: new AbortController(),
    }
    this.downloads.set(id, download)
    this.deps.emitStatusChange()
    try {
      await this.saveImage(
        gitFileUrl(repository, file),
        target,
        entry ?? untitledEntry(file),
        download,
      )
      return { success: true }
    } catch (error) {
      if (download.abort.signal.aborted) return { success: true }
      return { success: false, error: errorMessage(error) }
    } finally {
      this.downloads.delete(id)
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
    entry: GitIndexEntry,
    download: GitDownload,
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

      const meta: GitDownloadMeta = {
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
    download: GitDownload,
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

  private async remove(id: string, slug: string, file: string): Promise<MutationResult> {
    const download = this.downloads.get(id)
    if (download) {
      download.abort.abort()
      return { success: true }
    }
    const target = await this.filesOf(slug, file)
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

/** The one git remote. */
export const gitRemote = new GitRemote()
