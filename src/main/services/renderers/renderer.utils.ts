import type { ChildProcess, StdioOptions } from 'node:child_process'
import * as path from 'node:path'
import type { AppSettings } from '@wallpaperx/contracts/app'
import {
  KIND_RENDERERS,
  RENDERER_BACKENDS,
  type Backend,
  type BackendState,
  type KindRenderers,
  type RendererId,
  type RendererOption,
  type WallpaperKey,
} from '@wallpaperx/contracts/provider'
import { MissingBackend, StartFailed, UnusableBackend } from '@wallpaperx/contracts/renderer'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  WALLPAPER_KINDS,
  applyOverridesToSettings,
  type DebugInfo,
  type ScreenItem,
  type WallpaperKind,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { Cause, Effect } from 'effect'
import type { BackendService } from '../backends/backend'
import type { SettingsService } from '../settings'
import { fileExists, hostCommandExists, hostExecFileAsync, hostSpawn } from '../../utils/host'
import { awwwNamespace } from './awww/awww.utils'
import type {
  ProcessEntry,
  RendererDeps,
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
    options: {
      stdio: StdioOptions
      /** The environment it runs with; this process's own when left out. */
      env?: NodeJS.ProcessEnv
      onExit?: (exit: { killed: boolean }) => void
    },
  ): ChildProcess {
    const proc = hostSpawn(this.command, args, {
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

// ── The programs a user already has ────────────────────────────────────────

/** What a start answers when `backend` is not on PATH. For Wallpaper Engine it is `BACKEND_NOT_INSTALLED_ERROR_MESSAGE`. */
export const backendMissingMessage = (backend: Backend): string =>
  `${backend.label} is not installed or is not available on PATH`

/**
 * The failed start for a backend in `state` that a renderer must not run:
 * `MissingBackend` when it is not on PATH, `UnusableBackend` with the reason
 * when it is a version the app cannot drive. Undefined when it can run. A
 * broken backend is still run, so the start reports what the program says.
 */
export const backendRefusal = (
  backend: Backend,
  state: BackendState | undefined,
): MissingBackend | UnusableBackend | undefined => {
  if (!state?.installed) return new MissingBackend({ message: backendMissingMessage(backend) })
  if (state.unusable) return new UnusableBackend({ message: state.unusable })
  return undefined
}

/**
 * Where `backend` stands, from the backend service, failing with its refusal
 * when a renderer must not run it (`backendRefusal`). The first thing a `start`
 * does. The service trusts its lookups for a few seconds and runs the help
 * only once per file, so this is cheap at every start.
 */
export const checkBackend = (
  deps: Pick<RendererDeps, 'backend'>,
  backend: Backend,
): Effect.Effect<BackendState | undefined, MissingBackend | UnusableBackend> =>
  deps.backend.query([backend]).pipe(
    Effect.flatMap((states) => {
      const state = states.get(backend.command)
      const refusal = backendRefusal(backend, state)
      return refusal ? Effect.fail(refusal) : Effect.succeed(state)
    }),
  )

/** Whether `command` is on PATH, found as `spawn` finds it. */
export const commandExists = (command: string): Effect.Effect<boolean> =>
  Effect.promise(() => hostCommandExists(command))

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

// The awww daemon the app runs, in its own namespace (`awww-daemon --namespace wallpaperx-<hash>`)
const isAppAwwwDaemon = (args: string): boolean =>
  new RegExp(`(^|\\s)(-n|--namespace)[\\s=]${awwwNamespace()}(\\s|$)`).test(args)

// The tool a process is, from its command line, or undefined when it draws no background
const toolOf = (entry: ProcessEntry): Omit<WallpaperTool, 'pid'> | undefined => {
  const program = path.basename(entry.args.split(/\s/, 1)[0] ?? '')
  if ((program === 'quickshell' || program === 'qs') && OMARCHY_SHELL.test(entry.args)) {
    return { command: 'omarchy-shell', owner: 'omarchy', label: "Omarchy's background" }
  }
  const command = WALLPAPER_TOOL_COMMANDS.find((name) => name === program)
  if (!command) return undefined
  // The app's own, even one a crashed run left: the awww renderer replaces it
  if (command === 'awww-daemon' && isAppAwwwDaemon(entry.args)) return undefined
  return command === 'swaybg' && OMARCHY_BACKGROUND.test(entry.args)
    ? { command, owner: 'omarchy', label: "Omarchy's swaybg" }
    : { command, label: command }
}

/**
 * The programs in `processes` that draw the desktop background and that the
 * app did not start: not process `self` nor anything under it. One that a
 * crashed run of the app left behind is listed too, until the supervisor
 * clears it, except an awww daemon in the app's namespace, which the awww
 * renderer replaces. Omarchy's own background is named as such.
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
export const runningWallpaperTools = (self = process.pid): Effect.Effect<WallpaperTool[]> =>
  Effect.promise(() =>
    hostExecFileAsync('ps', ['-e', '-ww', '-o', 'pid=,ppid=,args=']).then(
      ({ stdout }) => stdout,
      () => '',
    ),
  ).pipe(Effect.map((listed) => findWallpaperTools(parseProcessList(listed), self)))

// ── Debug log ──────────────────────────────────────────────────────────────

/**
 * The debug log every renderer writes to, kept while `settings` has debug mode
 * on. One entry per screen; a new run replaces it. The renderer service makes
 * one and hands it to every renderer, so every renderer's output lands in one
 * place and Clear in the UI works whichever renderer drew the screen.
 */
export const makeDebugLog = (settings: SettingsService['Service']) => {
  const debugEntries = new Map<string, DebugInfo>()
  return {
    /**
     * Begin a run's entry, in debug mode only. Returns the function that adds a
     * line, or nothing outside debug mode, so a renderer can skip piping output.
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

/** The scaling the image `item` names shows with: its override, else its playlist's or the setting. */
export const imageScalingOf = Effect.fnUntraced(function* (
  deps: Pick<RendererDeps, 'playlist' | 'provider' | 'settings'>,
  item: ScreenItem,
) {
  const { defaultScaling } = yield* settingsFor(deps, item)
  return (yield* overridesOf(deps, item.wallpaperId)).scaling ?? defaultScaling
})

// ── Picking the renderer for a kind ────────────────────────────────────────

/** Desktops, as `XDG_CURRENT_DESKTOP` names them in lower case, whose compositor has no wlr-layer-shell. */
const NO_LAYER_SHELL_DESKTOPS: Record<string, string> = {
  gnome: 'GNOME',
  pantheon: 'Pantheon',
}

/** The renderers that draw on a layer-shell surface, so cannot work without one. */
const LAYER_SHELL_RENDERERS: ReadonlySet<RendererId> = new Set(['swaybg', 'awww'])

/** What choosing awww says while a screen plays Wallpaper Engine. See docs/adr/0013-pick-the-image-renderer.md. */
export const AWWW_BESIDE_WALLPAPER_ENGINE_WARNING =
  'awww-daemon opens a surface on every screen. The app keeps it empty on screens it does not draw, ' +
  'but this has not been checked on every desktop: if a Wallpaper Engine screen goes blank, pick swaybg.'

/**
 * Why this session has no wlr-layer-shell, which swaybg and awww draw with.
 * Undefined when it should have one: a Wayland session on a desktop other than GNOME.
 */
export const layerShellProblem = (env: NodeJS.ProcessEnv): string | undefined => {
  if (!env.WAYLAND_DISPLAY) {
    return 'This is not a Wayland session, and still images are drawn on Wayland only.'
  }
  const desktops = [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP]
    .flatMap((value) => (value ?? '').split(':'))
    .map((desktop) => desktop.trim().toLowerCase())
  const desktop = desktops.find((name) => name in NO_LAYER_SHELL_DESKTOPS)
  return desktop
    ? `${NO_LAYER_SHELL_DESKTOPS[desktop]} has no layer shell, which still images are drawn with.`
    : undefined
}

/** What the app knows about this machine when it says whether each renderer works. */
export interface RendererFacts {
  /** Where each backend stands, by command, from the backend service. */
  states: ReadonlyMap<string, BackendState>
  /** Daemons (`Backend.daemon`) that are not on PATH. */
  missingDaemons: ReadonlySet<string>
  /** Why there is no layer shell, from `layerShellProblem`. */
  layerShell?: string
  /** A screen plays Wallpaper Engine now. */
  wallpaperEngineShowing: boolean
  /** What other background programs are running, from `wallpaperToolsWarning`. */
  toolsWarning?: string
}

/** Whether renderer `id` can work here, and why not. */
export const rendererOption = (id: RendererId, facts: RendererFacts): RendererOption => {
  const backend = RENDERER_BACKENDS[id]
  const state = facts.states.get(backend.command) ?? { installed: false }
  const daemonMissing =
    state.installed && backend.daemon !== undefined && facts.missingDaemons.has(backend.daemon)
  const broken = state.broken ?? (daemonMissing ? `${backend.daemon} is not on PATH` : undefined)
  const layerShell = LAYER_SHELL_RENDERERS.has(id)
  const blocked = layerShell ? facts.layerShell : undefined
  const works = state.installed && !broken && !state.unusable && !blocked
  const warning =
    [
      id === 'awww' && works && facts.wallpaperEngineShowing
        ? AWWW_BESIDE_WALLPAPER_ENGINE_WARNING
        : undefined,
      layerShell ? facts.toolsWarning : undefined,
    ]
      .filter(Boolean)
      .join(' ') || undefined
  return {
    id,
    backend,
    ...state,
    ...(broken && { broken }),
    works,
    ...(blocked && { blocked }),
    ...(warning && { warning }),
  }
}

// Why an option does not work, as the end of "awww …"
const whyNot = (option: RendererOption): string =>
  option.blocked
    ? `cannot draw here (${option.blocked})`
    : option.broken
      ? 'does not start'
      : option.installed && option.unusable
        ? 'is a version the app cannot use'
        : 'is not installed'

/**
 * The renderers for `kind`, each with whether it works, and the one that draws
 * it: `chosen` when it works, else the first that works, else `chosen` or the
 * first, so a start says what is missing. Says why when it is not `chosen`.
 */
export const kindRenderers = (
  kind: WallpaperKind,
  chosen: RendererId | null,
  facts: RendererFacts,
): KindRenderers => {
  const options = KIND_RENDERERS[kind].map((id) => rendererOption(id, facts))
  const pick = options.find((option) => option.id === chosen)
  const working = options.find((option) => option.works)
  const active = (pick?.works ? pick : (working ?? pick ?? options[0])).id
  const fallback =
    pick && active !== pick.id
      ? `${pick.backend.label} ${whyNot(pick)}, so ${RENDERER_BACKENDS[active].label} draws ${KIND_NOUNS[kind]}.`
      : undefined
  return { kind, options, chosen: pick?.id ?? null, active, ...(fallback && { fallback }) }
}

const KIND_NOUNS: Record<WallpaperKind, string> = {
  'wallpaper-engine': 'Wallpaper Engine wallpapers',
  image: 'still images',
  video: 'videos',
}

/** The setting that picks the renderer for `kind`; null for a kind with no choice. */
export const chosenRenderer = (kind: WallpaperKind, settings: AppSettings): RendererId | null =>
  kind === 'image' ? settings.imageRenderer : null

/** The kinds the user can pick a renderer for: those with more than one. */
export const CHOOSABLE_KINDS = WALLPAPER_KINDS.filter((kind) => KIND_RENDERERS[kind].length > 1)

/**
 * Every kind with more than one renderer, each renderer with whether it works
 * on this machine, and the one that draws the kind. Reads the settings, the
 * backend service, the session's environment and the running processes, all at
 * once. `wallpaperEngineShowing` adds awww's warning, and other background
 * programs running (`runningWallpaperTools`) add theirs to swaybg's and awww's.
 */
export const detectRenderers = Effect.fnUntraced(function* (
  deps: { backend: BackendService['Service']; settings: SettingsService['Service'] },
  options: { wallpaperEngineShowing?: boolean; env?: NodeJS.ProcessEnv } = {},
) {
  const backends = [
    ...new Map(
      CHOOSABLE_KINDS.flatMap((kind) => KIND_RENDERERS[kind]).map((id) => {
        const backend = RENDERER_BACKENDS[id]
        return [backend.command, backend] as const
      }),
    ).values(),
  ]
  const daemons = backends.flatMap((backend) => backend.daemon ?? [])
  const [states, settings, missingDaemons, tools] = yield* Effect.all(
    [
      deps.backend.query(backends),
      deps.settings.loadSettings,
      Effect.filter(daemons, (daemon) => Effect.map(commandExists(daemon), (found) => !found), {
        concurrency: 'unbounded',
      }),
      runningWallpaperTools(),
    ],
    { concurrency: 'unbounded' },
  )
  const toolsWarning = wallpaperToolsWarning(tools)
  const facts: RendererFacts = {
    states,
    missingDaemons: new Set(missingDaemons),
    layerShell: layerShellProblem(options.env ?? process.env),
    wallpaperEngineShowing: options.wallpaperEngineShowing ?? false,
    ...(toolsWarning && { toolsWarning }),
  }
  return CHOOSABLE_KINDS.map((kind) => kindRenderers(kind, chosenRenderer(kind, settings), facts))
})
