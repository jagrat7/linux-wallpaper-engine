import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option } from 'effect'
import { appCacheHome } from '../services/renderer/engine.utils'
import { resolveResourcePath } from './assets'
import { engineOverride } from './config'
import { fromPromise } from './effect'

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
