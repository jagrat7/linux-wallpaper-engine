import type { ChildProcess } from 'node:child_process'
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
  BROKEN_PATTERNS,
  MINOR_PATTERNS,
  COMPAT_IGNORE_PATTERNS,
} from '@wallpaperx/contracts/compatibility'
import { databaseService } from './database/database'
import { invalidationService } from './invalidation'
import {
  compatibilityResults,
  isUntested,
  markCompatibility,
  recordScan,
} from './compatibility.sql'

/**
 * How each wallpaper runs on this machine: what a probe or a running backend
 * wrote, or the user's own mark, saved in the `compatibility` table by
 * wallpaper id (docs/adr/0005-sqlite-through-effect-sql.md). A scan never
 * replaces the user's mark.
 */
class CompatibilityService {
  private static instance: CompatibilityService | null = null
  private scanProgress: ScanProgress = { ...DEFAULT_SCAN_PROGRESS }

  static getInstance(): CompatibilityService {
    if (!CompatibilityService.instance) {
      CompatibilityService.instance = new CompatibilityService()
    }
    return CompatibilityService.instance
  }

  parseStderrToStatus(
    stderr: string,
    processExitedEarly: boolean,
  ): { status: CompatibilityStatus; errors: string[] } {
    const errors: string[] = []
    const lines = stderr.split('\n').filter((l) => {
      const trimmed = l.trim()
      if (!trimmed) return false
      // Skip known harmless messages (e.g. Wayland GLFW warnings)
      if (COMPAT_IGNORE_PATTERNS.some((p) => p.test(trimmed))) return false
      return true
    })

    for (const line of lines) {
      if (BROKEN_PATTERNS.some((p) => p.test(line))) {
        errors.push(line.trim())
        return { status: 'broken', errors }
      }
    }

    if (processExitedEarly) {
      return {
        status: 'broken',
        errors: errors.length > 0 ? errors : ['Process exited unexpectedly'],
      }
    }

    for (const line of lines) {
      if (MINOR_PATTERNS.some((p) => p.test(line))) {
        errors.push(line.trim())
      }
    }

    if (errors.length > 0) {
      return { status: 'minor', errors }
    }

    return { status: 'perfect', errors: [] }
  }

  /**
   * Watches a backend showing wallpaper `wallpaperId` and records what
   * its output says, unless the wallpaper already has a result. Output is kept
   * while that is being checked; a wallpaper with a result is let go then, so
   * its output is not kept. Never throws: a database error is logged.
   */
  monitorProcess(proc: ChildProcess, wallpaperId: WallpaperKey): void {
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
      const { status, errors } = this.parseStderrToStatus(stderrData, exitedEarly)
      void this.record(wallpaperId, status, errors)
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

    void databaseService
      .run(isUntested(wallpaperId))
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
  private async record(
    wallpaperId: WallpaperKey,
    status: CompatibilityStatus,
    errors: string[],
  ): Promise<void> {
    try {
      if (await databaseService.run(recordScan(wallpaperId, status, errors, Date.now()))) {
        invalidationService.emit('wallpaper.getCompatibilityMap')
      }
    } catch (error) {
      console.error(`Recording the compatibility of ${wallpaperId} failed:`, error)
    }
  }

  /** Saves the user's mark on a wallpaper. A scan never replaces it. */
  async setCompatibility(wallpaperId: WallpaperKey, status: CompatibilityStatus): Promise<void> {
    await databaseService.run(markCompatibility(wallpaperId, status, Date.now()))
  }

  /** Each tested wallpaper's status by wallpaper id. Empty, and logged, when the database cannot be read. */
  async getCompatibilityMap(): Promise<Record<string, CompatibilityStatus>> {
    const results = await this.getScanReport().catch((error: unknown) => {
      console.error('Reading compatibility results failed:', error)
      return []
    })
    return Object.fromEntries(results.map((result) => [result.wallpaperId, result.status]))
  }

  /** Every result, from scans and the user, most recently tested first. */
  getScanReport(): Promise<CompatibilityResult[]> {
    return databaseService.run(compatibilityResults)
  }

  getScanProgress(): ScanProgress {
    return { ...this.scanProgress }
  }

  abortScan(): void {
    this.scanProgress.aborted = true
  }

  /**
   * Probe every wallpaper without a compatibility mark, three at a time, and
   * record what each probe saw. `probe` is the Wallpaper Engine renderer's,
   * handed in by the caller because that renderer imports this service.
   */
  async scanAll(
    wallpapers: Pick<Wallpaper, 'id' | 'provider' | 'title' | 'path'>[],
    probe: (wallpaperPath: string) => Promise<ProbeResult | undefined>,
  ): Promise<{ total: number; scanned: number }> {
    if (this.scanProgress.running) {
      return { total: this.scanProgress.total, scanned: this.scanProgress.scanned }
    }

    const backendInstalled = await hostCommandExists(WALLPAPER_ENGINE_BACKEND.command)
    if (!backendInstalled) {
      return { total: 0, scanned: 0 }
    }

    const tested = await this.getCompatibilityMap()
    const toScan = wallpapers.filter((w) => !tested[wallpaperKey(w.provider, w.id)])

    this.scanProgress = {
      running: true,
      current: '',
      total: toScan.length,
      scanned: 0,
      aborted: false,
    }

    const concurrency = 3
    let index = 0

    const scanOne = async (wallpaper: (typeof wallpapers)[number]): Promise<void> => {
      if (this.scanProgress.aborted) return

      this.scanProgress.current = wallpaper.title
      const result = await probe(wallpaper.path)
      // The app is quitting, so the probe was killed rather than failed
      if (!result) return

      const { status, errors } = this.parseStderrToStatus(result.stderr, result.exitedEarly)
      await this.record(wallpaperKey(wallpaper.provider, wallpaper.id), status, errors)
      this.scanProgress.scanned++
    }

    const runBatch = async () => {
      while (index < toScan.length && !this.scanProgress.aborted) {
        const batch = toScan.slice(index, index + concurrency)
        index += concurrency
        await Promise.all(batch.map(scanOne))
      }
    }

    await runBatch()

    const result = { total: this.scanProgress.total, scanned: this.scanProgress.scanned }
    this.scanProgress = { ...DEFAULT_SCAN_PROGRESS }
    return result
  }
}

export const compatibilityService = CompatibilityService.getInstance()
