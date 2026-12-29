import type { ChildProcess, StdioOptions } from 'node:child_process'
import { ENGINE } from '@wallpaperx/contracts/engine'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { StartFailed } from '@wallpaperx/contracts/renderer'
import {
  applyOverridesToSettings,
  type DebugInfo,
  type ScreenItem,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
import { Cause, Effect } from 'effect'
import type { SettingsService } from '../settings'
import { fileExists, hostExecFileAsync, hostSpawn } from '../../utils/host'
import type { RendererDeps } from './renderer.types'

// ── Processes ──────────────────────────────────────────────────────────────

// How long a killed backend gets to let go of its screen before a new one starts there
export const REPLACE_GRACE_MS = 100

// How long a backend may take to die before it counts as started, for the early-exit check
const EARLY_EXIT_GRACE_MS = 100

// How long `waitForExit` waits for a SIGKILLed process
const EXIT_TIMEOUT_MS = 2000

/** What a start answers once the app is quitting. */
export const QUITTING_MESSAGE = 'The app is quitting'

/** The failed start once the app is quitting: `shutdown` could no longer kill what it would spawn. */
export const quitting = (): StartFailed => new StartFailed({ message: QUITTING_MESSAGE })

/** Freeze or resume a backend through its handle. False if it could not be reached. */
export const signalBackend = (signal: 'SIGSTOP' | 'SIGCONT', proc: ChildProcess): boolean => {
  try {
    return proc.kill(signal)
  } catch {
    return false
  }
}

/**
 * Kill, by command line, backends this app has no handle for, such as ones a
 * crashed run left behind. A pattern that matches nothing is fine. Succeeds
 * with whether any pattern matched.
 */
export const killMatching = (patterns: string[]): Effect.Effect<boolean> =>
  Effect.forEach(patterns, (pattern) =>
    // pkill exits 1 when nothing matched
    Effect.promise(() =>
      hostExecFileAsync('pkill', ['-9', '-f', pattern]).then(
        () => true,
        () => false,
      ),
    ),
  ).pipe(Effect.map((killed) => killed.some(Boolean)))

const hasExited = (proc: ChildProcess): boolean =>
  proc.exitCode !== null || proc.signalCode !== null

/** Whether `proc` dies within a short grace period, as a backend that cannot show its wallpaper does. */
export const exitedEarly = (
  proc: ChildProcess,
  graceMs = EARLY_EXIT_GRACE_MS,
): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    if (hasExited(proc)) return resume(Effect.succeed(true))
    const stopListening = () => {
      proc.off('exit', onExit)
      proc.off('error', onError)
    }
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      stopListening()
      resume(
        Effect.logWarning(
          `[renderer] backend exited early (code=${code}, signal=${signal ?? 'none'})`,
        ).pipe(Effect.as(true)),
      )
    }
    // A backend that could not be started at all reports an error and may never exit
    const onError = (error: Error) => {
      if (proc.pid !== undefined) return
      stopListening()
      resume(
        Effect.logWarning(`[renderer] backend failed to start: ${error.message}`).pipe(
          Effect.as(true),
        ),
      )
    }
    proc.once('exit', onExit)
    proc.on('error', onError)
    return Effect.sync(stopListening)
  }).pipe(Effect.timeoutOrElse({ duration: graceMs, orElse: () => Effect.succeed(false) }))

/**
 * Ends once `proc` has exited, or after `timeoutMs` if it never does. The
 * bound is deliberate: SIGKILL cannot be ignored, but a process stuck in the
 * kernel can outlive it, and a caller must not hang on it.
 */
export const waitForExit = (proc: ChildProcess, timeoutMs = EXIT_TIMEOUT_MS): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    if (hasExited(proc)) return resume(Effect.void)
    const done = () => resume(Effect.void)
    proc.once('exit', done)
    return Effect.sync(() => proc.off('exit', done))
  }).pipe(Effect.timeoutOption(timeoutMs), Effect.asVoid)

/**
 * Every engine process its owner started. Starts them detached, freezes and
 * resumes them, and kills them one at a time or all at once, as on quit.
 */
export class BackendProcesses {
  // Still running, including ones killed but not yet exited
  private live = new Set<ChildProcess>()
  // Held with SIGSTOP
  private frozen = new WeakSet<ChildProcess>()
  // Killed through `kill` or `killAll`, so their exit is not their own doing
  private killed = new WeakSet<ChildProcess>()

  /**
   * Start the engine detached, so it outlives nothing it should not. `onExit`
   * runs once when it ends, with `killed` true when this helper killed it. A
   * process that could not start at all ends the same way.
   */
  spawn(
    args: string[],
    options: {
      stdio: StdioOptions
      /** The environment it runs with; this process's own when left out. */
      env?: NodeJS.ProcessEnv
      onExit?: (exit: { killed: boolean }) => void
    },
  ): ChildProcess {
    const proc = hostSpawn(ENGINE.command, args, {
      detached: true,
      stdio: options.stdio,
      ...(options.env && { env: options.env }),
    })
    // Quit kills backends explicitly, so the event loop never has to wait on them
    proc.unref()
    this.live.add(proc)

    let ended = false
    const end = () => {
      if (ended) return
      ended = true
      this.live.delete(proc)
      options.onExit?.({ killed: this.killed.has(proc) })
    }
    proc.once('exit', end)
    // Without a listener a failed spawn would throw. Only a process that never
    // started ends here; a running one still reports through 'exit'
    proc.on('error', () => {
      if (proc.pid === undefined) end()
    })
    return proc
  }

