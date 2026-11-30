import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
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
import {
  decodeWorkshopCursor,
  encodeWorkshopCursor,
} from '../../../../shared/utils/workshop-cursor'
import { invalidationService } from '../../invalidation'
import type { IRemote } from '../remote.interface'
import { RemoteUnavailableError } from '../remote.utils'
import {
  buildSteamFilterCombinations,
  mapSteamItems,
  mergeSteamItemsBySource,
  parseSteamWorkshopId,
  resolveSteamQueryType,
  settleSteamPageResults,
  STEAM_REMOTE_CONTROLS,
  toSafeNumber,
  type SteamPaginatedResultLike,
  type SteamSourceItem,
} from './steam.utils'

type SteamworksModule = typeof import('steamworks.js')
export type SteamClient = ReturnType<SteamworksModule['init']>

export interface SteamWorkshopClient {
  workshop: Pick<
    SteamClient['workshop'],
    'getAllItems' | 'subscribe' | 'unsubscribe' | 'download' | 'downloadInfo' | 'state'
  >
}

export interface SteamRemoteDeps {
  initClient: () => Promise<SteamWorkshopClient>
  isSteamRunning: () => Promise<boolean>
  emitStatusChange: () => void
  reconnectIntervalMs: number
  downloadPollIntervalMs: number
  downloadIdleTimeoutMs: number
}

interface TrackedDownload {
  current: number
  total: number
  lastProgressAt: number
}

const execFileAsync = promisify(execFile)

// Steam's ISteamUGC::CreateQueryAllUGCRequest returns up to 50 items per numbered page
const STEAM_PAGE_SIZE = 50
// Steam EItemState bit flags from ISteamUGC::GetItemState
const STEAM_ITEM_STATE_INSTALLED = 4
const STEAM_ITEM_STATE_DOWNLOADING = 16
const STEAM_ITEM_STATE_DOWNLOAD_PENDING = 32

const AUTO_CONNECT_INTERVAL_MS = 3000
const DOWNLOAD_POLL_INTERVAL_MS = 1000
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000
const STEAM_NOT_RUNNING_MESSAGE = 'Start Steam app to browse Workshop items.'
const STEAM_DISCONNECTED_MESSAGE =
  'Steam disconnected. Start Steam and reopen the app to browse Workshop items.'

// steamworks.js@0.4.0 keeps one process-wide native client and starts a 30 Hz runCallbacks
// interval on the first successful init; a throwing second init drops the native client while
// leaving that interval running, causing a native panic. Share one owner for the process.
let processSteamClient: SteamClient | null = null
let processSteamInit: Promise<SteamClient> | null = null

/**
 * Returns the process-wide `steamworks.js` client, initializing it at most once per process
 * so concurrent callers never trigger a second native `init`.
 */
export function initSteamworksClient(): Promise<SteamClient> {
  if (processSteamClient) return Promise.resolve(processSteamClient)
  if (processSteamInit) return processSteamInit

  const pending = import('steamworks.js')
    .then((steamworksModule: SteamworksModule) => {
      const client = steamworksModule.init(WALLPAPER_ENGINE_APP_ID)
      processSteamClient = client
      return client
    })
    .finally(() => {
      if (processSteamInit === pending) processSteamInit = null
    })

  processSteamInit = pending
  return pending
}

async function defaultIsSteamRunning(): Promise<boolean> {
  for (const name of ['steam', 'steamwebhelper']) {
    try {
      const { stdout } = await execFileAsync('pgrep', ['-x', name])
      if (stdout.trim().length > 0) return true
    } catch {
      continue
    }
  }
  return false
}

/**
 * The Steam Workshop online catalog, built on `steamworks.js`.
 * See docs/adr/0004-remote-is-its-own-driver.md.
 *
 * Starts idle and connects lazily on the first read or mutation. When Steam is
 * unreachable before the first connection, polls for the Steam process until it
 * connects and announces `remote.status` on the invalidation service. After a
 * connection succeeds, monitors Steam liveness so a later exit announces
 * `remote.status` without risking a second native `init`. While downloads are
 * active, polls Steam for byte progress and announces `remote.status` whenever
 * progress changes.
 */
