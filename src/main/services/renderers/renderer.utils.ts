import type { ChildProcess, StdioOptions } from 'node:child_process'
import type { DebugInfo } from '../../../shared/contracts/wallpaper'
import { settingsService } from '../settings'
import { hostExecFileAsync, hostSpawn } from '../../utils/host'

// ── Process helpers shared by every process-based renderer ─────────────────

// How long a killed backend gets to let go of its screen before a new one starts there
export const REPLACE_GRACE_MS = 100

// How long a backend may take to die before it counts as started, for the early-exit check
const EARLY_EXIT_GRACE_MS = 100

// How long `waitForExit` waits for a SIGKILLed process
const EXIT_TIMEOUT_MS = 2000

/**
 * Freeze or resume a backend. Signals the handle when there is one; otherwise
 * (a restored screen) signals the backend by `pattern`. Never falls back to the
 * bare executable name, which would hit every backend on the machine.
 */
export const signalBackend = async (
  signal: 'SIGSTOP' | 'SIGCONT',
  proc: ChildProcess | undefined,
  pattern: string | null,
): Promise<boolean> => {
  if (proc) {
    try {
      return proc.kill(signal)
    } catch {
      return false
    }
  }
  if (!pattern) return false
  const flag = signal === 'SIGSTOP' ? '-STOP' : '-CONT'
  try {
    await hostExecFileAsync('pkill', [flag, '-f', pattern])
    return true
  } catch {
    return false
  }
}

/**
 * Kill, by command line, backends this app has no handle for, such as ones a
 * crashed run left behind. A pattern that matches nothing is fine. Returns
 * whether any pattern matched.
 */
export const killMatching = async (patterns: string[]): Promise<boolean> => {
  let matched = false
  for (const pattern of patterns) {
    // pkill exits 1 when nothing matched
    const killed = await hostExecFileAsync('pkill', ['-9', '-f', pattern]).then(
      () => true,
      () => false,
    )
    matched ||= killed
  }
  return matched
}

/** Whether `proc` dies within a short grace period, as a backend that cannot show its wallpaper does. */
export const exitedEarly = (
  proc: ChildProcess,
  graceMs = EARLY_EXIT_GRACE_MS,
): Promise<boolean> => {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      proc.off('exit', onExit)
      proc.off('error', onError)
      resolve(false)
    }, graceMs)
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      clearTimeout(timer)
      proc.off('error', onError)
      console.warn(`[renderer] backend exited early (code=${code}, signal=${signal ?? 'none'})`)
      resolve(true)
    }
    // A backend that could not be started at all reports an error and may never exit
    const onError = (error: Error) => {
      if (proc.pid !== undefined) return
      clearTimeout(timer)
      proc.off('exit', onExit)
      console.warn(`[renderer] backend failed to start: ${error.message}`)
      resolve(true)
    }
    proc.once('exit', onExit)
    proc.on('error', onError)
  })
}

/**
 * Resolves once `proc` has exited, or after `timeoutMs` if it never does. The
 * bound is deliberate: SIGKILL cannot be ignored, but a process stuck in the
 * kernel can outlive it, and a caller must not hang on it.
 */
export const waitForExit = (proc: ChildProcess, timeoutMs = EXIT_TIMEOUT_MS): Promise<void> => {
  if (proc.exitCode !== null || proc.signalCode !== null) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer)
      proc.off('exit', done)
      resolve()
    }
    const timer = setTimeout(done, timeoutMs)
    proc.once('exit', done)
  })
}

/**
 * Every process one process-based renderer started. Starts them detached,
 * freezes and resumes them, and kills them one at a time or all at once. A
 * renderer keeps one of these and empties it in its `shutdown()`.
 */
export class BackendProcesses {
  // Still running, including ones killed but not yet exited
  private live = new Set<ChildProcess>()
  // Held with SIGSTOP
  private frozen = new WeakSet<ChildProcess>()
  // Killed through `kill` or `killAll`, so their exit is not their own doing
  private killed = new WeakSet<ChildProcess>()

  constructor(private readonly command: string) {}

  /**
   * Start `command` detached, so it outlives nothing it should not. `onExit`
   * runs once when it ends, with `killed` true when this helper killed it. A
   * process that could not start at all ends the same way.
   */
  spawn(
    args: string[],
    options: { stdio: StdioOptions; onExit?: (exit: { killed: boolean }) => void },
  ): ChildProcess {
    const proc = hostSpawn(this.command, args, { detached: true, stdio: options.stdio })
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
  async signal(
    signal: 'SIGSTOP' | 'SIGCONT',
    proc: ChildProcess | undefined,
    pattern: string | null = null,
  ): Promise<boolean> {
    const delivered = await signalBackend(signal, proc, pattern)
    if (delivered && proc) {
      if (signal === 'SIGSTOP') this.frozen.add(proc)
      else this.frozen.delete(proc)
    }
    return delivered
  }

  /** Whether `proc` is held with SIGSTOP. */
  isFrozen(proc: ChildProcess): boolean {
    return this.frozen.has(proc)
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

const debugEntries = new Map<string, DebugInfo>()

/**
 * The debug log every renderer writes to. One entry per screen; a new run
 * replaces it. Shared state, so every renderer's output lands in one place and
 * Clear in the UI works whichever renderer drew the screen.
 */
export const debugLog = {
  /**
   * Begin a run's entry, in debug mode only. Returns the function that adds a
   * line, or nothing outside debug mode, so a renderer can skip piping output.
   */
  open(screen: string, command: string): ((line: string) => void) | undefined {
    if (!settingsService.getSetting('debugMode')) return undefined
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
