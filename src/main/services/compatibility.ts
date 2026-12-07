import type { ChildProcess } from 'node:child_process'
import { Context, Effect, Layer } from 'effect'
import type * as SqlClient from 'effect/sql/SqlClient'
import { fromPromise } from '../utils/effect'
import { hostCommandExists } from '../utils/host'
import type { ProbeResult } from '@wallpaperx/contracts/renderer'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  type CompatibilityResult,
  type CompatibilityStatus,
  type ScanProgress,
  DEFAULT_SCAN_PROGRESS,
} from '@wallpaperx/contracts/compatibility'
import { DatabaseService } from './database/database'
import { InvalidationService } from './invalidation'
import {
  compatibilityResults,
  isUntested,
  markCompatibility,
  recordScan,
} from './compatibility.sql'
import { parseStderrToStatus } from './compatibility.utils'

/**
 * How each wallpaper runs on this machine: what a probe or a running backend
 * wrote, or the user's own mark, saved in the `compatibility` table by
 * wallpaper id (docs/adr/0005-sqlite-through-effect-sql.md). A scan never
 * replaces the user's mark.
 */
export class CompatibilityService extends Context.Service<
  CompatibilityService,
  {
    /** What a backend's stderr says about the wallpaper: broken, minor problems, or perfect, with the lines that said so. */
    parseStderrToStatus(
      stderr: string,
      processExitedEarly: boolean,
    ): { status: CompatibilityStatus; errors: string[] }

    /**
     * Watches a backend showing wallpaper `wallpaperId` and records what
     * its output says, unless the wallpaper already has a result. Output is kept
     * while that is being checked; a wallpaper with a result is let go then, so
     * its output is not kept. Never throws: a database error is logged.
     */
    monitorProcess(proc: ChildProcess, wallpaperId: WallpaperKey): void

    /** Saves the user's mark on a wallpaper. A scan never replaces it. */
    setCompatibility(
      wallpaperId: WallpaperKey,
      status: CompatibilityStatus,
    ): Effect.Effect<void, Error>

    /** Each tested wallpaper's status by wallpaper id. Empty, and logged, when the database cannot be read. */
    readonly getCompatibilityMap: Effect.Effect<Record<string, CompatibilityStatus>>

    /** Every result, from scans and the user, most recently tested first. */
    readonly getScanReport: Effect.Effect<CompatibilityResult[], Error>

    /** Where the running scan stands. */
    getScanProgress(): ScanProgress

    /** Stops the running scan after the probes in flight. */
    abortScan(): void

    /**
     * Probe every wallpaper without a compatibility mark, three at a time, and
     * record what each probe saw. `probe` is the Wallpaper Engine renderer's,
     * handed in by the caller because that renderer uses this service.
     */
    scanAll(
      wallpapers: Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'>[],
      probe: (wallpaperPath: string) => Promise<ProbeResult | undefined>,
    ): Effect.Effect<{ total: number; scanned: number }>
  }
