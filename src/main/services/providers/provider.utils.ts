import * as fs from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import * as path from 'node:path'
import { Effect, Exit, FiberHandle, type Scope } from 'effect'
import { CACHE_TTL } from '@wallpaperx/contracts/app'
import {
  KIND_HOST_PROGRAMS,
  PROVIDER_DESCRIPTORS,
  providerDescriptor,
  RENDERER_HOST_PROGRAMS,
  type HostProgram,
  type HostProgramState,
  type KindRenderers,
  type ProviderId,
  type ProviderSnapshot,
  type ProviderStatus,
} from '@wallpaperx/contracts/provider'
import type { RemoteAction } from '@wallpaperx/contracts/remote'
import type { MutationResult, Wallpaper, WallpaperKind } from '@wallpaperx/contracts/wallpaper'
import { hostExecFileAsync } from '../../utils/host'
import { ProviderRejected } from './provider.interface'

// ── The library ────────────────────────────────────────────────────────────

/** `wallpapers` sorted by title, ignoring case. */
export const sortByTitle = (wallpapers: Wallpaper[]): Wallpaper[] =>
  wallpapers.toSorted((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()))

// ── File readers any provider can use ──────────────────────────────────────

type ImageType = 'jpeg' | 'png' | 'bmp'

const IMAGE_HEADERS_IDENTIFIERS = {
  jpeg: 0xffd8,
  png: 0x89504e47,
  bmp: 0x424d,
}
const MAX_BYTES = 8192

/** `p` with a leading `~` replaced by the home folder. */
export function expandPath(p: string): string {
  if (p.startsWith('~')) {
    return path.join(process.env.HOME ?? '', p.slice(1))
  }
  return p
}

/** Bytes in a file, or in every file under a folder, counting a link as itself; 0 when it cannot be read. */
export async function diskUsage(target: string): Promise<number> {
  try {
    const stat = await fs.lstat(target)
    if (!stat.isDirectory()) return stat.size
    let total = 0
    for (const entry of await fs.readdir(target)) total += await diskUsage(path.join(target, entry))
    return total
  } catch {
    return 0
  }
}

/** Width and height read from an image's header bytes; 0x0 when it is not a JPEG, PNG or BMP. */
export async function parseImageHeader(imagePath: string) {
  try {
    const file = await fs.open(imagePath, 'r')
    const buffer = Buffer.alloc(8192) // 8kb
    const { bytesRead } = await file.read(buffer, 0, MAX_BYTES, 0)
    await file.close()

    const res = { height: 0, width: 0 }

    if (matchHeader(buffer, 'png')) {
      // https://en.wikipedia.org/wiki/PNG#Examples
      const widthOffset = 16
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32BE(widthOffset)
      res.height = buffer.readUInt32BE(heightOffset)
    } else if (matchHeader(buffer, 'bmp')) {
      // BMP uses little endian
      const widthOffset = 18
      const heightOffset = widthOffset + 4
      res.width = buffer.readUInt32LE(widthOffset)
      res.height = buffer.readUInt32LE(heightOffset)
    } else if (matchHeader(buffer, 'jpeg')) {
      // https://stackoverflow.com/questions/14414884
      let offset = 2
      while (offset < bytesRead - 8) {
        if (buffer[offset] !== 0xff) {
          offset++
          continue
        }
        const marker = buffer[offset + 1]

        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          const heightOffset = offset + 5
          const widthOffset = heightOffset + 2
          res.height = buffer.readUInt16BE(heightOffset)
          res.width = buffer.readUInt16BE(widthOffset)
          break
        }
        offset += 2 + buffer.readUInt16BE(offset + 2) // 2 + length segment, +2 so we skip the marker
      }
    }

    return res
  } catch {
    return { height: 0, width: 0 }
  }
}

function matchHeader(buffer: Buffer, imageType: ImageType) {
  const header = imageType === 'png' ? buffer.readUInt32BE(0) : buffer.readUInt16BE(0)
  return header === IMAGE_HEADERS_IDENTIFIERS[imageType]
}

