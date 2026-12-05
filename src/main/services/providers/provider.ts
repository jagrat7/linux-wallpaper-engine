import type { ProviderId, ProviderStatus, WallpaperKey } from '@wallpaperx/contracts/provider'
import { parseWallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import type {
  MutationResult,
  Wallpaper,
  WallpaperKind,
  WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { databaseService } from '../database/database'
import { invalidationService } from '../invalidation'
import type { IProvider } from './provider.interface'
import { bjarneoProvider } from './index-catalog/bjarneo/bjarneo'
import { dharmxProvider } from './index-catalog/dharmx/dharmx'
import { localProvider } from './local/local'
import * as tables from './provider.sql'
import { providerStatusChanged, sortByTitle } from './provider.utils'
import { steamProvider } from './steam/steam'
import { wallhavenProvider } from './wallhaven/wallhaven'

export type { IProvider } from './provider.interface'
export type { SavedWallpaper } from './provider.sql'
export {
  folderExists,
  pickRandomWallpaper,
  providerBackends,
  providerSnapshots,
  readProjectSummary,
  rendererBackends,
} from './provider.utils'
export { steamProvider } from './steam/steam'
export { wallhavenProvider } from './wallhaven/wallhaven'

/** Every provider. A static list; there is no registry service. */
export const PROVIDERS: readonly IProvider[] = [
  steamProvider,
  wallhavenProvider,
  dharmxProvider,
  bjarneoProvider,
  localProvider,
]

// ── The library: what every provider has on disk, kept in the database ─────

// The reconcile in progress, shared by every read until it settles
let reconciling: Promise<void> | null = null
// The reconcile that runs once the current one settles, shared by every request meanwhile
let followUp: Promise<void> | null = null
// The fresh reconcile a refresh started, which the next library read waits for
let refreshing: Promise<void> | null = null
// The scan each provider last answered with, once saved. A provider answers with the
// same array while it remembers its scan, so an unchanged one is not compared again
const savedScans = new Map<ProviderId, readonly Wallpaper[]>()
// What each provider's status was after the last reconcile, to announce a change
let statuses = new Map<ProviderId, ProviderStatus>()

/**
 * The library by title, each wallpaper with when it was last applied, from the
 * database, which every provider's scan reconciles
 * (docs/adr/0005-sqlite-through-effect-sql.md). Every read starts a reconcile in
 * the background, which announces `wallpaper.getWallpapers` when it changes the
 * library. A read waits for it when the database lists nothing on disk, as on
 * the first launch, and for a refresh in progress. A `settled` read always
 * waits, for callers that act on the wallpapers, such as probes and a random
 * pick, so none whose files went since the last launch slips in. When the
 * database cannot be read, or the save it waits for fails, the scans answer,
 * as before the database.
 */
export async function readLibrary(options: { settled?: boolean } = {}): Promise<Wallpaper[]> {
  const pending = refreshing
  refreshing = null
  // A provider whose fresh scan failed keeps its saved rows; the refresh logged the error
  if (pending) await pending.catch(() => {})
  const reconcile = reconcileLibrary()
  reconcile.catch((error: unknown) => console.error('Saving the library scan failed:', error))
  try {
    if (options.settled) await reconcile
    const saved = await databaseService.run(tables.libraryOnDisk)
    if (saved.length > 0) return sortByTitle(saved)
    await reconcile
    return sortByTitle(await databaseService.run(tables.libraryOnDisk))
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
export function refreshLibrary(): void {
  refreshing = reconcileLibrary({ fresh: true })
  refreshing.catch((error: unknown) => console.error('Refreshing the library failed:', error))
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
  const run = (async () => {
    const scans = await scanProviders(options)
    const unsaved = scans.filter((scan) => savedScans.get(scan.provider) !== scan.wallpapers)
    const changed =
      unsaved.length > 0 ? await databaseService.run(tables.saveScans(unsaved, Date.now())) : 0
    for (const scan of unsaved) savedScans.set(scan.provider, scan.wallpapers)
    // A provider's status can change with no row changing, such as its library folder going
    const next = new Map(PROVIDERS.map((p) => [p.descriptor.id, p.status()] as const))
    const statusChanged = providerStatusChanged(statuses, next)
    statuses = next
    if (changed > 0 || statusChanged) invalidationService.emit('wallpaper.getWallpapers')
  })().finally(() => {
    if (reconciling === run) reconciling = null
  })
  reconciling = run
  return run
}

// What every provider remembers, or a fresh scan. A provider whose scan fails is left out
async function scanProviders(
  options: { fresh?: boolean } = {},
): Promise<{ provider: ProviderId; wallpapers: readonly Wallpaper[] }[]> {
  const results = await Promise.allSettled(
    PROVIDERS.map((provider) =>
      options.fresh ? provider.query({ fresh: true }) : provider.query(),
    ),
  )
  return results.flatMap((result, index) => {
    const provider = PROVIDERS[index].descriptor.id
    if (result.status === 'fulfilled') return [{ provider, wallpapers: result.value }]
    console.error(`Reading the ${provider} library failed:`, result.reason)
    return []
  })
}

// ── One wallpaper: what the library holds on it ────────────────────────────
// Each rejects when the database cannot be reached.

/**
 * What the library holds on the wallpapers with these ids, in the order given:
 * kind, folder, whether the files are there, and the title and thumbnail once a
 * scan has read them. Leaves out an id it does not know. Never scans.
 */
export const findWallpapers = (ids: readonly WallpaperKey[]): Promise<tables.SavedWallpaper[]> =>
  databaseService.run(tables.savedWallpapers(ids))

/**
 * The wallpaper in `folder`, by id and kind, for callers that name it by its
 * folder, as the UI does. A Steam folder no scan has saved yet, such as one
 * applied from Workshop right after it downloaded, gets a row, so a screen
 * showing it can be saved. Null when no provider names the folder.
 */
export const claimWallpaper = (
  folder: string,
): Promise<{ id: WallpaperKey; kind: WallpaperKind } | null> =>
  databaseService.run(tables.claimWallpaper(folder))

/** Records that wallpaper `id` was applied now, for the "recent" sort, and announces `wallpaper.getWallpapers`. */
export async function stampApplied(id: WallpaperKey): Promise<void> {
  await databaseService.run(tables.stampApplied(id, Date.now()))
  invalidationService.emit('wallpaper.getWallpapers')
}

/** The user's overrides of wallpaper `id`; empty when it has none. The renderer reads them when it starts. */
export const readOverrides = (id: WallpaperKey): Promise<WallpaperOverrides> =>
  databaseService.run(tables.readOverrides(id))

/**
 * Replaces the user's overrides of wallpaper `id`; saving none clears them.
 * Rejects when no wallpaper has that id. A screen showing it keeps playing as
 * it was until it starts again.
 */
export const saveOverrides = (id: WallpaperKey, overrides: WallpaperOverrides): Promise<void> =>
  databaseService.run(tables.saveOverrides(id, overrides, Date.now()))

/**
 * Takes wallpaper `id` out of its provider's library (for example, Steam
 * unsubscribes through the Steam remote; the local provider moves the file to the trash).
 */
export async function removeWallpaper(key: WallpaperKey): Promise<MutationResult> {
  const parsed = parseWallpaperKey(key)
  if (!parsed) return { success: false, error: `Unknown wallpaper id: ${key}` }
  const provider = PROVIDERS.find((candidate) => candidate.descriptor.id === parsed.provider)
  if (!provider) return { success: false, error: `Unknown provider: ${parsed.provider}` }
  return provider.mutate({ kind: 'remove', id: parsed.id })
}