>()('wallpaperx/CompatibilityService') {
  static readonly layer = Layer.effect(
    CompatibilityService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
      const invalidation = yield* InvalidationService
      const run = <A, E>(program: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> =>
        Effect.runPromise(database.run(program))

      let scanProgress: ScanProgress = { ...DEFAULT_SCAN_PROGRESS }

      /**
       * Watches a backend showing wallpaper `wallpaperId` and records what
       * its output says, unless the wallpaper already has a result. Output is kept
       * while that is being checked; a wallpaper with a result is let go then, so
       * its output is not kept. Never throws: a database error is logged.
       */
      function monitorProcess(proc: ChildProcess, wallpaperId: WallpaperKey): void {
        let stderrData = ''
        // Undefined while the database is asked whether to record this wallpaper
        let recording: boolean | undefined
        // Whether the backend died while that was asked
        let diedEarly = false

        const classify = (exitedEarly: boolean) => {
          if (recording === undefined) {
            diedEarly ||= exitedEarly
            return
          }
          const { status, errors } = parseStderrToStatus(stderrData, exitedEarly)
          void record(wallpaperId, status, errors)
        }
        const onData = (chunk: Buffer) => {
          stderrData += chunk.toString()
          classify(false)
        }
        const onExit = (_code: number | null, signal: NodeJS.Signals | null) => {
          if (!signal) classify(true)
        }
        const onError = (error: Error) => {
          stderrData += error.message
          classify(true)
        }

        proc.stderr?.on('data', onData)
        proc.on('exit', onExit)
        proc.on('error', onError)

        void run(isUntested(wallpaperId))
          .catch((error: unknown) => {
            console.error(`Checking the compatibility of ${wallpaperId} failed:`, error)
            return false
          })
          .then((untested) => {
            recording = untested
            if (!untested) {
              stderrData = ''
              proc.stderr?.off('data', onData)
              proc.off('exit', onExit)
              proc.off('error', onError)
              return
            }
            if (stderrData !== '' || diedEarly) classify(diedEarly)
          })
      }

      // Saves a scan's result and announces it when it changed. A failure is logged
      async function record(
        wallpaperId: WallpaperKey,
        status: CompatibilityStatus,
        errors: string[],
      ): Promise<void> {
        try {
          if (await run(recordScan(wallpaperId, status, errors, Date.now()))) {
            invalidation.emit('wallpaper.getCompatibilityMap')
          }
        } catch (error) {
          console.error(`Recording the compatibility of ${wallpaperId} failed:`, error)
        }
      }

      /** Saves the user's mark on a wallpaper. A scan never replaces it. */
      async function setCompatibility(
        wallpaperId: WallpaperKey,
        status: CompatibilityStatus,
      ): Promise<void> {
        await run(markCompatibility(wallpaperId, status, Date.now()))
      }

      /** Each tested wallpaper's status by wallpaper id. Empty, and logged, when the database cannot be read. */
      async function getCompatibilityMap(): Promise<Record<string, CompatibilityStatus>> {
        const results = await getScanReport().catch((error: unknown) => {
          console.error('Reading compatibility results failed:', error)
          return []
        })
        return Object.fromEntries(results.map((result) => [result.wallpaperId, result.status]))
      }

      /** Every result, from scans and the user, most recently tested first. */
      function getScanReport(): Promise<CompatibilityResult[]> {
        return run(compatibilityResults)
      }

      function getScanProgress(): ScanProgress {
        return { ...scanProgress }
      }

      function abortScan(): void {
        scanProgress.aborted = true
      }

      /**
       * Probe every wallpaper without a compatibility mark, three at a time, and
       * record what each probe saw. `probe` is the Wallpaper Engine renderer's,
       * handed in by the caller because that renderer imports this service.
       */
      async function scanAll(
        wallpapers: Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'>[],
        probe: (wallpaperPath: string) => Promise<ProbeResult | undefined>,
      ): Promise<{ total: number; scanned: number }> {
        if (scanProgress.running) {
          return { total: scanProgress.total, scanned: scanProgress.scanned }
        }

        const backendInstalled = await hostCommandExists(WALLPAPER_ENGINE_BACKEND.command)
        if (!backendInstalled) {
          return { total: 0, scanned: 0 }
        }

        const tested = await getCompatibilityMap()
        const toScan = wallpapers.filter((w) => !tested[wallpaperKey(w.provider, w.id)])

        scanProgress = {
          running: true,
          current: '',
          total: toScan.length,
          scanned: 0,
          aborted: false,
        }

        const concurrency = 3
        let index = 0

        const scanOne = async (wallpaper: (typeof wallpapers)[number]): Promise<void> => {
          if (scanProgress.aborted) return

          scanProgress.current = wallpaper.title
          const result = await probe(wallpaper.path)
          // The app is quitting, so the probe was killed rather than failed
          if (!result) return

          const { status, errors } = parseStderrToStatus(result.stderr, result.exitedEarly)
          await record(wallpaperKey(wallpaper.provider, wallpaper.id), status, errors)
          scanProgress.scanned++
        }

        const runBatch = async () => {
          while (index < toScan.length && !scanProgress.aborted) {
            const batch = toScan.slice(index, index + concurrency)
            index += concurrency
            await Promise.all(batch.map(scanOne))
          }
        }

        await runBatch()

        const result = { total: scanProgress.total, scanned: scanProgress.scanned }
        scanProgress = { ...DEFAULT_SCAN_PROGRESS }
        return result
      }

      return CompatibilityService.of({
        parseStderrToStatus,
        monitorProcess,
        setCompatibility: (wallpaperId, status) =>
          fromPromise(() => setCompatibility(wallpaperId, status)),
        getCompatibilityMap: Effect.promise(getCompatibilityMap),
        getScanReport: fromPromise(getScanReport),
        getScanProgress,
        abortScan,
        scanAll: (wallpapers, probe) => Effect.promise(() => scanAll(wallpapers, probe)),
      })
    }),
  )
}