/** Resolution of a wallpaper folder's video or main image; 0x0 when none is found. */
export async function detectResolution(
  wallpaperPath: string,
): Promise<{ width: number; height: number }> {
  try {
    const files = await fs.readdir(wallpaperPath)

    // Look for video files first
    const videoFile = files.find((f) => {
      const file = f.toLowerCase()
      return (
        file.endsWith('.mp4') ||
        file.endsWith('.webm') ||
        file.endsWith('.avi') ||
        file.endsWith('.mkv')
      )
    })

    if (videoFile) {
      const videoPath = path.join(wallpaperPath, videoFile)
      const { stdout } = await hostExecFileAsync('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height',
        '-of',
        'csv=p=0',
        videoPath,
      ])
      const [w, h] = stdout.trim().split(',')
      if (w && h) {
        return { width: parseInt(w, 10), height: parseInt(h, 10) }
      }
    } else {
      // Look for image files (excluding preview thumbnails)
      const imageFile = files.find((f) => {
        const file = f.toLowerCase()
        return (
          (file.endsWith('.png') ||
            file.endsWith('.jpg') ||
            file.endsWith('.jpeg') ||
            file.endsWith('.bmp')) &&
          !file.includes('preview')
        )
      })

      if (imageFile) {
        const imagePath = path.join(wallpaperPath, imageFile)
        const { stdout } = await hostExecFileAsync('file', [imagePath])
        const match = stdout.match(/(\d+)\s*x\s*(\d+)/)
        if (match) {
          return { width: parseInt(match[1], 10), height: parseInt(match[2], 10) }
        }
        return parseImageHeader(imagePath)
      }
    }
  } catch {
    // Keep 0x0 if detection fails
  }

  return { width: 0, height: 0 }
}

// ── Providers ──────────────────────────────────────────────────────────────

/**
 * The host programs provider `id` uses, one per command: for each of its kinds the
 * one `active` names, else `KIND_HOST_PROGRAMS`'s, leaving out kinds with none.
 */
export const providerHostPrograms = (
  id: ProviderId,
  active: readonly Pick<KindRenderers, 'kind' | 'active'>[] = [],
): HostProgram[] =>
  uniqueHostPrograms(providerDescriptor(id).kinds.map((kind) => kindHostProgram(kind, active)))

/** Every host program some renderer runs, one per command, so the catalog knows where each stands. */
export const rendererHostPrograms = (): HostProgram[] =>
  uniqueHostPrograms(Object.values(RENDERER_HOST_PROGRAMS))

// The host program that draws `kind` now
const kindHostProgram = (
  kind: WallpaperKind,
  active: readonly Pick<KindRenderers, 'kind' | 'active'>[],
): HostProgram | null => {
  const id = active.find((renderers) => renderers.kind === kind)?.active
  return id ? RENDERER_HOST_PROGRAMS[id] : KIND_HOST_PROGRAMS[kind]
}

const uniqueHostPrograms = (hostPrograms: readonly (HostProgram | null)[]): HostProgram[] => [
  ...new Map(
    hostPrograms.flatMap((hostProgram) =>
      hostProgram ? [[hostProgram.command, hostProgram] as const] : [],
    ),
  ).values(),
]

/**
 * Every provider in `PROVIDER_DESCRIPTORS`, as the Providers section in Settings
 * shows it: the status and wallpaper count of the ones this version has (`built`),
 * and where each host program their kinds need stands (`hostPrograms`, by command).
 */
export const providerSnapshots = (input: {
  built: readonly { id: ProviderId; status: ProviderStatus }[]
  wallpapers: readonly Pick<Wallpaper, 'provider'>[]
  hostPrograms: ReadonlyMap<string, HostProgramState>
  /** The renderer that draws each kind with a choice; a kind not here uses `KIND_HOST_PROGRAMS`. */
  renderers?: readonly Pick<KindRenderers, 'kind' | 'active'>[]
}): ProviderSnapshot[] => {
  const counts = new Map<ProviderId, number>()
  for (const { provider } of input.wallpapers) counts.set(provider, (counts.get(provider) ?? 0) + 1)
  return PROVIDER_DESCRIPTORS.map(({ id, kinds }) => {
    const built = input.built.find((provider) => provider.id === id)
    return {
      id,
      ...(built && { built: { status: built.status, wallpaperCount: counts.get(id) ?? 0 } }),
      hostPrograms: kinds.map((kind) => {
        const hostProgram = kindHostProgram(kind, input.renderers ?? [])
        const state = hostProgram && input.hostPrograms.get(hostProgram.command)
        return { kind, hostProgram, ...(state ?? { installed: false }) }
      }),
    }
  })
}

/** Whether any provider's status differs between two reads, by id. */
export const providerStatusChanged = (
  before: ReadonlyMap<ProviderId, ProviderStatus>,
  after: ReadonlyMap<ProviderId, ProviderStatus>,
): boolean =>
  [...after].some(([id, status]) => {
    const previous = before.get(id)
    return previous?.state !== status.state || previous?.message !== status.message
  })

