import * as fs from 'node:fs'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import {
  providerDescriptor,
  type FolderAction,
  type ProviderStatus,
  type RepositoryAction,
} from '@wallpaperx/contracts/provider'
import type { MutationResult, Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { downloadFolder } from '../../../utils/downloads'
import { invalidationService } from '../../invalidation'
import { gitRemote } from '../../remotes/remote'
import { settingsService } from '../../settings'
import type { IProvider } from '../provider.interface'
import type { RepositoryList } from './git.types'
import { normalizeRepositorySlug, readGitDownloads, sameSlug } from './git.utils'

// How long the folder may stay quiet before a change counts as finished
const CHANGE_DEBOUNCE_MS = 500

const FOLDERS_MESSAGE = 'Git repositories are added by name, such as dharmx/walls, not as folders'
const slugMessage = (input: string) =>
  `Use owner/name or a github.com address, such as dharmx/walls: ${input}`

/** The `gitRepositories` setting. */
const settingsRepositories: RepositoryList = {
  read: () => settingsService.getSetting('gitRepositories') ?? [],
  write: (repositories) => settingsService.setSetting('gitRepositories', repositories),
}

/**
 * The images the git remote downloaded from every git repository, read from
 * the folder the app manages for it (`downloads/git` in the app's data
 * folder). A wallpaper's id is its repository and path, such as
 * `dharmx/walls/anime/foo.jpg`. See docs/adr/0001-one-provider-interface.md and
 * docs/adr/0013-git-repositories-browse-their-index.md.
 *
 * It also keeps the list of repositories the git remote browses (the
 * `gitRepositories` setting), changed through `provider.mutate`.
 *
 * It remembers its last scan for `CACHE_TTL`, and callers that arrive during a
 * scan share it. It watches the folder and below it: when a download lands or
 * a file goes, it drops the remembered scan and announces `wallpaper.getWallpapers`.
 */
export class GitProvider implements IProvider {
  readonly descriptor = providerDescriptor('git')

  private remembered: { wallpapers: Wallpaper[]; at: number } | null = null
  // The scan in progress, shared by every caller until it settles
  private scan: Promise<Wallpaper[]> | null = null
  // Why the last scan could not make the folder; null when it could
  private problem: string | null = null
  private watcher: fs.FSWatcher | null = null
  private changeTimer: ReturnType<typeof setTimeout> | undefined

  /** `folder` is where downloads land and `repositories` holds the list; tests pass their own. */
  constructor(
    private readonly folder: () => Promise<string> = () => downloadFolder('git'),
    private readonly repositories: RepositoryList = settingsRepositories,
  ) {}

  /** Ready, unless the last scan could not make the download folder. */
  status(): ProviderStatus {
    return this.problem ? { state: 'unavailable', message: this.problem } : { state: 'ready' }
  }

  /**
   * The remembered scan, or a new one when there is none, it is older than
   * `CACHE_TTL`, or `fresh` is set. A fresh read drops the scan in progress, and
   * later callers share the new one.
   */
  query(options: { fresh?: boolean } = {}): Promise<Wallpaper[]> {
    if (options.fresh) this.forget()
    if (this.scan) return this.scan
    if (this.remembered && Date.now() - this.remembered.at <= CACHE_TTL) {
      return Promise.resolve(this.remembered.wallpapers)
    }

    const scan = this.read()
      .then((wallpapers) => {
        // A scan forgotten while it ran still answers its callers, but isn't remembered
        if (this.scan === scan) this.remembered = { wallpapers, at: Date.now() }
        return wallpapers
      })
      .finally(() => {
        if (this.scan === scan) this.scan = null
      })
    this.scan = scan
    return scan
  }

  /**
   * - `remove`: deletes the download through the git remote (ADR 0004); the watcher sees it go.
   * - `add-repository`: adds a repository by its slug or github.com address. The
   *   git remote finds its index on the next browse. Adding one already in the
   *   list succeeds and changes nothing.
   * - `remove-repository`: stops browsing a repository. What was downloaded from it stays.
   *
   * Folder actions are refused.
   */
  async mutate(
    action: { kind: 'remove'; id: string } | FolderAction | RepositoryAction,
  ): Promise<MutationResult> {
    switch (action.kind) {
      case 'remove':
        return gitRemote.mutate({ kind: 'remove', id: action.id })
      case 'add-repository':
        return this.addRepository(action.slug)
      case 'remove-repository':
        return this.removeRepository(action.slug)
      default:
        return { success: false, error: FOLDERS_MESSAGE }
    }
  }

  private addRepository(input: string): MutationResult {
    const slug = normalizeRepositorySlug(input)
    if (!slug) return { success: false, error: slugMessage(input) }
    const repositories = this.repositories.read()
    if (repositories.some((known) => sameSlug(known.slug, slug))) return { success: true }
    this.repositories.write([...repositories, { slug }])
    this.repositoriesChanged()
    return { success: true }
  }

  private removeRepository(input: string): MutationResult {
    const slug = normalizeRepositorySlug(input)
    if (!slug) return { success: false, error: slugMessage(input) }
    const repositories = this.repositories.read()
    const kept = repositories.filter((known) => !sameSlug(known.slug, slug))
    if (kept.length === repositories.length) {
      return { success: false, error: `${slug} is not one of your git repositories` }
    }
    this.repositories.write(kept)
    this.repositoriesChanged()
    return { success: true }
  }

  /** The Browse page reads the git remote's sections, filters and status again. */
  private repositoriesChanged(): void {
    invalidationService.emit('remote.controls')
    invalidationService.emit('remote.status')
  }

  /** Make the folder when it is not there yet, so it can be watched, then read it. */
  private async read(): Promise<Wallpaper[]> {
    let folder: string
    try {
      folder = await this.folder()
      await fs.promises.mkdir(folder, { recursive: true })
      this.problem = null
    } catch (error) {
      this.problem = `Cannot make the download folder: ${
        error instanceof Error ? error.message : String(error)
      }`
      return []
    }
    const wallpapers = await readGitDownloads(folder)
    this.watch(folder)
    return wallpapers
  }

  /** Drop the remembered scan and the one in progress; the next query scans again. */
  private forget(): void {
    this.remembered = null
    this.scan = null
  }

  /** Watch the folder and everything below it, once. */
  private watch(folder: string): void {
    if (this.watcher) return
    try {
      const watcher = fs.watch(folder, { recursive: true }, () => this.changed())
      watcher.on('error', () => {
        watcher.close()
        if (this.watcher === watcher) this.watcher = null
      })
      this.watcher = watcher
    } catch {
      /* the folder may have gone since the scan; the next scan watches again */
    }
  }

  /** Once the folder is quiet, drop the scan and announce `wallpaper.getWallpapers`. */
  private changed(): void {
    clearTimeout(this.changeTimer)
    this.changeTimer = setTimeout(() => {
      this.forget()
      invalidationService.emit('wallpaper.getWallpapers')
    }, CHANGE_DEBOUNCE_MS)
  }
}

/** The one git provider. */
export const gitProvider = new GitProvider()