export class SteamRemote implements IRemote {
  readonly id = 'steam' as const
  readonly controls = STEAM_REMOTE_CONTROLS

  private readonly deps: SteamRemoteDeps
  private client: SteamWorkshopClient | null = null
  private connectPromise: Promise<SteamWorkshopClient | null> | null = null
  private hasInitialized = false
  private connectionState: 'unknown' | 'ready' | 'unavailable' = 'unknown'
  private unavailableMessage = STEAM_NOT_RUNNING_MESSAGE
  private reconnectTimer: ReturnType<typeof setInterval> | null = null
  private livenessTimer: ReturnType<typeof setInterval> | null = null
  private downloadTimer: ReturnType<typeof setInterval> | null = null
  private trackedDownloads = new Map<string, TrackedDownload>()

  constructor(deps: Partial<SteamRemoteDeps> = {}) {
    this.deps = {
      initClient: deps.initClient ?? initSteamworksClient,
      isSteamRunning: deps.isSteamRunning ?? defaultIsSteamRunning,
      emitStatusChange: deps.emitStatusChange ?? (() => invalidationService.emit('remote.status')),
      reconnectIntervalMs: deps.reconnectIntervalMs ?? AUTO_CONNECT_INTERVAL_MS,
      downloadPollIntervalMs: deps.downloadPollIntervalMs ?? DOWNLOAD_POLL_INTERVAL_MS,
      downloadIdleTimeoutMs: deps.downloadIdleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS,
    }
  }