/** The remote a provider's downloads came from, as the remote service gives it. */
export type RemoteOf = () =>
  | { mutate(action: RemoteAction): Effect.Effect<MutationResult> }
  | undefined

/**
 * Takes download `id` back through provider `provider`'s remote, which is looked
 * up when it is used, so a provider can be built before the remotes are. Steam
 * unsubscribes; the others delete the file. Rejected when this version has no
 * remote for it.
 */
export const removeThroughRemote = (
  provider: ProviderId,
  remote: RemoteOf,
  id: string,
): Effect.Effect<MutationResult, ProviderRejected> =>
  Effect.suspend(() => {
    const found = remote()
    return found
      ? found.mutate({ kind: 'remove', id })
      : Effect.fail(
          new ProviderRejected({
            message: `${providerDescriptor(provider).label} has no remote in this version`,
          }),
        )
  })

// How long the folders may stay quiet before a change counts as finished
export const CHANGE_DEBOUNCE_MS = 500

/** What one scan of a provider's folders found. */
export interface Scan<F> {
  readonly wallpapers: Wallpaper[]
  /** Every folder it read, each watched on its own for a change. */
  readonly folders: readonly string[]
  /** What the provider's status answers from, such as the folders it could not read. */
  readonly found: F
}

/** A provider's library on disk, as `makeLibraryScan` keeps it. */
export interface LibraryScan<F, E> {
  /**
   * The remembered scan, or a new one when there is none, it is older than
   * `CACHE_TTL`, or `fresh` is set. A fresh read leaves the scan in progress to
   * the callers already waiting on it; later callers share the new one.
   */
  query(options?: { fresh?: boolean }): Effect.Effect<Wallpaper[], E>
  /** What the last scan that finished found; null before the first. */
  found(): F | null
  /** Drops the scan and announces `wallpaper.getWallpapers` now, after a change the app made itself. */
  readonly changed: Effect.Effect<void>
}

/**
 * A provider's library on disk, kept the same way for every provider: its last
 * scan by `read`, remembered for `CACHE_TTL` and shared by the callers that
 * arrive while it runs, and a watch on each folder that scan read. Node's
 * recursive watch is not used: on Linux it also watches every file, and throws
 * past the watcher's `error` handler on one the user cannot read. When a folder
 * changes and the folders then stay quiet for `CHANGE_DEBOUNCE_MS`, the scan is
 * dropped and `announce` runs. A scan that fails is not remembered.
 *
 * The wait is a fiber, and it and the watches close with the scope the scan is
 * made in, the provider service's layer.
 */
export const makeLibraryScan = <F, E>(
  read: Effect.Effect<Scan<F>, E>,
  announce: () => void,
): Effect.Effect<LibraryScan<F, E>, never, Scope.Scope> =>
  Effect.gen(function* () {
    let found: F | null = null
    let watchers: FSWatcher[] = []
    const unwatch = () => {
      for (const watcher of watchers) watcher.close()
      watchers = []
    }
    yield* Effect.addFinalizer(() => Effect.sync(unwatch))

    // The change waiting for the folders to go quiet; a new change starts the wait again
    const waiting = yield* FiberHandle.make<void, never>()
    const wait = yield* FiberHandle.runtime(waiting)()

    const watchAll = (folders: readonly string[]) => {
      unwatch()
      for (const folder of folders) {
        try {
          const watcher = watch(folder, () => {
            wait(Effect.andThen(Effect.sleep(CHANGE_DEBOUNCE_MS), drop))
          })
          watcher.on('error', () => watcher.close())
          watchers.push(watcher)
        } catch {
          /* the folder may have gone since the scan */
        }
      }
    }

    const [remembered, forget] = yield* Effect.cachedInvalidateWithTTL(
      Effect.tap(read, (scan) =>
        Effect.sync(() => {
          found = scan.found
          watchAll(scan.folders)
        }),
      ),
      (exit) => (Exit.isSuccess(exit) ? CACHE_TTL : 0),
    )
    const drop = Effect.andThen(forget, Effect.sync(announce))

    return {
      query: (options = {}) =>
        Effect.map(
          options.fresh ? Effect.andThen(forget, remembered) : remembered,
          (scan) => scan.wallpapers,
        ),
      found: () => found,
      changed: Effect.andThen(FiberHandle.clear(waiting), drop),
    }
  })
