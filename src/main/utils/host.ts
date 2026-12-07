import { constants as fsConstants } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { spawn, exec, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { promisify } from 'node:util'
import type { Backend } from '@wallpaperx/contracts/provider'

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
