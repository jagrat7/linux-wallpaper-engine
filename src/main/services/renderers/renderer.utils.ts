import type { ChildProcess, StdioOptions } from 'node:child_process'
import * as path from 'node:path'
import type { Backend, BackendState } from '@wallpaperx/contracts/provider'
import type { DebugInfo } from '@wallpaperx/contracts/wallpaper'
import { backendService } from '../backends/backend'
import { settingsService } from '../settings'
import { hostExecFileAsync, hostSpawn } from '../../utils/host'
import type {
  ProcessEntry,
  StartResult,
  WallpaperTool,
  WallpaperToolCommand,
} from './renderer.types'

// ── Process helpers shared by every process-based renderer ─────────────────

// How long a killed backend gets to let go of its screen before a new one starts there
export const REPLACE_GRACE_MS = 100

// How long a backend may take to die before it counts as started, for the early-exit check
const EARLY_EXIT_GRACE_MS = 100

// How long `waitForExit` waits for a SIGKILLed process
const EXIT_TIMEOUT_MS = 2000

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
  async signal(signal: 'SIGSTOP' | 'SIGCONT', proc: ChildProcess): Promise<boolean> {
    const delivered = signalBackend(signal, proc)
    if (delivered) {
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

// ── The programs a user already has ────────────────────────────────────────

/** What a start answers when `backend` is not on PATH. For Wallpaper Engine it is `BACKEND_NOT_INSTALLED_ERROR_MESSAGE`. */
export const backendMissingMessage = (backend: Backend): string =>
  `${backend.label} is not installed or is not available on PATH`

/**
 * The failed start for a backend in `state` that a renderer must not run:
 * `missing-backend` when it is not on PATH, `unusable-backend` with the reason
 * when it is a version the app cannot drive. Undefined when it can run. A
 * broken backend is still run, so the start reports what the program says.
 */
export const backendRefusal = (
  backend: Backend,
  state: BackendState | undefined,
): StartResult | undefined => {
  if (!state?.installed) {
    return { ok: false, reason: 'missing-backend', message: backendMissingMessage(backend) }
  }
  if (state.unusable) return { ok: false, reason: 'unusable-backend', message: state.unusable }
  return undefined
}

/**
 * Where `backend` stands, from the backend service, and the failed start when
 * a renderer must not run it (`backendRefusal`). The first thing a `start`
 * does. The service trusts its lookups for a few seconds and runs the help
 * only once per file, so this is cheap at every start.
 */
export const checkBackend = async (
  backend: Backend,
): Promise<{ state: BackendState | undefined; refusal: StartResult | undefined }> => {
  const state = (await backendService.query([backend])).get(backend.command)
  return { state, refusal: backendRefusal(backend, state) }
}

/** The programs that draw the desktop background, found by the name they run as. */
export const WALLPAPER_TOOL_COMMANDS = [
  'swaybg',
  'hyprpaper',
  'swww-daemon',
  'awww-daemon',
  'mpvpaper',
] as const satisfies readonly WallpaperToolCommand[]

// The image Omarchy 3 starts its swaybg with: `swaybg -i ~/.config/omarchy/current/background -m fill`.
// Omarchy 4 keeps it in ~/.local/state/omarchy/current/background
const OMARCHY_BACKGROUND = /\/omarchy\/current\/background(\s|$)/
// Omarchy 4 draws the background itself, from its Quickshell shell: `quickshell -n -p /usr/share/omarchy/shell`
const OMARCHY_SHELL = /(^|\s)(-p|--path)[\s=]\S*\/omarchy\/shell\/?(\s|$)/

/** Reads `ps -o pid=,ppid=,args=` output. Lines it cannot read are skipped. */
export const parseProcessList = (stdout: string): ProcessEntry[] =>
  stdout.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line)
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), args: match[3].trim() }] : []
  })

// Whether `pid` is `ancestor` or runs under it
const descendsFrom = (
  pid: number,
  ancestor: number,
  parents: ReadonlyMap<number, number>,
): boolean => {
  const seen = new Set<number>()
  for (let current: number | undefined = pid; current && !seen.has(current);) {
    if (current === ancestor) return true
    seen.add(current)
    current = parents.get(current)
  }
  return false
}

// The tool a process is, from its command line, or undefined when it draws no background
const toolOf = (entry: ProcessEntry): Omit<WallpaperTool, 'pid'> | undefined => {
  const program = path.basename(entry.args.split(/\s/, 1)[0] ?? '')
  if ((program === 'quickshell' || program === 'qs') && OMARCHY_SHELL.test(entry.args)) {
    return { command: 'omarchy-shell', owner: 'omarchy', label: "Omarchy's background" }
  }
  const command = WALLPAPER_TOOL_COMMANDS.find((name) => name === program)
  if (!command) return undefined
  return command === 'swaybg' && OMARCHY_BACKGROUND.test(entry.args)
    ? { command, owner: 'omarchy', label: "Omarchy's swaybg" }
    : { command, label: command }
}

/**
 * The programs in `processes` that draw the desktop background and that the
 * app did not start: not process `self` nor anything under it. One that a
 * crashed run of the app left behind is listed too, until the supervisor
 * clears it. Omarchy's own background is named as such.
 */
export const findWallpaperTools = (
  processes: readonly ProcessEntry[],
  self: number,
): WallpaperTool[] => {
  const parents = new Map(processes.map((entry) => [entry.pid, entry.ppid]))
  return processes.flatMap((entry) => {
    const tool = toolOf(entry)
    if (!tool || descendsFrom(entry.pid, self, parents)) return []
    return [{ pid: entry.pid, ...tool }]
  })
}

/**
 * The warning a renderer option shows while `tools` run, or undefined when
 * none does. Each tool is named once, however many processes it runs.
 */
export const wallpaperToolsWarning = (tools: readonly WallpaperTool[]): string | undefined => {
  const labels = [...new Set(tools.map((tool) => tool.label))]
  if (labels.length === 0) return undefined
  const names =
    labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}`
  const one = labels.length === 1
  return `${names} ${one ? 'is' : 'are'} also drawing the desktop background, so ${one ? 'it' : 'they'} may cover the app's wallpaper or show through it. The app leaves ${one ? 'it' : 'them'} running.`
}

/**
 * The background programs running now that the app did not start
 * (`findWallpaperTools`), read from `ps`. Empty when `ps` cannot be run. Reads
 * only: the app never stops them.
 */
export const runningWallpaperTools = async (self = process.pid): Promise<WallpaperTool[]> => {
  const listed = await hostExecFileAsync('ps', ['-e', '-ww', '-o', 'pid=,ppid=,args=']).then(
    ({ stdout }) => stdout,
    () => '',
  )
  return findWallpaperTools(parseProcessList(listed), self)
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
