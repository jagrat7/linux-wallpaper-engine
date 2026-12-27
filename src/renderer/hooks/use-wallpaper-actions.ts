import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAtomSet, useAtomValue } from '@effect/atom-react'
import { Effect, Schedule } from 'effect'
import type { AtomRegistry } from 'effect/reactivity'
import {
  cachedData,
  call,
  dataOf,
  refetch,
  rpcAction,
  rpcCalls,
  rpcQuery,
  useAtomCall,
} from '@/lib/rpc'
import type { AppRpc, RpcInput } from '../../shared/rpc'
import { lastAppliedTargetAtom } from '@/contexts/atoms/display-atoms'
import {
  removeUnsubscribedWorkshopIdAtom,
  unsubscribedWorkshopIdsAtom,
} from '@/contexts/atoms/workshop-atoms'
import {
  resolveTargetScreen,
  wallpaperAction,
  type WallpaperState,
} from '@/components/wallpaper/wallpaper-actions.utils'
import type { RemoteId } from '@wallpaperx/contracts/remote'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import {
  HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE,
  WALLPAPER_APPLY_FAILED_MESSAGE,
  type Wallpaper,
  type WallpaperKind,
} from '@wallpaperx/contracts/wallpaper'

const NONE: ReadonlySet<string> = new Set()
const NO_ERRORS: ReadonlyMap<string, string> = new Map()
const keyOf = (wallpaper: Wallpaper) => wallpaperKey(wallpaper.provider, wallpaper.id)
const including = (key: string) => (keys: ReadonlySet<string>) => new Set(keys).add(key)
const excluding = (key: string) => (keys: ReadonlySet<string>) =>
  new Set([...keys].filter((other) => other !== key))

const refreshScreens = (registry: AtomRegistry.AtomRegistry) =>
  refetch(registry, ['wallpaper.getActiveWallpaper', 'playlist.active'])

/** Ends once the library lists wallpaper `key`, or after ten seconds. */
const listedInLibrary = (registry: AtomRegistry.AtomRegistry, key: string) =>
  Effect.sync(() =>
    cachedData(registry, 'wallpaper.getWallpapers').some(({ wallpapers }) =>
      wallpapers.some((one) => keyOf(one) === key),
    ),
  ).pipe(
    Effect.repeat({ until: (listed) => listed, schedule: Schedule.spaced('100 millis') }),
    Effect.timeoutOption('10 seconds'),
    Effect.asVoid,
  )

const stopAtom = rpcAction((screen: RpcInput<AppRpc, 'wallpaper.stopWalpaper'>['screen'], get) =>
  Effect.andThen(call('wallpaper.stopWalpaper', { screen }), refreshScreens(get.registry)),
)

// A grid applies and downloads several wallpapers at once, so each call answers on its own
const applyCalls = rpcCalls((input: RpcInput<AppRpc, 'wallpaper.setWallpaper'>, get) =>
  Effect.tap(call('wallpaper.setWallpaper', input), () => refreshScreens(get.registry)),
)

const downloadCalls = rpcCalls(
  ({ remote, wallpaper }: { remote: RemoteId; wallpaper: Wallpaper }, get) =>
    Effect.tap(
      call('remote.mutate', { remote, action: { kind: 'download', id: wallpaper.id } }),
      (result) =>
        result.success
          ? Effect.andThen(
              Effect.sync(() => get.registry.set(removeUnsubscribedWorkshopIdAtom, wallpaper.id)),
              // Steam answers when its download starts, and `remote.status` follows it from there.
              // The others answer once the file is saved, a moment before the library lists it
              remote === 'steam'
                ? refetch(get.registry, ['remote.status'])
                : listedInLibrary(get.registry, keyOf(wallpaper)),
            )
          : Effect.void,
    ),
)

/**
 * Applies, stops and downloads wallpapers for one page. Its grid and its details
 * panel share the result, so both show the same progress and errors, and a grid
 * of tiles adds no queries of its own. `remote` is the catalog the page browses;
 * without one, every wallpaper is on disk.
 */
