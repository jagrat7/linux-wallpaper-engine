import * as fs from 'node:fs/promises'
import { Context, Effect, Layer } from 'effect'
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
import { InvalidationService } from '../invalidation'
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
  ELEVATE,
  groupProcesses,
  waitForGroup,
  helpArgs,
  inNixProfile,
  installFailure,
  installSteps,
  isNixEnvProfile,
  LOOKUP_TTL_MS,
  outputLines,
  parseOsRelease,
  pickInstallRoute,
  programFacts,
  readInstalledPackages,
  readInstallLine,
  readProvidedPackages,
  readSource,
  ROOT_RUNNING,
  runHelp,
  ROUTE_TOOLS,
  ROUTE_TTL_MS,
} from './backend.utils'

/**
 * The outside programs that draw wallpapers, such as `linux-wallpaperengine`:
 * whether each is on this machine and starts, and installing one through the
 * system package manager (JAG-239).
 *
 * It has no `subscribe`. While an install runs, and when it ends, it announces
 * `wallpaper.getWallpapers` on the invalidation service, whose providers read
 * `query` again for the progress.
 *
 * Its `make` takes its own os-release file and announcer, as tests do.
 */
export class BackendService extends Context.Service<
  BackendService,
  {
    /**
     * Where each backend stands, by command: on PATH, where it came from and its
     * version, whether it starts, whether the app can drive it (its help lists
     * every flag in `requires`), how the app would install it here when it is
     * missing, broken or unusable (updating the package that holds it, and never
     * installing over another build), and the install running for it or the last one
     * that failed. One help run serves both checks, and it is not run again
     * until the file changes. Answers from lookups trusted for a few seconds, so
     * it is cheap to call on every library read and at every renderer start.
     */
    query(backends: readonly Backend[]): Effect.Effect<Map<string, BackendState>>

    /**
     * Install a missing backend, update an unusable one or reinstall a broken one
     * through the package that holds it, or cancel the install
     * running for it. Install and reinstall answer once the install has started;
     * its progress and outcome are in `query`. One install runs at a time.
     * Elevation goes through polkit (`pkexec`), so the app never sees a password.
     */
    mutate(action: BackendAction & { backend: Backend }): Effect.Effect<MutationResult>
  }
