import { constants as fsConstants } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { spawn, exec, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { promisify } from 'node:util'
import {
  Data,
  Deferred,
  Effect,
  Exit,
  Predicate,
  Queue,
  Stream,
  type Cause,
  type Scope,
} from 'effect'
import type { Backend } from '@wallpaperx/contracts/provider'
import { IMAGE_FILE_EXTENSIONS } from '@wallpaperx/contracts/wallpaper'

const execPromise = promisify(exec)
const execFilePromise = promisify(execFile)

export const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Spawn a command. Kept as a wrapper so services share one spawn seam that tests can mock.
 */
export const hostSpawn = (
  command: string,
  args: string[],
  options: SpawnOptions = {},
): ChildProcess => spawn(command, args, options)

/**
 * Promisified exec. The command runs through a shell, so only pass trusted input.
 */
export const hostExecAsync = (command: string): Promise<{ stdout: string; stderr: string }> =>
  execPromise(command)

/**
 * Promisified execFile. The command is never run through a shell: arguments
 * are passed verbatim as an argv array, so inputs containing shell
 * metacharacters can't inject commands.
 */
export const hostExecFileAsync = (
  file: string,
  args: string[],
): Promise<{ stdout: string; stderr: string }> => execFilePromise(file, args)

/** Whether `file` has an extension in `IMAGE_FILE_EXTENSIONS`, ignoring case. */
export const isImageFile = (file: string): boolean =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === path.extname(file).toLowerCase())

/** Whether something is at `target` on disk. */
export const fileExists = (target: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    fs.access(target).then(
      () => true,
      () => false,
    ),
  )

/**
 * Where `command` is, found the way `spawn` finds it: a path is checked as it
 * is, a bare name in each `PATH` folder in turn. A copy without execute
 * permission is passed over, as `spawn` would. Undefined when there is none.
 */
export const resolveHostCommand = async (command: string): Promise<string | undefined> => {
  const candidates = command.includes('/')
    ? [command]
    : (process.env.PATH ?? '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((folder) => path.join(folder, command))
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) return candidate
  }
  return undefined
}

/** Whether `command` names a file this process can run; see `resolveHostCommand`. */
export const hostCommandExists = async (command: string): Promise<boolean> =>
  (await resolveHostCommand(command)) !== undefined