export function useWallpaperActions(remote?: RemoteId) {
  const [applying, setApplying] = useState(NONE)
  const [downloading, setDownloading] = useState(NONE)
  const [errors, setErrors] = useState(NO_ERRORS)
  const [hostProgramDialog, setHostProgramDialog] = useState<{
    open: boolean
    kind: WallpaperKind
  }>({
    open: false,
    kind: 'wallpaper-engine',
  })
  const [debugScreen, setDebugScreen] = useState<string | null>(null)

  const lastApplied = useAtomValue(lastAppliedTargetAtom)
  const unsubscribedWorkshopIds = useAtomValue(unsubscribedWorkshopIdsAtom)
  const stop = useAtomSet(stopAtom, { mode: 'promise' })
  const setWallpaper = useAtomCall(applyCalls)
  const startDownload = useAtomCall(downloadCalls)

  const settings = useAtomValue(rpcQuery('settings.get'), dataOf)
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const library = useAtomValue(
    rpcQuery('wallpaper.getWallpapers', undefined, { enabled: remote !== undefined }),
    dataOf,
  )
  const remoteStatus = useAtomValue(
    rpcQuery('remote.status', { remote: remote ?? 'steam' }, { enabled: remote !== undefined }),
    dataOf,
  )
  const activeWallpapers = useAtomValue(rpcQuery('wallpaper.getActiveWallpaper'), dataOf) ?? []

  const installedPaths = useMemo(
    () => new Map(library?.wallpapers.map((wallpaper) => [keyOf(wallpaper), wallpaper.path])),
    [library],
  )

  const stateOf = (wallpaper: Wallpaper): WallpaperState & { error: string | null } => {
    const key = keyOf(wallpaper)
    // Steam deletes unsubscribed files only after app exit, so keep hiding them locally
    const path = unsubscribedWorkshopIds.has(wallpaper.workshopId ?? wallpaper.id)
      ? null
      : wallpaper.path || installedPaths.get(key) || null
    const download = remoteStatus?.downloads.find(({ id }) => id === wallpaper.id)
    return {
      path,
      activeScreens: activeWallpapers
        .filter((active) => path !== null && active.wallpaper.backgroundId === path)
        .map(({ screen }) => screen),
      isApplying: applying.has(key),
      downloadPercent:
        !path && (download || downloading.has(key))
          ? Math.round((download?.total ? download.current / download.total : 0) * 100)
          : null,
      error: errors.get(key) ?? null,
    }
  }

  /** Shows `message` on the wallpaper's tile, or in its details panel while that is open. */
  const fail = (wallpaper: Wallpaper, message: string) =>
    setErrors((current) => new Map(current).set(keyOf(wallpaper), message))
  const clearError = useCallback((wallpaper: Wallpaper) => {
    setErrors((current) => new Map([...current].filter(([key]) => key !== keyOf(wallpaper))))
  }, [])

  const apply = async (wallpaper: Wallpaper, screen?: string) => {
    const { path } = stateOf(wallpaper)
    if (!path) return
    const key = keyOf(wallpaper)
    setApplying(including(key))
    clearError(wallpaper)
    try {
      const result = await setWallpaper({ backgroundId: path, screen })
      if (result.success) {
        if (!settings?.debugMode) return
        // The log is kept under the first screen it started on, which in window mode is no monitor
        setDebugScreen(result.screens?.[0] ?? screen ?? 'default')
      } else if (
        result.missingHostProgram ||
        result.error === HOST_PROGRAM_NOT_INSTALLED_ERROR_MESSAGE
      ) {
        setHostProgramDialog({ open: true, kind: wallpaper.kind })
      } else {
        // Only a Wallpaper Engine project may just be incompatible; say why anything else failed
        fail(
          wallpaper,
          wallpaper.kind === 'wallpaper-engine' || !result.error
            ? WALLPAPER_APPLY_FAILED_MESSAGE
            : result.error,
        )
      }
    } catch {
      fail(wallpaper, WALLPAPER_APPLY_FAILED_MESSAGE)
    } finally {
      setApplying(excluding(key))
    }
  }

  const download = async (wallpaper: Wallpaper) => {
    if (!remote) return
    const key = keyOf(wallpaper)
    setDownloading(including(key))
    clearError(wallpaper)
    try {
      const result = await startDownload({ remote, wallpaper })
      if (!result.success) fail(wallpaper, result.error ?? 'Failed to download wallpaper.')
    } catch (error) {
      fail(wallpaper, error instanceof Error ? error.message : String(error))
    } finally {
      setDownloading(excluding(key))
    }
  }

  const runTile = (wallpaper: Wallpaper) => {
    const state = stateOf(wallpaper)
    switch (wallpaperAction(wallpaper, state)) {
      case 'apply':
        return apply(
          wallpaper,
          resolveTargetScreen(displays, lastApplied, state.path ?? '') ?? undefined,
        )
      case 'stop':
        return stop(state.activeScreens)
      case 'download':
        return download(wallpaper)
      default:
        return undefined
    }
  }
  const latestRunTile = useRef(runTile)
  useEffect(() => {
    latestRunTile.current = runTile
  })

  return {
    stateOf,
    apply,
    stop,
    download,
    fail,
    clearError,
    /** What `wallpaper`'s tile shows, as plain values so that an unchanged tile does not render again. */
    tileProps: (wallpaper: Wallpaper) => {
      const state = stateOf(wallpaper)
      const action = wallpaperAction(wallpaper, state)
      return {
        action,
        downloadPercent: state.downloadPercent,
        targetScreen:
          action === 'apply' ? resolveTargetScreen(displays, lastApplied, state.path ?? '') : null,
        error: state.error,
      }
    },
    /** Runs a tile's button. Stays the same function, for the same reason. */
    onTileAction: useCallback((wallpaper: Wallpaper) => {
      void latestRunTile.current(wallpaper)
    }, []),
    hostProgramDialog,
    closeHostProgramDialog: () => setHostProgramDialog((dialog) => ({ ...dialog, open: false })),
    debugScreen,
    closeDebugLog: () => setDebugScreen(null),
  }
}

export type WallpaperActions = ReturnType<typeof useWallpaperActions>
