import type { EventEmitter } from 'node:events'
import type { Readable } from 'node:stream'
import { Array as Arr, Clock, Context, Effect, Fiber, FiberSet, Layer } from 'effect'
import { hostCommandExists } from '../utils/host'
import type { ProbeResult } from '@wallpaperx/contracts/renderer'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { WALLPAPER_ENGINE_BACKEND, type WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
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
 * What the check reads of a backend: its stderr and how it ended. A process, or
 * the part of a shared one's output that belongs to a wallpaper.
 */
export interface BackendOutput {
  stderr: Readable | null
  on: EventEmitter['on']
  off: EventEmitter['off']
}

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
    monitorProcess(proc: BackendOutput, wallpaperId: WallpaperKey): void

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
     * handed in by the caller because that renderer uses this service. The scan
     * runs in the layer's scope, so it goes on when the caller stops waiting.
     */
    scanAll(
      wallpapers: Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'>[],
      probe: (wallpaperPath: string) => Effect.Effect<ProbeResult | undefined>,
    ): Effect.Effect<{ total: number; scanned: number }>
  }
>()('wallpaperx/CompatibilityService') {
  static readonly layer = Layer.effect(
    CompatibilityService,
    Effect.gen(function* () {
      const database = yield* DatabaseService
      const invalidation = yield* InvalidationService
      // Where scans run, so one goes on when its caller stops waiting
      const scope = yield* Effect.scope
      // For `monitorProcess`, which answers at once and records from the backend's events
      const runFork = yield* FiberSet.makeRuntime()

      let scanProgress: ScanProgress = { ...DEFAULT_SCAN_PROGRESS }

      // Saves a scan's result and announces it when it changed. A failure is logged
      const record = (wallpaperId: WallpaperKey, status: CompatibilityStatus, errors: string[]) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          if (yield* database.run(recordScan(wallpaperId, status, errors, now))) {
            invalidation.emit('wallpaper.getCompatibilityMap')
          }
        }).pipe(
          Effect.catch((error) =>
            Effect.logError(`Recording the compatibility of ${wallpaperId} failed:`, error),
          ),
        )

      /**
       * Watches a backend showing wallpaper `wallpaperId` and records what
       * its output says, unless the wallpaper already has a result. Output is kept
       * while that is being checked; a wallpaper with a result is let go then, so
       * its output is not kept. Never throws: a database error is logged.
       */
      function monitorProcess(proc: BackendOutput, wallpaperId: WallpaperKey): void {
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
          runFork(record(wallpaperId, status, errors))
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

        runFork(
          database.run(isUntested(wallpaperId)).pipe(
            Effect.catch((error) =>
              Effect.as(
                Effect.logError(`Checking the compatibility of ${wallpaperId} failed:`, error),
                false,
              ),
            ),
            Effect.flatMap((untested) =>
              Effect.sync(() => {
                recording = untested
                if (!untested) {
                  stderrData = ''
                  proc.stderr?.off('data', onData)
                  proc.off('exit', onExit)
                  proc.off('error', onError)
                  return
                }
                if (stderrData !== '' || diedEarly) classify(diedEarly)
              }),
            ),
          ),
        )
      }

      const getScanReport: Effect.Effect<CompatibilityResult[], Error> =
        database.run(compatibilityResults)

      const getCompatibilityMap = getScanReport.pipe(
        Effect.catch((error) =>
          Effect.as(Effect.logError('Reading compatibility results failed:', error), []),
        ),
        Effect.map((results) =>
          Object.fromEntries(results.map((result) => [result.wallpaperId, result.status])),
        ),
      )

      const scanAll = (
        wallpapers: Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'>[],
        probe: (wallpaperPath: string) => Effect.Effect<ProbeResult | undefined>,
      ) =>
        Effect.gen(function* () {
          if (scanProgress.running) {
            return { total: scanProgress.total, scanned: scanProgress.scanned }
          }

          const backendInstalled = yield* Effect.promise(() =>
            hostCommandExists(WALLPAPER_ENGINE_BACKEND.command),
          )
          if (!backendInstalled) return { total: 0, scanned: 0 }

          const tested = yield* getCompatibilityMap
          const toScan = wallpapers.filter((w) => !tested[wallpaperKey(w.provider, w.id)])

          scanProgress = {
            running: true,
            current: '',
            total: toScan.length,
            scanned: 0,
            aborted: false,
          }

          const scanOne = (wallpaper: (typeof wallpapers)[number]) =>
            Effect.gen(function* () {
              if (scanProgress.aborted) return
              scanProgress.current = wallpaper.title
              const result = yield* probe(wallpaper.path)
              // The app is quitting, so the probe was killed rather than failed
              if (!result) return
              const { status, errors } = parseStderrToStatus(result.stderr, result.exitedEarly)
              yield* record(wallpaperKey(wallpaper.provider, wallpaper.id), status, errors)
              scanProgress.scanned++
            })

          // Three at a time, each three after the three before
          for (const batch of Arr.chunksOf(toScan, 3)) {
            if (scanProgress.aborted) break
            yield* Effect.forEach(batch, scanOne, { concurrency: 'unbounded', discard: true })
          }

          const result = { total: scanProgress.total, scanned: scanProgress.scanned }
          scanProgress = { ...DEFAULT_SCAN_PROGRESS }
          return result
        }).pipe(Effect.forkIn(scope), Effect.flatMap(Fiber.join))

      return CompatibilityService.of({
        parseStderrToStatus,
        monitorProcess,
        setCompatibility: (wallpaperId, status) =>
          Effect.flatMap(Clock.currentTimeMillis, (now) =>
            database.run(markCompatibility(wallpaperId, status, now)),
          ),
        getCompatibilityMap,
        getScanReport,
        getScanProgress: () => ({ ...scanProgress }),
        abortScan: () => {
          scanProgress.aborted = true
        },
        scanAll,
      })
    }),
  )
}