const isExecutableFile = async (file: string): Promise<boolean> => {
  try {
    if (!(await fs.stat(file)).isFile()) return false
    await fs.access(file, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

// ── The same, as Effects ────────────────────────────────────────────────────

/** `resolveHostCommand` as an Effect: where `command` is on PATH, or undefined. */
export const findHostCommand = (command: string): Effect.Effect<string | undefined> =>
  Effect.promise(() => resolveHostCommand(command))

/**
 * A program `hostExecFile` ran that could not start or exited with an error.
 * `stdout` and `stderr` hold what it wrote before it ended.
 */
export class HostCommandFailed extends Data.TaggedError('HostCommandFailed')<{
  readonly message: string
  readonly file: string
  readonly args: readonly string[]
  readonly stdout: string
  readonly stderr: string
  readonly cause: unknown
}> {}

/**
 * `hostExecFileAsync` as an Effect: runs `file` with `args`, never through a
 * shell, and answers what it wrote. Interrupting it stops the program.
 */
export const hostExecFile = (
  file: string,
  args: readonly string[],
): Effect.Effect<{ stdout: string; stderr: string }, HostCommandFailed> =>
  Effect.tryPromise({
    try: (signal) => execFilePromise(file, [...args], { signal, encoding: 'utf8' }),
    catch: (cause) =>
      new HostCommandFailed({
        message: `${file} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
        file,
        args,
        stdout: written(cause, 'stdout'),
        stderr: written(cause, 'stderr'),
        cause,
      }),
  })

// What a failed program wrote, which execFile puts on its error
const written = (cause: unknown, stream: 'stdout' | 'stderr'): string =>
  Predicate.hasProperty(cause, stream) && typeof cause[stream] === 'string' ? cause[stream] : ''

/** How a process `hostProcess` started ended. */
export interface HostExit {
  code: number | null
  signal: NodeJS.Signals | null
  /** Why it could not be started, such as a missing program or ELF interpreter. */
  error?: NodeJS.ErrnoException
}

/** A piece of what a process `hostProcess` started wrote, and where it wrote it. */
export interface HostOutput {
  from: 'stdout' | 'stderr'
  text: string
}

/** A process `hostProcess` started. */
export interface HostProcess {
  /** Its pid, and its process group's when it was started `detached`. Undefined when it never started. */
  readonly pid: number | undefined
  /** What it writes to stdout and stderr, as it arrives. It ends once the process has closed; read it once. */
  readonly output: Stream.Stream<HostOutput>
  /** How it ended, once it has exited and closed stdout and stderr. */
  readonly exit: Effect.Effect<HostExit>
  /**
   * Sends `signal` to it, or to its whole process group when it was started
   * `detached`, as it leads one then. False when nothing was signalled: it has
   * ended, or no process in its group can be signalled by this one.
   */
  readonly kill: (signal: NodeJS.Signals) => Effect.Effect<boolean>
}

/**
 * Starts `command` with `args`, never through a shell, with stdout and stderr
 * piped, as a scoped resource. When its scope closes before the process has
 * closed, as when the fiber that started it is interrupted, the process is sent
 * `SIGTERM`, and with `detached` its whole process group is.
 */
export const hostProcess = (
  command: string,
  args: readonly string[],
  options: Omit<SpawnOptions, 'stdio'> = {},
): Effect.Effect<HostProcess, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.gen(function* () {
      const output = yield* Queue.unbounded<HostOutput, Cause.Done>()
      const closed = yield* Deferred.make<HostExit>()
      const child = hostSpawn(command, [...args], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
      let error: NodeJS.ErrnoException | undefined
      child.stdout?.on('data', (chunk: Buffer) => {
        Queue.offerUnsafe(output, { from: 'stdout', text: chunk.toString() })
      })
      child.stderr?.on('data', (chunk: Buffer) => {
        Queue.offerUnsafe(output, { from: 'stderr', text: chunk.toString() })
      })
      child.on('error', (cause) => {
        error = cause
      })
      child.on('close', (code, signal) => {
        Queue.endUnsafe(output)
        Deferred.doneUnsafe(closed, Exit.succeed({ code, signal, ...(error && { error }) }))
      })
      const kill = (signal: NodeJS.Signals) =>
        Effect.sync(() => {
          if (child.pid === undefined) return false
          if (!options.detached) return child.kill(signal)
          try {
            process.kill(-child.pid, signal)
            return true
          } catch {
            return false
          }
        })
      return {
        process: {
          pid: child.pid,
          output: Stream.fromQueue(output),
          exit: Deferred.await(closed),
          kill,
        } satisfies HostProcess,
        closed,
      }
    }),
    ({ process, closed }) =>
      Deferred.isDoneUnsafe(closed) ? Effect.void : Effect.asVoid(process.kill('SIGTERM')),
  ).pipe(Effect.map(({ process }) => process))

// ── Backends the app downloads ──────────────────────────────────────────────

/** The link in a backend's `releaseFolder` to the build the app runs. */
export const RELEASE_CURRENT = 'current'

/** Where the app keeps the builds of `backend` it downloads: `<userData>/backends/<command>`. */
export const releaseFolder = (userData: string, backend: Backend): string =>
  path.join(userData, 'backends', backend.command)

/**
 * `value` (a PATH value) with the downloaded build of each backend in `backends`
 * that has a release ahead of every other folder, so the bare command finds it
 * first, in a lookup and a spawn alike. The folder is there before any download;
 * PATH skips a folder that is missing. Listed once, however often it is called.
 */
export const withReleaseFolders = (
  value: string | undefined,
  userData: string,
  backends: readonly Backend[],
): string => {
  const folders = backends
    .filter((backend) => backend.packages.release)
    .map((backend) => path.join(releaseFolder(userData, backend), RELEASE_CURRENT))
  const rest = (value ?? '')
    .split(path.delimiter)
    .filter((entry) => entry && !folders.includes(entry))
  return [...new Set(folders), ...rest].join(path.delimiter)
}
