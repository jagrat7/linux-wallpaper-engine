import { Effect } from 'effect'
import { WallpaperRpcs } from '../../../shared/rpc/wallpaper'
import { wallpaperService, type DebugInfo } from '../../services/wallpaper/wallpaper'
import { listProperties } from '../../utils/wallpaper-properties'
import { hostCommandExists } from '../../utils/host'
import { compatibilityService } from '../../services/compatibility'
import { wallpaperEngineRenderer } from '../../services/renderers/renderer'
const success = { success: true }

async function scanReport() {
  const report = compatibilityService.getScanReport()
  const { wallpapers } = await wallpaperService.catalog()
  const titleMap = new Map(wallpapers.map((w) => [w.path, w.title]))
  return report.map((entry) => ({
    ...entry,
    title: titleMap.get(entry.path) ?? entry.path.split('/').pop() ?? entry.path,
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
  'wallpaper.getOverrides': ({ path }) =>
    Effect.promise(() => wallpaperService.overrides({ op: 'get', wallpaperPath: path })).pipe(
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
  'wallpaper.saveOverrides': ({ path, overrides }) =>
    Effect.promise(() =>
      wallpaperService.overrides({ op: 'save', wallpaperPath: path, overrides }),
    ).pipe(Effect.as(success)),
  'wallpaper.resetOverrides': ({ path }) =>
    Effect.promise(() => wallpaperService.overrides({ op: 'reset', wallpaperPath: path })).pipe(
      Effect.as(success),
    ),
  'wallpaper.setCompatibility': ({ path, status }) =>
    Effect.sync(() => {
      compatibilityService.setCompatibility(path, status)
      return success
    }),
  'wallpaper.getCompatibilityMap': () =>
    Effect.sync(() => compatibilityService.getCompatibilityMap()),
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
