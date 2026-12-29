import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option } from 'effect'
import { ENGINE } from '@wallpaperx/contracts/engine'
import { resolveResourcePath } from './assets'
import { engineOverride } from './config'
import { fromPromise } from './effect'
import { appCacheHome, hostExecFileAsync } from './host'

/**
 * Puts the Lovely that ships with the app first on PATH, so every spawn of it by
 * name runs that build, whatever else is installed.
 */
export const useEngine: Effect.Effect<void> = Effect.gen(function* () {
  const folder = Option.getOrElse(yield* engineOverride, () => resolveResourcePath('engine'))
  process.env.PATH = [folder, process.env.PATH].filter(Boolean).join(path.delimiter)
})

/**
 * Removes what earlier versions of the app kept and this one never reads: the engine
 * they downloaded into `userData`, and the cache of the awww they ran.
 */
export const removeFormerEngines = (userData: string) =>
  fromPromise(async () => {
    for (const folder of [path.join(userData, 'backends'), path.join(appCacheHome(), 'awww')]) {
      await fs.rm(folder, { recursive: true, force: true })
    }
  })

/**
 * The features the engine names in its help ("Scene animation features: wraploop, ..."),
 * for Create to offer only what this build draws. None when it does not start.
 */
export const engineFeatures: Effect.Effect<ReadonlySet<string>> = Effect.promise(() =>
  hostExecFileAsync(ENGINE.command, ['--help']).then(
    ({ stdout }) => {
      // The list wraps, with a comma at the end of each line but the last
      const [, list = ''] = /features: ((?:[\w-]+,\s*)*[\w-]+)/.exec(stdout) ?? []
      return new Set(list.split(/,\s*/))
    },
    () => new Set<string>(),
  ),
)
