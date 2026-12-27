import * as fs from 'node:fs/promises'
import * as nodePath from 'node:path'
import { Cache, Clock, Context, Effect, Exit, Fiber, FiberHandle, Layer, Stream } from 'effect'
import type {
  HostProgram,
  HostProgramAction,
  HostProgramInstall,
  HostProgramState,
  InstallRoute,
} from '@wallpaperx/contracts/provider'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'
import { toError } from '../../utils/effect'
import { onDisk } from '../../utils/downloads'
import { findHostCommand, hostProcess, releaseFolder } from '../../utils/host'
import { InvalidationService } from '../invalidation'
import type {
  HostFacts,
  InstallJob,
  InstallStep,
  ProgramFile,
  StepExit,
} from './host-program.types'
import {
  activateRelease,
  ANNOUNCE_INTERVAL_MS,
  appUserData,
  archiveFile,
  HostProgramRefused,
  hostProgramPackageNames,
  CACHE_CAPACITY,
  downloadRelease,
  ELEVATE,
  findReleaseBuild,
  groupProcesses,
  helpArgs,
  inNixProfile,
  InstallCancelled,
  InstallFailed,
  installFailure,
  installSteps,
  isNixEnvProfile,
  LOOKUP_TTL_MS,
  OUTPUT_LINES,
  outputLines,
  pacmanRepoHas,
  pickInstallRoute,
  programFacts,
  programFile,
  readInstalledPackages,
  readInstallLine,
  readOsRelease,
  readProgramVersion,
  readProvidedPackages,
  readSource,
  releaseSource,
  removeFiles,
  ROOT_RUNNING,
  ROUTE_TOOLS,
  ROUTE_TTL_MS,
  runHelp,
  stagingFolder,
  unpackStep,
  waitForGroup,
} from './host-program.utils'

/**
 * The outside programs that draw wallpapers, such as `linux-wallpaperengine`:
 * whether each is on this machine and starts, and installing one through the
 * system package manager (JAG-239), or by downloading its GitHub release into
 * the app's own folder, which `main.ts` puts ahead of the rest of PATH
 * (`withReleaseFolders` in utils/host).
 *
 * It has no `subscribe`. While an install runs, and when it ends, it announces
 * `wallpaper.getWallpapers` on the invalidation service, whose providers read
 * `query` again for the progress.
 *
 * Its `make` takes its own os-release file and announcer, as tests do. An
 * install runs as a fiber in the scope `make` runs in, so closing that scope
 * stops it and the processes of its step.
 */
export class HostProgramService extends Context.Service<
  HostProgramService,
  {
    /**
     * Where each host program stands, by command: on PATH, where it came from and its
     * version, whether it starts, whether the app can drive it (its help lists
     * every flag in `requires`), how the app would install it here when it is
     * missing, broken or unusable (updating the package that holds it, and never
     * installing over another build), and the install running for it or the last one
     * that failed. One help run serves both checks, and it is not run again
     * until the file changes. Answers from lookups trusted for a few seconds, so
     * it is cheap to call on every library read and at every renderer start.
     */
    query(hostPrograms: readonly HostProgram[]): Effect.Effect<Map<string, HostProgramState>>

    /**
     * Install a missing host program, update an unusable one or reinstall a broken one
     * through the package that holds it, or cancel the install
     * running for it. Install and reinstall answer once the install has started;
     * its progress and outcome are in `query`. One install runs at a time.
     * Elevation goes through polkit (`pkexec`), so the app never sees a password.
     */
    mutate(action: HostProgramAction & { hostProgram: HostProgram }): Effect.Effect<MutationResult>
  }