>()('wallpaperx/BackendService') {
  /** The service, reading `osReleaseFile` (`/etc/os-release` by default) and calling `announce` (`wallpaper.getWallpapers` by default) when an install moves. */
  static readonly make = (
    options: {
      /** Where the distribution is described; `/etc/os-release` by default. */
      osReleaseFile?: string
      /** Tells the UI to read the providers again; announces `wallpaper.getWallpapers` by default. */
      announce?: () => void
    } = {},
  ) =>
    Effect.gen(function* () {
      const invalidation = yield* InvalidationService
      const osReleaseFiles: readonly string[] = options.osReleaseFile
        ? [options.osReleaseFile]
        : ['/etc/os-release', '/usr/lib/os-release']
      const notify = options.announce ?? (() => invalidation.emit('wallpaper.getWallpapers'))

      // PATH lookups by command, trusted for LOOKUP_TTL_MS
      const lookups = new Map<string, { at: number; path: Promise<string | undefined> }>()
      // What one help run and a package lookup found, by help command, file, size and
      // modification time, so a file is run again only once it changes
      const factCache = new Map<string, Promise<ProgramFacts | undefined>>()
      // The route picked for each command and the program on PATH, trusted for ROUTE_TTL_MS
      const routes = new Map<string, { at: number; choice: Promise<RouteChoice> }>()
      // The install running, or the last that failed or was cancelled, by command
      const installs = new Map<string, BackendInstall>()
      let current: InstallJob | null = null
      let announceTimer: ReturnType<typeof setTimeout> | null = null
      let lastAnnounce = 0

      /** Where each backend stands, by command. See `IBackendService.query`. */
      async function query(backends: readonly Backend[]): Promise<Map<string, BackendState>> {
        const entries = await Promise.all(
          backends.map(async (backend) => [backend.command, await stateOf(backend)] as const),
        )
        return new Map(entries)
      }

      /** Install, reinstall or cancel. See `IBackendService.mutate`. */
      async function mutate(action: BackendAction & { backend: Backend }): Promise<MutationResult> {
        const { backend } = action
        if (action.kind === 'cancel') return await cancel(backend)
        if (current) {
          return { success: false, error: `${current.backend.label} is being installed already.` }
        }
        // Taken before looking, so a second call meanwhile is turned away
        const job: InstallJob = { backend, cancelled: false }
        current = job
        forget(backend.command)
        const state = await stateOf(backend)
        const refusal =
          action.kind === 'install' && state.installed && !state.broken && !state.unusable
            ? `${backend.label} is already installed.`
            : !state.route
              ? (state.unsupported ?? `${backend.label} cannot be installed.`)
              : undefined
        if (refusal || !state.route) {
          current = null
          return { success: false, error: refusal }
        }
        // An install of a program already on PATH updates its package, which is a reinstall
        run(job, state.installed ? 'reinstall' : action.kind, state.route)
          .catch((error: unknown) => {
            update(backend.command, (install) => ({
              ...install,
              state: 'failed',
              error: error instanceof Error ? error.message : String(error),
            }))
          })
          .finally(() => {
            if (current === job) current = null
            announce(true)
          })
        return { success: true }
      }

      async function stateOf(backend: Backend): Promise<BackendState> {
        const stored = installs.get(backend.command)
        // The files change under a running install, so it is not run until the install ends
        const running = stored?.state === 'running'
        const job = current?.backend.command === backend.command ? current : null
        const install =
          stored && running && job
            ? { ...stored, cancellable: !(await uncancellable(job)) }
            : stored
        const path = await lookup(backend.command)
        const state: BackendState = { installed: path !== undefined, ...(install && { install }) }
        // Its source, version, and what its help run said; fields it does not know are left out
        const facts = path && !running ? await inspect(backend, path) : undefined
        if (facts) Object.assign(state, facts)
        if (!state.installed || state.broken || state.unusable || running) {
          // A program on PATH is updated through its own package, never replaced by another build
          const program =
            path && facts ? { source: facts.source, inNixProfile: inNixProfile(path) } : undefined
          const choice = await routeFor(backend, program)
          if ('route' in choice) state.route = choice.route
          else state.unsupported = choice.unsupported
        }
        return state
      }

      function lookup(command: string): Promise<string | undefined> {
        const now = Date.now()
        let entry = lookups.get(command)
        if (!entry || now - entry.at > LOOKUP_TTL_MS) {
          entry = { at: now, path: resolveHostCommand(command) }
          lookups.set(command, entry)
        }
        return entry.path
      }

      /**
       * One help run and one package lookup for the file at `path`, kept until the
       * file changes. `fresh` runs them again whatever is kept, as after an install:
       * a package can replace the program behind a launcher at `path` and leave the
       * launcher as it was.
       */
      async function inspect(
        backend: Backend,
        path: string,
        fresh = false,
      ): Promise<ProgramFacts | undefined> {
        let key: string
        let file: string
        try {
          file = await fs.realpath(path)
          const stat = await fs.stat(file)
          key = `${helpArgs(backend).join(' ')}:${file}:${stat.size}:${stat.mtimeMs}`
        } catch {
          return undefined
        }
        let facts = fresh ? undefined : factCache.get(key)
        if (!facts) {
          facts = Promise.all([runHelp(path, helpArgs(backend)), readSource(file, backend)]).then(
            ([help, origin]) => programFacts(backend, help, origin),
          )
          factCache.set(key, facts)
        }
        return facts
      }

      function routeFor(backend: Backend, program?: HostFacts['program']): Promise<RouteChoice> {
        const now = Date.now()
        const key = `${backend.command}\0${JSON.stringify(program ?? null)}`
        let entry = routes.get(key)
        if (!entry || now - entry.at > ROUTE_TTL_MS) {
          entry = {
            at: now,
            choice: hostFacts(backend, program).then((facts) => pickInstallRoute(backend, facts)),
          }
          routes.set(key, entry)
        }
        return entry.choice
      }

      async function hostFacts(
        backend: Backend,
        program?: HostFacts['program'],
      ): Promise<HostFacts> {
        let text = ''
        for (const file of osReleaseFiles) {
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
          nixEnvProfile: await isNixEnvProfile(),
          ...(program && { program }),
        }
      }

      // Drops what is remembered about a command, so the next read looks again
      function forget(command: string): void {
        lookups.delete(command)
        for (const key of routes.keys()) {
          if (key.startsWith(`${command}\0`)) routes.delete(key)
        }
      }

      /**
       * Stops the running install's step, unless it cannot be stopped (`uncancellable`).
       * Answers once the step's processes are signalled; `run` records how it ended.
       */
      async function cancel(backend: Backend): Promise<MutationResult> {
        const job = current
        if (!job || job.backend.command !== backend.command) {
          return { success: false, error: `${backend.label} is not being installed.` }
        }
        if (job.cancelled) return { success: true }
        const refusal = await uncancellable(job)
        if (refusal) return { success: false, error: refusal }
        job.cancelled = true
        announce(true)
        const pid = job.child?.pid
        // Between steps: the next one does not start
        if (pid === undefined) return { success: true }
        try {
          // The step runs in its own process group, so its children stop with it
          process.kill(-pid, 'SIGTERM')
          return { success: true }
        } catch {
          job.cancelled = false
          return { success: false, error: ROOT_RUNNING }
        }
      }

      /**
       * Why Cancel cannot stop `job` now, or undefined when it can: the packages are
       * in and the app is checking the backend, or a step's process runs as root
       * (pkexec, or pacman under it), which the app cannot signal.
       */
      async function uncancellable(job: InstallJob): Promise<string | undefined> {
        if (job.cancelled) return `${job.backend.label} is being cancelled.`
        if (installs.get(job.backend.command)?.phase === 'verifying') {
          return `${job.backend.label} is installed, and the app is checking that it starts. It cannot be cancelled now.`
        }
        const pid = job.child?.pid
        if (job.step?.file === ELEVATE) return ROOT_RUNNING
        if (pid !== undefined && (await groupProcesses(pid)).some((entry) => entry.elevated)) {
          return ROOT_RUNNING
        }
        return undefined
      }

      async function run(
        job: InstallJob,
        kind: 'install' | 'reinstall',
        route: InstallRoute,
      ): Promise<void> {
        const { command } = job.backend
        installs.set(command, {
          kind,
          route,
          state: 'running',
          phase: 'starting',
          output: [],
          startedAt: Date.now(),
        })
        announce(true)

        // How the install's processes ended, for the messages below
        let ended = `${route.tool} finished`
        for (const step of installSteps(route, kind)) {
          if (job.cancelled) {
            update(command, (install) => ({ ...install, state: 'cancelled' }))
            return
          }
          const running = runStep(job, step)
          const pid = job.child?.pid
          const exit = await running
          if (job.cancelled) {
            // Cancelled only when nothing it started ran on, and it did not finish first
            const outlived = pid !== undefined && (await waitForGroup(pid))
            if (!outlived && exit.code !== 0) {
              update(command, (install) => ({ ...install, state: 'cancelled' }))
              return
            }
            // What the package manager did is the outcome, so the app checks the backend as usual
            if (outlived)
              ended = `${route.tool} was cancelled, but the package manager ran on as root`
            break
          }
          if (exit.code !== 0 && !step.optional) {
            update(command, (install) => ({
              ...install,
              state: 'failed',
              error: installFailure({ step, exit, output: install.output }),
            }))
            return
          }
        }

        update(command, ({ progress: _done, ...install }) => ({ ...install, phase: 'verifying' }))
        announce(true)
        forget(command)
        const path = await lookup(command)
        // Run again, whatever is kept: the program behind a launcher can change while the launcher does not
        const facts = path ? await inspect(job.backend, path, true) : undefined
        const broken = facts?.broken
        if (!path) {
          update(command, (install) => ({
            ...install,
            state: 'failed',
            error: `${ended}, but ${command} is still not on PATH. Restart the app if it was installed somewhere new.`,
          }))
        } else if (broken) {
          update(command, (install) => ({
            ...install,
            state: 'failed',
            error: `${command} was installed, but it does not start: ${broken}`,
          }))
        } else if (facts?.unusable) {
          update(command, (install) => ({
            ...install,
            state: 'failed',
            error: `${command} was installed, but the app cannot use it. ${facts.unusable}`,
          }))
        } else {
          installs.delete(command)
        }
      }

      // Runs one step in its own process group, feeding what it writes to the install
      function runStep(job: InstallJob, step: InstallStep): Promise<StepExit> {
        const { command } = job.backend
        const read = (chunk: Buffer) => {
          for (const line of outputLines(chunk.toString())) {
            let moved = false
            update(command, (install) => {
              const next = readInstallLine(install, line)
              moved = next.phase !== install.phase
              return next
            })
            announce(moved)
          }
        }
        return new Promise((resolve) => {
          const child = hostSpawn(step.file, step.args, {
            detached: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, LC_ALL: 'C', TERM: 'dumb' },
          })
          job.step = step
          job.child = child
          child.stdout?.on('data', read)
          child.stderr?.on('data', read)
          let error: string | undefined
          child.on('error', (cause) => {
            error = cause.message
          })
          child.on('close', (code, signal) => {
            job.step = undefined
            job.child = undefined
            resolve({ code, signal, ...(error && { error }) })
          })
        })
      }

      function update(command: string, change: (install: BackendInstall) => BackendInstall): void {
        const install = installs.get(command)
        if (install) installs.set(command, change(install))
      }

      // Announces the providers: at once for a new phase or an ending, otherwise at most once per interval
      function announce(now: boolean): void {
        const emit = () => {
          lastAnnounce = Date.now()
          if (announceTimer) clearTimeout(announceTimer)
          announceTimer = null
          notify()
        }
        const wait = lastAnnounce + ANNOUNCE_INTERVAL_MS - Date.now()
        if (now || wait <= 0) emit()
        else announceTimer ??= setTimeout(emit, wait)
      }

      return BackendService.of({
        query: (backends) => Effect.promise(() => query(backends)),
        mutate: (action) => Effect.promise(() => mutate(action)),
      })
    })

  static readonly layer = Layer.effect(BackendService, BackendService.make())
}
