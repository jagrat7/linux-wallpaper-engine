import * as fs from 'node:fs/promises'
import type {
  Backend,
  BackendAction,
  BackendInstall,
  BackendState,
  InstallRoute,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import {
  hostCommandExists,
  hostExecFileAsync,
  hostSpawn,
  resolveHostCommand,
} from '../../utils/host'
import { invalidationService } from '../invalidation'
import type { IBackendService } from './backend.interface'
import type {
  HostFacts,
  InstallStep,
  InstallJob,
  ProgramFacts,
  RouteChoice,
  StepExit,
} from './backend.types'
import {
  ANNOUNCE_INTERVAL_MS,
  backendPackageNames,
  helpArgs,
  inNixProfile,
  installFailure,
  installSteps,
  LOOKUP_TTL_MS,
  outputLines,
  parseOsRelease,
  pickInstallRoute,
  programFacts,
  readInstalledPackages,
  readInstallLine,
  readProvidedPackages,
  readSource,
  runHelp,
  ROUTE_TOOLS,
  ROUTE_TTL_MS,
} from './backend.utils'

/**
 * Finds backends on PATH, says where each came from and which version it is,
 * tells a broken or unusable one from a working one, and installs them through
 * the system package manager. A class: it keeps the running install and its
 * lookups, and tests construct it with their own os-release file and announcer.
 */
export class BackendService implements IBackendService {
  // PATH lookups by command, trusted for LOOKUP_TTL_MS
  private readonly lookups = new Map<string, { at: number; path: Promise<string | undefined> }>()
  // What one help run and a package lookup found, by help command, file, size and
  // modification time, so a file is run again only once it changes
  private readonly facts = new Map<string, Promise<ProgramFacts | undefined>>()
  // The route picked for each command and the program on PATH, trusted for ROUTE_TTL_MS
  private readonly routes = new Map<string, { at: number; choice: Promise<RouteChoice> }>()
  // The install running, or the last that failed or was cancelled, by command
  private readonly installs = new Map<string, BackendInstall>()
  private job: InstallJob | null = null
  private announceTimer: ReturnType<typeof setTimeout> | null = null
  private lastAnnounce = 0

  private readonly osReleaseFiles: readonly string[]
  private readonly emit: () => void

  constructor(
    options: {
      /** Where the distribution is described; `/etc/os-release` by default. */
      osReleaseFile?: string
      /** Tells the UI to read the providers again; announces `wallpaper.getWallpapers` by default. */
      announce?: () => void
    } = {},
  ) {
    this.osReleaseFiles = options.osReleaseFile
      ? [options.osReleaseFile]
      : ['/etc/os-release', '/usr/lib/os-release']
    this.emit = options.announce ?? (() => invalidationService.emit('wallpaper.getWallpapers'))
  }

  /** Where each backend stands, by command. See `IBackendService.query`. */
  async query(backends: readonly Backend[]): Promise<Map<string, BackendState>> {
    const entries = await Promise.all(
      backends.map(async (backend) => [backend.command, await this.stateOf(backend)] as const),
    )
    return new Map(entries)
  }

  /** Install, reinstall or cancel. See `IBackendService.mutate`. */
  async mutate(action: BackendAction & { backend: Backend }): Promise<MutationResult> {
    const { backend } = action
    if (action.kind === 'cancel') return this.cancel(backend)
    if (this.job) {
      return { success: false, error: `${this.job.backend.label} is being installed already.` }
    }
    // Taken before looking, so a second call meanwhile is turned away
    const job: InstallJob = { backend, cancelled: false }
    this.job = job
    this.forget(backend.command)
    const state = await this.stateOf(backend)
    const refusal =
      action.kind === 'install' && state.installed && !state.broken && !state.unusable
        ? `${backend.label} is already installed.`
        : !state.route
          ? (state.unsupported ?? `${backend.label} cannot be installed.`)
          : undefined
    if (refusal || !state.route) {
      this.job = null
      return { success: false, error: refusal }
    }
    // An install of a program already on PATH updates its package, which is a reinstall
    this.run(job, state.installed ? 'reinstall' : action.kind, state.route)
      .catch((error: unknown) => {
        this.update(backend.command, (install) => ({
          ...install,
          state: 'failed',
          error: error instanceof Error ? error.message : String(error),
        }))
      })
      .finally(() => {
        if (this.job === job) this.job = null
        this.announce(true)
      })
    return { success: true }
  }

  private async stateOf(backend: Backend): Promise<BackendState> {
    const install = this.installs.get(backend.command)
    const path = await this.lookup(backend.command)
    const state: BackendState = { installed: path !== undefined, ...(install && { install }) }
    // The files change under a running install, so it is not run until the install ends
    const running = install?.state === 'running'
    // Its source, version, and what its help run said; fields it does not know are left out
    const facts = path && !running ? await this.inspect(backend, path) : undefined
    if (facts) Object.assign(state, facts)
    if (!state.installed || state.broken || state.unusable || running) {
      // A program on PATH is updated through its own package, never replaced by another build
      const program =
        path && facts ? { source: facts.source, inNixProfile: inNixProfile(path) } : undefined
      const choice = await this.route(backend, program)
      if ('route' in choice) state.route = choice.route
      else state.unsupported = choice.unsupported
    }
    return state
  }

  private lookup(command: string): Promise<string | undefined> {
    const now = Date.now()
    let entry = this.lookups.get(command)
    if (!entry || now - entry.at > LOOKUP_TTL_MS) {
      entry = { at: now, path: resolveHostCommand(command) }
      this.lookups.set(command, entry)
    }
    return entry.path
  }

  // One help run and one package lookup for the file at `path`, until it changes
  private async inspect(backend: Backend, path: string): Promise<ProgramFacts | undefined> {
    let key: string
    let file: string
    try {
      file = await fs.realpath(path)
      const stat = await fs.stat(file)
      key = `${helpArgs(backend).join(' ')}:${file}:${stat.size}:${stat.mtimeMs}`
    } catch {
      return undefined
    }
    let facts = this.facts.get(key)
    if (!facts) {
      facts = Promise.all([runHelp(path, helpArgs(backend)), readSource(file, backend)]).then(
        ([run, origin]) => programFacts(backend, run, origin),
      )
      this.facts.set(key, facts)
    }
    return facts
  }

  private route(backend: Backend, program?: HostFacts['program']): Promise<RouteChoice> {
    const now = Date.now()
    const key = `${backend.command}\0${JSON.stringify(program ?? null)}`
    let entry = this.routes.get(key)
    if (!entry || now - entry.at > ROUTE_TTL_MS) {
      entry = {
        at: now,
        choice: this.hostFacts(backend, program).then((facts) => pickInstallRoute(backend, facts)),
      }
      this.routes.set(key, entry)
    }
    return entry.choice
  }

  private async hostFacts(backend: Backend, program?: HostFacts['program']): Promise<HostFacts> {
    let text = ''
    for (const file of this.osReleaseFiles) {
      text = await fs.readFile(file, 'utf8').catch(() => '')
      if (text) break
    }
    const found = await Promise.all(
      ROUTE_TOOLS.map(async (tool) => ((await hostCommandExists(tool)) ? [tool] : [])),
    )
    const commands = new Set<string>(found.flat())
    const pacman = commands.has('pacman')
    // Reading pacman's sync and local databases needs no root
    const [pacmanHasPackage, installedPackages, provided] = await Promise.all([
      pacman && backend.packages.pacman
        ? hostExecFileAsync('pacman', ['-Si', backend.packages.pacman]).then(
            () => true,
            () => false,
          )
        : false,
      pacman ? readInstalledPackages(backendPackageNames(backend)) : [],
      pacman
        ? readProvidedPackages(
            [...new Set([backend.packages.pacman, backend.packages.aur])].filter(
              (name): name is string => Boolean(name),
            ),
          )
        : [],
    ])
    return {
      os: parseOsRelease(text),
      commands,
      pacmanHasPackage,
      installedPackages,
      provided,
      ...(program && { program }),
    }
  }

  // Drops what is remembered about a command, so the next read looks again
  private forget(command: string): void {
    this.lookups.delete(command)
    for (const key of this.routes.keys()) {
      if (key.startsWith(`${command}\0`)) this.routes.delete(key)
    }
  }

  private cancel(backend: Backend): MutationResult {
    const job = this.job
    if (!job || job.backend.command !== backend.command) {
      return { success: false, error: `${backend.label} is not being installed.` }
    }
    job.cancelled = true
    const pid = job.child?.pid
    if (pid === undefined) return { success: true }
    try {
      // The step runs in its own process group, so its children stop with it
      process.kill(-pid, 'SIGTERM')
      return { success: true }
    } catch {
      job.cancelled = false
      return {
        success: false,
        error:
          'The package manager is running as root now and cannot be stopped. It will finish on its own.',
      }
    }
  }

  private async run(
    job: InstallJob,
    kind: 'install' | 'reinstall',
    route: InstallRoute,
  ): Promise<void> {
    const { command } = job.backend
    this.installs.set(command, {
      kind,
      route,
      state: 'running',
      phase: 'starting',
      output: [],
      startedAt: Date.now(),
    })
    this.announce(true)

    for (const step of installSteps(route, kind)) {
      const exit = await this.runStep(job, step)
      if (job.cancelled) {
        this.update(command, (install) => ({ ...install, state: 'cancelled' }))
        return
      }
      if (exit.code !== 0 && !step.optional) {
        this.update(command, (install) => ({
          ...install,
          state: 'failed',
          error: installFailure({ step, exit, output: install.output }),
        }))
        return
      }
    }

    this.update(command, ({ progress: _done, ...install }) => ({ ...install, phase: 'verifying' }))
    this.announce(true)
    this.forget(command)
    const path = await this.lookup(command)
    const facts = path ? await this.inspect(job.backend, path) : undefined
    const broken = facts?.broken
    if (!path) {
      this.update(command, (install) => ({
        ...install,
        state: 'failed',
        error: `${route.tool} finished, but ${command} is still not on PATH. Restart the app if it was installed somewhere new.`,
      }))
    } else if (broken) {
      this.update(command, (install) => ({
        ...install,
        state: 'failed',
        error: `${command} was installed, but it does not start: ${broken}`,
      }))
    } else if (facts?.unusable) {
      this.update(command, (install) => ({
        ...install,
        state: 'failed',
        error: `${command} was installed, but the app cannot use it. ${facts.unusable}`,
      }))
    } else {
      this.installs.delete(command)
    }
  }

  // Runs one step in its own process group, feeding what it writes to the install
  private runStep(job: InstallJob, step: InstallStep): Promise<StepExit> {
    const { command } = job.backend
    return new Promise((resolve) => {
      const child = hostSpawn(step.file, step.args, {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, LC_ALL: 'C', TERM: 'dumb' },
      })
      job.child = child
      const read = (chunk: Buffer) => {
        for (const line of outputLines(chunk.toString())) {
          let moved = false
          this.update(command, (install) => {
            const next = readInstallLine(install, line)
            moved = next.phase !== install.phase
            return next
          })
          this.announce(moved)
        }
      }
      child.stdout?.on('data', read)
      child.stderr?.on('data', read)
      let error: string | undefined
      child.on('error', (cause) => {
        error = cause.message
      })
      child.on('close', (code, signal) => {
        job.child = undefined
        resolve({ code, signal, ...(error && { error }) })
      })
    })
  }

  private update(command: string, change: (install: BackendInstall) => BackendInstall): void {
    const install = this.installs.get(command)
    if (install) this.installs.set(command, change(install))
  }

  // Announces the providers: at once for a new phase or an ending, otherwise at most once per interval
  private announce(now: boolean): void {
    const emit = () => {
      this.lastAnnounce = Date.now()
      if (this.announceTimer) clearTimeout(this.announceTimer)
      this.announceTimer = null
      this.emit()
    }
    const wait = this.lastAnnounce + ANNOUNCE_INTERVAL_MS - Date.now()
    if (now || wait <= 0) emit()
    else this.announceTimer ??= setTimeout(emit, wait)
  }
}

/** The one backend service. */
export const backendService = new BackendService()
