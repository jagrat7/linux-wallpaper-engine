import { Effect } from 'effect'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { wallpaperService, type DebugInfo } from '../../services/wallpaper/wallpaper'
import { listProperties } from '../../utils/wallpaper-properties'
import { hostCommandExists } from '../../utils/host'
import { compatibilityService } from '../../services/compatibility'
import { parseWallpaperKey, wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import { wallpaperEngineRenderer } from '../../services/renderers/renderer'
import type { ScanReportEntry } from '@wallpaperx/contracts/compatibility'
const success = { success: true }

async function scanReport(): Promise<ScanReportEntry[]> {
  const [report, { wallpapers }] = await Promise.all([
    compatibilityService.getScanReport(),
    wallpaperService.catalog(),
  ])
  const titleMap = new Map(wallpapers.map((w) => [wallpaperKey(w.provider, w.id), w.title]))
  return report.map((entry) => ({
    ...entry,
    // A wallpaper no longer on disk is named by its provider's id, such as its Workshop id
    title:
      titleMap.get(entry.wallpaperId) ??
      parseWallpaperKey(entry.wallpaperId)?.id ??
      entry.wallpaperId,
  }))
}

async function debugLogs(screen: string): Promise<DebugInfo> {
  const result = await wallpaperService.diagnose({ kind: 'getLogs', screen })
  return result && 'logs' in result ? result : { command: '', logs: [] }
}

export const WallpaperHandlers = WallpaperRpcs.toLayer({
  'wallpaper.checkBackend': () =>
    Effect.promise(async () => ({ installed: await hostCommandExists('linux-wallpaperengine') })),
  'wallpaper.getWallpapers': () => Effect.promise(() => wallpaperService.catalog()),
  'wallpaper.invalidateCache': () =>
    Effect.promise(() => wallpaperService.diagnose({ kind: 'invalidateCache' })).pipe(
      Effect.as(success),
    ),
  'wallpaper.getOverrides': ({ id }) =>
    Effect.promise(() => wallpaperService.overrides({ op: 'get', wallpaperId: id })).pipe(
      Effect.map((overrides) => overrides || {}),
    ),
  'wallpaper.listProperties': ({ path }) => Effect.promise(() => listProperties(path)),
  'wallpaper.setWallpaper': (options) =>
    Effect.promise(() => wallpaperService.apply({ kind: 'wallpaper', options })),
  'wallpaper.stopWalpaper': ({ screen }) => Effect.promise(() => wallpaperService.stop(screen)),
  'wallpaper.pause': ({ screen }) => Effect.promise(() => wallpaperService.setPaused(true, screen)),
  'wallpaper.resume': ({ screen }) =>
    Effect.promise(() => wallpaperService.setPaused(false, screen)),
  'wallpaper.random': ({ screen }) =>
    Effect.promise(() => wallpaperService.apply({ kind: 'random', screen })),
  'wallpaper.getActiveWallpaper': () => Effect.promise(() => wallpaperService.getActive()),
  'wallpaper.saveOverrides': ({ id, overrides }) =>
    Effect.promise(() =>
      wallpaperService.overrides({ op: 'save', wallpaperId: id, overrides }),
    ).pipe(Effect.as(success)),
  'wallpaper.resetOverrides': ({ id }) =>
    Effect.promise(() => wallpaperService.overrides({ op: 'reset', wallpaperId: id })).pipe(
      Effect.as(success),
    ),
  'wallpaper.setCompatibility': ({ id, status }) =>
    Effect.promise(() => compatibilityService.setCompatibility(id, status)).pipe(
      Effect.as(success),
    ),
  'wallpaper.getCompatibilityMap': () =>
    Effect.promise(() => compatibilityService.getCompatibilityMap()),
  'wallpaper.scanAll': () =>
    Effect.promise(async () => {
      // Only what is on disk now, so a wallpaper uninstalled since the last launch is not probed
      const { wallpapers } = await wallpaperService.catalog({ settled: true })
      return compatibilityService.scanAll(wallpapers, (path) => wallpaperEngineRenderer.probe(path))
    }),
  'wallpaper.getScanProgress': () => Effect.sync(() => compatibilityService.getScanProgress()),
  'wallpaper.getScanReport': () => Effect.promise(scanReport),
  'wallpaper.abortScan': () =>
    Effect.sync(() => {
      compatibilityService.abortScan()
      return success
    }),
  'wallpaper.getDebugLogs': ({ screen }) => Effect.promise(() => debugLogs(screen)),
  'wallpaper.clearDebugLogs': ({ screen }) =>
    Effect.promise(() => wallpaperService.diagnose({ kind: 'clearLogs', screen })).pipe(
      Effect.as(success),
    ),
})