>()('wallpaperx/HostProgramService') {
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
      // The install jobs run here, so closing the service's scope stops them
      const scope = yield* Effect.scope

      // What the app knows about this machine when it picks how to install `hostProgram`
      const hostFacts = Effect.fnUntraced(function* (
        hostProgram: HostProgram,
        program: HostFacts['program'],
      ) {
        const commands = new Set<string>(
          yield* Effect.filter(ROUTE_TOOLS, (tool) => Effect.map(findHostCommand(tool), Boolean), {
            concurrency: 'unbounded',
          }),
        )
        const pacman = commands.has('pacman')
        const { aur, pacman: inRepo } = hostProgram.packages
        // Reading pacman's sync and local databases needs no root
        const [os, pacmanHasPackage, installedPackages, provided, nixEnvProfile] =
          yield* Effect.all(
            [
              readOsRelease(osReleaseFiles),
              pacman && inRepo ? pacmanRepoHas(inRepo) : Effect.succeed(false),
              pacman
                ? readInstalledPackages(hostProgramPackageNames(hostProgram))
                : Effect.succeed([]),
              pacman
                ? readProvidedPackages(
                    [...new Set([inRepo, aur])].filter((name): name is string => Boolean(name)),
                  )
                : Effect.succeed([]),
              isNixEnvProfile(),
            ],
            { concurrency: 'unbounded' },
          )
        return {
          os,
          arch: process.arch,
          commands,
          pacmanHasPackage,
          installedPackages,
          provided,
          nixEnvProfile,
          ...(program && { program }),
        } satisfies HostFacts
      })

      // PATH lookups by command, trusted for LOOKUP_TTL_MS
      const lookups = yield* Cache.make({
        capacity: CACHE_CAPACITY,
        timeToLive: LOOKUP_TTL_MS,
        lookup: findHostCommand,
      })
      // What one help run and a package lookup found for each build of a program, so a
      // file is run again only once it changes
      const facts = yield* Cache.make({
        capacity: CACHE_CAPACITY,
        lookup: ({ hostProgram, path, file }: ProgramFile) =>
          Effect.gen(function* () {
            const found = releaseSource(file, yield* appUserData, hostProgram)
            const [help, origin] = yield* Effect.all(
              [
                runHelp(path, helpArgs(hostProgram)),
                found ? Effect.succeed(found) : readSource(file, hostProgram),
              ],
              { concurrency: 'unbounded' },
            )
            const version = yield* readProgramVersion(hostProgram, path, help, origin)
            return programFacts(hostProgram, help, origin, version)
          }),
      })
      // The route picked for each host program and the program on PATH, trusted for ROUTE_TTL_MS
      const routes = yield* Cache.make({
        capacity: CACHE_CAPACITY,
        timeToLive: ROUTE_TTL_MS,
        lookup: ({
          hostProgram,
          program,
        }: {
          hostProgram: HostProgram
          program: HostFacts['program']
        }) =>
          Effect.map(hostFacts(hostProgram, program), (found) =>
            pickInstallRoute(hostProgram, found),
          ),
      })
      // The install running, or the last that failed or was cancelled, by command
      const installs = new Map<string, HostProgramInstall>()
      let current: InstallJob | null = null
      // The progress announcement waiting out ANNOUNCE_INTERVAL_MS, and when the last one went
      const pending = yield* FiberHandle.make<void>()
      let lastAnnounce = 0

      /** Where `hostProgram` stands. See `query`. */
      const stateOf = Effect.fnUntraced(function* (hostProgram: HostProgram) {
        const stored = installs.get(hostProgram.command)
        // The files change under a running install, so it is not run until the install ends
        const running = stored?.state === 'running'
        const job = current?.hostProgram.command === hostProgram.command ? current : null
        const install =
          stored && running && job
            ? { ...stored, cancellable: !(yield* uncancellable(job)) }
            : stored
        const path = yield* Cache.get(lookups, hostProgram.command)
        const state: HostProgramState = {
          installed: path !== undefined,
          ...(install && { install }),
        }
        // Its source, version, and what its help run said; fields it does not know are left out
        const found = path && !running ? yield* inspect(hostProgram, path) : undefined
        if (found) Object.assign(state, found)
        if (!state.installed || state.broken || state.unusable || running) {
          // A program on PATH is updated through its own package, never replaced by another build
          const program =
            path && found ? { source: found.source, inNixProfile: inNixProfile(path) } : undefined
          const choice = yield* Cache.get(routes, { hostProgram, program })
          if ('route' in choice) state.route = choice.route
          else state.unsupported = choice.unsupported
        }
        return state
      })

      /**
       * What one help run and one package lookup found for the program at `path`,
       * kept until the file changes. `fresh` runs them again whatever is kept, as after
       * an install: a package can replace the program behind a launcher at `path` and
       * leave the launcher as it was.
       */
      const inspect = Effect.fnUntraced(function* (
        hostProgram: HostProgram,
        path: string,
        fresh = false,
      ) {
        const program = yield* programFile(hostProgram, path)
        if (!program) return undefined
        return yield* fresh ? Cache.refresh(facts, program) : Cache.get(facts, program)
      })

      // Drops what is remembered about a command, so the next read looks again
      const forget = Effect.fnUntraced(function* (command: string) {
        yield* Cache.invalidate(lookups, command)
        // A copy, as reading the keys drops expired entries from under the loop
        for (const key of Array.from(yield* Cache.keys(routes))) {
          if (key.hostProgram.command === command) yield* Cache.invalidate(routes, key)
        }
      })

      /**
       * Starts installing `hostProgram`, and answers once it has started. The one
       * install slot is taken before looking, so a second call meanwhile is turned
       * away, and it is given back when no install starts, refused or interrupted.
       */
      const start = (kind: 'install' | 'reinstall', hostProgram: HostProgram) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            if (current) {
              return yield* new HostProgramRefused({
                message: `${current.hostProgram.label} is being installed already.`,
              })
            }
            const job: InstallJob = { hostProgram, cancelled: false }
            current = job
            const how = yield* restore(routeOf(kind, hostProgram)).pipe(
              Effect.onError(() =>
                Effect.sync(() => {
                  current = null
                }),
              ),
            )
            // Running from now, so `query` shows it as soon as this answers
            installs.set(hostProgram.command, {
              kind: how.kind,
              route: how.route,
              state: 'running',
              phase: 'starting',
              output: [],
              startedAt: yield* Clock.currentTimeMillis,
            })
            yield* Effect.forkIn(runJob(job, how.kind, how.route), scope)
            return { success: true }
          }),
        )

      // The route an install of `hostProgram` takes and whether it is a reinstall, or why there is none
      const routeOf = Effect.fnUntraced(function* (
        kind: 'install' | 'reinstall',
        hostProgram: HostProgram,
      ) {
        yield* forget(hostProgram.command)
        const state = yield* stateOf(hostProgram)
        if (kind === 'install' && state.installed && !state.broken && !state.unusable) {
          return yield* new HostProgramRefused({
            message: `${hostProgram.label} is already installed.`,
          })
        }
        if (!state.route) {
          return yield* new HostProgramRefused({
            message: state.unsupported ?? `${hostProgram.label} cannot be installed.`,
          })
        }
        // An install of a program already on PATH updates its package, which is a reinstall
        const how: 'install' | 'reinstall' = state.installed ? 'reinstall' : kind
        return { kind: how, route: state.route }
      })

      /**
       * Stops the running install's step, unless it cannot be stopped (`uncancellable`).
       * Answers once the step's processes are signalled; the job records how it ended.
       */
      const cancel = Effect.fnUntraced(function* (hostProgram: HostProgram) {
        const job = current
        if (!job || job.hostProgram.command !== hostProgram.command) {
          return yield* new HostProgramRefused({
            message: `${hostProgram.label} is not being installed.`,
          })
        }
        // A second Cancel finds it being cancelled already
        if (job.cancelled) return { success: true }
        const refusal = yield* uncancellable(job)
        if (refusal) return yield* new HostProgramRefused({ message: refusal })
        job.cancelled = true
        yield* announce(true)
        if (job.download) yield* Fiber.interrupt(job.download)
        const step = job.child
        // Between steps the next one does not start. A step runs in its own process
        // group, so its children stop with it
        if (step?.pid !== undefined && !(yield* step.kill('SIGTERM'))) {
          job.cancelled = false
          return yield* new HostProgramRefused({ message: ROOT_RUNNING })
        }
        return { success: true }
      })

      /**
       * Why Cancel cannot stop `job` now, or undefined when it can: the packages are
       * in and the app is checking the host program, or a step's process runs as root
       * (pkexec, or pacman under it), which the app cannot signal.
       */
      const uncancellable = Effect.fnUntraced(function* (job: InstallJob) {
        if (job.cancelled) return `${job.hostProgram.label} is being cancelled.`
        if (installs.get(job.hostProgram.command)?.phase === 'verifying') {
          return `${job.hostProgram.label} is installed, and the app is checking that it starts. It cannot be cancelled now.`
        }
        const pid = job.child?.pid
        if (job.step?.file === ELEVATE) return ROOT_RUNNING
        if (pid !== undefined && (yield* groupProcesses(pid)).some((entry) => entry.elevated)) {
          return ROOT_RUNNING
        }
        return undefined
      })

      /** Runs `job`'s install by `route` to its end, and records how it ended. */
      const runJob = (job: InstallJob, kind: 'install' | 'reinstall', route: InstallRoute) => {
        const { command } = job.hostProgram
        const end = (change: Partial<HostProgramInstall>) =>
          Effect.sync(() => update(command, (install) => ({ ...install, ...change })))
        return Effect.gen(function* () {
          yield* announce(true)
          const ended =
            route.method === 'release'
              ? yield* runRelease(job, route)
              : yield* runSteps(job, installSteps(route, kind), route)
          const failure = yield* verify(job.hostProgram, ended)
          // Installed, and the app can use it: nothing is left to show
          if (failure === undefined) installs.delete(command)
          else yield* new InstallFailed({ message: failure })
        }).pipe(
          Effect.catchTags({
            InstallCancelled: () => end({ state: 'cancelled' }),
            InstallFailed: ({ message }) => end({ state: 'failed', error: message }),
          }),
          // A bug ends the install too, with its message, so it never shows as running
          Effect.catchDefect((defect) =>
            Effect.logError(`Installing ${command} failed`, defect).pipe(
              Effect.andThen(end({ state: 'failed', error: toError(defect).message })),
            ),
          ),
          Effect.ensuring(
            Effect.suspend(() => {
              if (current === job) current = null
              return announce(true)
            }),
          ),
        )
      }

      /**
       * Runs `steps` in turn, and answers how their processes ended, for the
       * messages after them. Fails with `InstallFailed` when a step fails, and with
       * `InstallCancelled` when Cancel stopped a step before the package manager
       * changed anything.
       */
      const runSteps = Effect.fnUntraced(function* (
        job: InstallJob,
        steps: readonly InstallStep[],
        route: InstallRoute,
      ) {
        const { command } = job.hostProgram
        for (const step of steps) {
          if (job.cancelled) return yield* new InstallCancelled()
          const { pid, exit } = yield* runStep(job, step)
          if (job.cancelled) {
            // Cancelled only when nothing it started ran on, and it did not finish first
            const outlived = pid !== undefined && (yield* waitForGroup(pid))
            if (!outlived && exit.code !== 0) return yield* new InstallCancelled()
            // What the package manager did is the outcome, so the app checks the host program as usual
            return outlived
              ? `${route.tool} was cancelled, but the package manager ran on as root`
              : `${route.tool} finished`
          }
          if (exit.code !== 0 && !step.optional) {
            const output = installs.get(command)?.output ?? []
            return yield* new InstallFailed({ message: installFailure({ step, exit, output }) })
          }
        }
        return `${route.tool} finished`
      })

      /**
       * Downloads the latest release of `route.package`, checks it against its
       * published SHA-256, unpacks it, checks that it starts and that the app can
       * drive it, and makes it the build the app runs (`activateRelease`). Cancel
       * stops the download or the unpacking and leaves the build that was there.
       * Answers and fails as `runSteps` does.
       */
      const runRelease = Effect.fnUntraced(function* (job: InstallJob, route: InstallRoute) {
        const { hostProgram } = job
        const { command } = hostProgram
        const folder = releaseFolder(yield* appUserData, hostProgram)
        const build = yield* untilCancelled(
          job,
          Effect.gen(function* () {
            yield* say(command, `Looking for the latest ${route.package} release`, 'resolving')
            const found = yield* findReleaseBuild(hostProgram)
            yield* onDisk(() => fs.mkdir(folder, { recursive: true }))
            yield* say(
              command,
              `Downloading ${found.name} from ${route.package} ${found.tag}`,
              'downloading',
            )
            const file = archiveFile(folder, found)
            yield* downloadRelease({
              build: found,
              file,
              onProgress: (progress) =>
                Effect.suspend(() => {
                  update(command, (install) => ({ ...install, progress }))
                  return announce(false)
                }),
            }).pipe(Effect.onError(() => removeFiles(file)))
            return found
          }),
        ).pipe(
          Effect.catchTag('DownloadFailed', ({ message }) =>
            Effect.fail(
              new InstallFailed({
                message: `Could not download ${hostProgram.label} from ${route.package}: ${message}`,
              }),
            ),
          ),
        )

        const archive = archiveFile(folder, build)
        const staging = stagingFolder(folder, build.tag)
        return yield* Effect.gen(function* () {
          yield* removeFiles(staging)
          yield* onDisk(() => fs.mkdir(staging, { recursive: true }))
          yield* say(command, `Unpacking ${build.name}`, 'installing')
          yield* runSteps(job, [unpackStep(archive, staging)], route)
          // Checked where it was unpacked, so a build that cannot run never replaces one that can
          const program = nodePath.join(staging, command)
          const found = (yield* findHostCommand(program))
            ? yield* inspect(hostProgram, program, true)
            : undefined
          const refused = !found
            ? `${build.name} has no ${command} the app can run.`
            : found.broken
              ? `${build.name} does not start: ${found.broken}`
              : found.unusable && `${build.name} cannot be used. ${found.unusable}`
          if (refused) return yield* new InstallFailed({ message: refused })
          yield* onDisk(() => activateRelease(folder, build.tag, staging))
          return `${build.name} was installed`
        }).pipe(
          Effect.catchTag('DownloadFailed', ({ message }) =>
            Effect.fail(
              new InstallFailed({ message: `Could not install ${build.name}: ${message}` }),
            ),
          ),
          // Gone before the install says how it ended
          Effect.ensuring(Effect.andThen(removeFiles(archive), removeFiles(staging))),
        )
      })

      // `work`, which Cancel interrupts, waiting for what it has open to close
      const untilCancelled = Effect.fnUntraced(function* <A, E>(
        job: InstallJob,
        work: Effect.Effect<A, E>,
      ) {
        if (job.cancelled) return yield* new InstallCancelled()
        const download = yield* Effect.forkChild(work)
        job.download = download
        const exit = yield* Fiber.await(download)
        job.download = undefined
        // One that finished first is kept: `runSteps` turns the cancelled install away, and its files go
        if (job.cancelled && Exit.isFailure(exit)) return yield* new InstallCancelled()
        return yield* exit
      })

      // Adds a line of the app's own to the install's output, at the start of `phase`
      const say = Effect.fnUntraced(function* (
        command: string,
        line: string,
        phase: HostProgramInstall['phase'],
      ) {
        update(command, ({ progress: _done, ...install }) => ({
          ...install,
          phase,
          output: [...install.output, line].slice(-OUTPUT_LINES),
        }))
        yield* announce(true)
      })

      // Runs one step in its own process group, feeding what it writes to the install
      const runStep = Effect.fnUntraced(
        function* (job: InstallJob, step: InstallStep) {
          const child = yield* hostProcess(step.file, step.args, {
            detached: true,
            env: { ...process.env, LC_ALL: 'C', TERM: 'dumb' },
          })
          job.step = step
          job.child = child
          yield* child.output.pipe(
            Stream.runForEach(({ text }) => readOutput(job.hostProgram.command, text)),
          )
          const { code, signal, error } = yield* child.exit
          const exit: StepExit = { code, signal, ...(error && { error: error.message }) }
          return { pid: child.pid, exit }
        },
        (running, job) =>
          running.pipe(
            Effect.ensuring(
              Effect.sync(() => {
                job.step = undefined
                job.child = undefined
              }),
            ),
            Effect.scoped,
          ),
      )

      // What the step wrote: each line joins the install's output, and one that names a new phase is announced at once
      const readOutput = Effect.fnUntraced(function* (command: string, text: string) {
        for (const line of outputLines(text)) {
          const phase = installs.get(command)?.phase
          update(command, (install) => readInstallLine(install, line))
          yield* announce(installs.get(command)?.phase !== phase)
        }
      })

      /**
       * The packages are in: looks at the host program they left, and answers why the app
       * cannot use it (not on PATH, it does not start, or the app cannot drive it), or
       * undefined when it can. `ended` says how the package manager ended.
       */
      const verify = Effect.fnUntraced(function* (hostProgram: HostProgram, ended: string) {
        const { command } = hostProgram
        update(command, ({ progress: _done, ...install }) => ({ ...install, phase: 'verifying' }))
        yield* announce(true)
        yield* forget(command)
        const path = yield* Cache.get(lookups, command)
        if (!path) {
          return `${ended}, but ${command} is still not on PATH. Restart the app if it was installed somewhere new.`
        }
        // Run again, whatever is kept: the program behind a launcher can change while the launcher does not
        const found = yield* inspect(hostProgram, path, true)
        if (found?.broken) return `${command} was installed, but it does not start: ${found.broken}`
        if (found?.unusable) {
          return `${command} was installed, but the app cannot use it. ${found.unusable}`
        }
        return undefined
      })

      function update(
        command: string,
        change: (install: HostProgramInstall) => HostProgramInstall,
      ): void {
        const install = installs.get(command)
        if (install) installs.set(command, change(install))
      }

      const emit = Effect.gen(function* () {
        lastAnnounce = yield* Clock.currentTimeMillis
        notify()
      })

      // Announces the providers: at once for a new phase or an ending, otherwise at most
      // once per interval, the last of them when it ends
      const announce = Effect.fnUntraced(function* (now: boolean) {
        const wait = lastAnnounce + ANNOUNCE_INTERVAL_MS - (yield* Clock.currentTimeMillis)
        if (now || wait <= 0) {
          // At once, and the one waiting is no longer needed
          yield* FiberHandle.clear(pending)
          yield* emit
        } else {
          yield* FiberHandle.run(pending, Effect.delay(emit, wait), { onlyIfMissing: true })
        }
      })

      return HostProgramService.of({
        query: (hostPrograms) =>
          Effect.forEach(
            hostPrograms,
            (hostProgram) =>
              Effect.map(stateOf(hostProgram), (state) => [hostProgram.command, state] as const),
            { concurrency: 'unbounded' },
          ).pipe(Effect.map((entries) => new Map(entries))),
        mutate: (action) =>
          (action.kind === 'cancel'
            ? cancel(action.hostProgram)
            : start(action.kind, action.hostProgram)
          ).pipe(
            Effect.catchTag('HostProgramRefused', ({ message }) =>
              Effect.succeed<MutationResult>({ success: false, error: message }),
            ),
          ),
      })
    })

  static readonly layer = Layer.effect(HostProgramService, HostProgramService.make())
}