  /**
   * Freeze (SIGSTOP) or resume (SIGCONT) a backend, as `signalBackend` does.
   * Remembers which handles are frozen, so `kill` can resume them first.
   */
  signal(signal: 'SIGSTOP' | 'SIGCONT', proc: ChildProcess): Effect.Effect<boolean> {
    return Effect.sync(() => {
      const delivered = signalBackend(signal, proc)
      if (delivered) {
        if (signal === 'SIGSTOP') this.frozen.add(proc)
        else this.frozen.delete(proc)
      }
      return delivered
    })
  }

  /** SIGKILL one process. Its `onExit` reports `killed`. */
  kill(proc: ChildProcess): void {
    this.killed.add(proc)
    try {
      // A frozen process holds SIGTERM until it is resumed
      if (this.frozen.has(proc)) proc.kill('SIGCONT')
      proc.kill('SIGKILL')
    } catch {
      /* already dead */
    }
  }

  /** `kill`, then wait for it to exit (`waitForExit`). */
  stop(proc: ChildProcess): Effect.Effect<void> {
    return Effect.suspend(() => {
      this.kill(proc)
      return waitForExit(proc)
    })
  }

  /** SIGKILL every process still running. Synchronous, for app quit. */
  killAll(): void {
    for (const proc of this.live) this.kill(proc)
    this.live.clear()
  }
}

/**
 * Add each line `proc` writes to the debug log, when there is one. Always
 * reads stderr, even with no listener, so a chatty backend never blocks on a
 * full pipe.
 */
export const pipeOutput = (proc: ChildProcess, addLine?: (line: string) => void): void => {
  if (addLine) {
    const append = (stream: string) => (chunk: Buffer) => {
      for (const line of chunk.toString().split('\n')) {
        if (line.trim()) addLine(`[${stream}] ${line}`)
      }
    }
    proc.stdout?.on('data', append('stdout'))
    proc.stderr?.on('data', append('stderr'))
    proc.once('exit', (code, signal) => {
      addLine(`[process] Exited with code ${code}${signal ? ` (signal: ${signal})` : ''}`)
    })
  }
  proc.stdout?.resume()
  proc.stderr?.resume()
}

// ── Debug log ──────────────────────────────────────────────────────────────

/**
 * The engine's command and output per screen, kept while `settings` has debug mode
 * on. A new run replaces a screen's entry.
 */
export const makeDebugLog = (settings: SettingsService['Service']) => {
  const debugEntries = new Map<string, DebugInfo>()
  return {
    /**
     * Begin a run's entry, in debug mode only. Returns the function that adds a
     * line, or nothing outside debug mode, so the caller can skip piping output.
     */
    open(screen: string, command: string): ((line: string) => void) | undefined {
      if (!settings.getSetting('debugMode')) return undefined
      const logs: string[] = []
      debugEntries.set(screen, { command, logs })
      return (line) => {
        logs.push(line)
      }
    },

    read(screen: string): DebugInfo | undefined {
      return debugEntries.get(screen)
    },

    clear(screen: string): void {
      debugEntries.delete(screen)
    },
  }
}

// ── What a start shows: the wallpaper's path and overrides ─────────────────

/**
 * `effect`, or `fallback` once it fails or dies, logged with `message`: for a
 * read a start can do without. An interruption still interrupts.
 */
const orLogged =
  <B>(message: string, fallback: B) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, never, R> =>
    effect.pipe(
      Effect.catchCause((cause) =>
        Effect.logError(message, Cause.squash(cause)).pipe(Effect.as(fallback)),
      ),
    )

/**
 * The path the library saved for `wallpaperId`: a project's folder, or an
 * image's file. Null when it has none or cannot be read.
 */
export const savedPathOf = (
  deps: Pick<RendererDeps, 'provider'>,
  wallpaperId: WallpaperKey,
): Effect.Effect<string | null> =>
  deps.provider.findWallpapers([wallpaperId]).pipe(
    Effect.map((saved) => saved[0]?.folder ?? null),
    orLogged(`Finding the path of ${wallpaperId} failed:`, null),
  )

/**
 * The path wallpaper `wallpaperId` starts from. When the library has none for
 * it, or the saved one is gone, as when the library moved while the app was
 * closed or on the first launch after an import, the library is scanned first.
 * Null when it still has none.
 */
export const wallpaperPathOf = Effect.fnUntraced(function* (
  deps: Pick<RendererDeps, 'provider'>,
  wallpaperId: WallpaperKey,
) {
  const saved = yield* savedPathOf(deps, wallpaperId)
  if (saved !== null && (yield* fileExists(saved))) return saved
  // Answers from the scans when the database cannot be read, so a wallpaper still shows then
  const library = yield* deps.provider
    .readLibrary({ settled: true })
    .pipe(orLogged(`Scanning the library for ${wallpaperId} failed:`, []))
  const scanned = library.find(({ provider, id }) => wallpaperKey(provider, id) === wallpaperId)
  return scanned?.path ?? saved
})

/** The user's overrides of wallpaper `wallpaperId`. None when they cannot be read, so the wallpaper still shows. */
export const overridesOf = (
  deps: Pick<RendererDeps, 'provider'>,
  wallpaperId: WallpaperKey,
): Effect.Effect<WallpaperOverrides> =>
  deps.provider
    .readOverrides(wallpaperId)
    .pipe(orLogged(`Reading the overrides of ${wallpaperId} failed, showing it without:`, {}))

/**
 * The settings `item` starts with as they are now: its playlist's overrides over
 * the user's settings. The wallpaper's own overrides still win over both.
 */
export const settingsFor = Effect.fnUntraced(function* (
  deps: Pick<RendererDeps, 'playlist' | 'settings'>,
  item: ScreenItem,
) {
  const settings = yield* deps.settings.loadSettings
  if (!item.playlistId) return settings
  const playlist = yield* deps.playlist.getPlaylist({ id: item.playlistId })
  return applyOverridesToSettings(settings, playlist?.settings.overrides)
})