  /**
   * Ready before the first connection attempt, which has not looked yet, and
   * while connected to Steam. Triggers a one-shot connection check on the first
   * call so callers that only read status still learn when Steam is unavailable.
   */
  status(): RemoteStatus {
    if (this.connectionState === 'unknown' && !this.connectPromise) {
      void this.attemptConnect()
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
  async browse(query: BrowseQuery): Promise<RemotePage> {
    const client = await this.ensureClient()
    const page = decodeWorkshopCursor(query.cursor)
    const search = query.search?.trim() || undefined
    const { queryType, rankedByTrendDays } = resolveSteamQueryType(query.sort, search)
    const combinations = buildSteamFilterCombinations(query.filters)

    let results: SteamPaginatedResultLike<SteamSourceItem>[]
    try {
      results = await settleSteamPageResults(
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
      )
    } catch (error) {
      if (!(await this.deps.isSteamRunning())) {
        this.markUnavailable(
          this.hasInitialized ? STEAM_DISCONNECTED_MESSAGE : STEAM_NOT_RUNNING_MESSAGE,
        )
        throw new RemoteUnavailableError(this.unavailableMessage)
      }
      throw error
    }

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
  }

  /** Subscribes and starts a high-priority download, or unsubscribes from a Workshop item. */
  async mutate(action: RemoteAction): Promise<MutationResult> {
    const itemId = parseSteamWorkshopId(action.id)
    if (itemId == null) {
      return { success: false, error: 'Invalid Steam Workshop item id' }
    }

    let client: SteamWorkshopClient
    try {
      client = await this.ensureClient()
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : this.unavailableMessage,
      }
    }

    if (action.kind === 'download') {
      try {
        await client.workshop.subscribe(itemId)
        client.workshop.download(itemId, true)
        this.trackDownload(action.id, client, itemId)
        return { success: true }
      } catch {
        return { success: false, error: 'Steam could not subscribe to this wallpaper' }
      }
    }

    try {
      await client.workshop.unsubscribe(itemId)
      if (this.trackedDownloads.delete(action.id)) {
        if (this.trackedDownloads.size === 0) this.stopDownloadPolling()
        this.deps.emitStatusChange()
      }
      return { success: true }
    } catch {
      return { success: false, error: 'Steam could not unsubscribe from this wallpaper' }
    }
  }

  /** Stops background reconnect, liveness, and download timers. Called on app quit and in tests. */
  dispose(): void {
    this.stopReconnectPolling()
    this.stopLivenessPolling()
    this.stopDownloadPolling()
    this.trackedDownloads.clear()
  }

  private async ensureClient(): Promise<SteamWorkshopClient> {
    if (this.client) return this.client
    if (this.hasInitialized) throw new RemoteUnavailableError(this.unavailableMessage)
    const client = await this.attemptConnect()
    if (!client) throw new RemoteUnavailableError(this.unavailableMessage)
    return client
  }

  private attemptConnect(): Promise<SteamWorkshopClient | null> {
    if (this.client) return Promise.resolve(this.client)
    if (this.hasInitialized) return Promise.resolve(null)
    if (this.connectPromise) return this.connectPromise

    const pending = this.deps
      .initClient()
      .then(async (client) => {
        const wasUnavailable = this.connectionState === 'unavailable'
        this.client = client
        this.hasInitialized = true
        this.connectionState = 'ready'
        this.stopReconnectPolling()
        if (await this.deps.isSteamRunning()) this.startLivenessPolling()
        if (wasUnavailable) this.deps.emitStatusChange()
        return client
      })
      .catch(() => {
        this.markUnavailable(STEAM_NOT_RUNNING_MESSAGE)
        return null
      })
      .finally(() => {
        if (this.connectPromise === pending) this.connectPromise = null
      })

    this.connectPromise = pending
    return pending
  }

  private markUnavailable(message: string): void {
    const wasUnavailable = this.connectionState === 'unavailable'
    const hadDownloads = this.trackedDownloads.size > 0
    this.client = null
    this.connectionState = 'unavailable'
    this.unavailableMessage = message
    this.trackedDownloads.clear()
    this.stopLivenessPolling()
    this.stopDownloadPolling()
    if (!this.hasInitialized) this.startReconnectPolling()
    if (!wasUnavailable || hadDownloads) this.deps.emitStatusChange()
  }

  private startReconnectPolling(): void {
    if (this.reconnectTimer || this.hasInitialized) return
    this.reconnectTimer = setInterval(() => {
      if (this.client || this.connectPromise || this.hasInitialized) return
      void this.deps.isSteamRunning().then((running) => {
        if (running) void this.attemptConnect()
      })
    }, this.deps.reconnectIntervalMs)
  }

  private stopReconnectPolling(): void {
    if (!this.reconnectTimer) return
    clearInterval(this.reconnectTimer)
    this.reconnectTimer = null
  }

  private startLivenessPolling(): void {
    if (this.livenessTimer) return
    this.livenessTimer = setInterval(() => {
      if (!this.client) {
        this.stopLivenessPolling()
        return
      }
      void this.deps.isSteamRunning().then((running) => {
        if (!running && this.client) this.markUnavailable(STEAM_DISCONNECTED_MESSAGE)
      })
    }, this.deps.reconnectIntervalMs)
  }

  private stopLivenessPolling(): void {
    if (!this.livenessTimer) return
    clearInterval(this.livenessTimer)
    this.livenessTimer = null
  }

  private trackDownload(id: string, client: SteamWorkshopClient, itemId: bigint): void {
    const info = client.workshop.downloadInfo(itemId)
    const current = info ? toSafeNumber(info.current) : 0
    const total = info ? toSafeNumber(info.total) : 0
    this.trackedDownloads.set(id, { current, total, lastProgressAt: Date.now() })
    this.startDownloadPolling()
    this.deps.emitStatusChange()
  }

  private startDownloadPolling(): void {
    if (this.downloadTimer) return
    this.downloadTimer = setInterval(() => this.pollDownloads(), this.deps.downloadPollIntervalMs)
  }

  private stopDownloadPolling(): void {
    if (!this.downloadTimer) return
    clearInterval(this.downloadTimer)
    this.downloadTimer = null
  }

  private pollDownloads(): void {
    if (!this.client) {
      if (this.trackedDownloads.size > 0) {
        this.trackedDownloads.clear()
        this.stopDownloadPolling()
        this.deps.emitStatusChange()
      }
      return
    }

    let changed = false
    const now = Date.now()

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

    if (this.trackedDownloads.size === 0) this.stopDownloadPolling()
    if (changed) this.deps.emitStatusChange()
  }

  private snapshotDownloads(): RemoteDownload[] {
    return Array.from(this.trackedDownloads, ([id, { current, total }]) => ({
      id,
      current,
      total,
    }))
  }
}

export const steamRemote = new SteamRemote()
