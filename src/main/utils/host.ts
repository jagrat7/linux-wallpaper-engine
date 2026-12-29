import { constants as fsConstants } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { spawn, exec, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { promisify } from 'node:util'
import { Effect } from 'effect'
import { IMAGE_FILE_EXTENSIONS } from '@wallpaperx/contracts/wallpaper'

const execPromise = promisify(exec)
const execFilePromise = promisify(execFile)

export const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Where this copy of the app keeps what it can make again. */
export const appCacheHome = (env: NodeJS.ProcessEnv = process.env): string =>
  path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'linux-wallpaper-engine')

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
