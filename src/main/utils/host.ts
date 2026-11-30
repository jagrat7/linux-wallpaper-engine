import { constants as fsConstants } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { spawn, exec, execFile, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { promisify } from 'node:util'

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
 * Whether `command` names a file this process can run, found the way `spawn`
 * finds it: a path is checked as it is, a bare name in each `PATH` folder in turn.
 * A copy without execute permission is passed over, as `spawn` would.
 */
export const hostCommandExists = async (command: string): Promise<boolean> => {
  const candidates = command.includes('/')
    ? [command]
    : (process.env.PATH ?? '')
        .split(path.delimiter)
        .filter(Boolean)
        .map((folder) => path.join(folder, command))
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) return true
  }
  return false
}

const isExecutableFile = async (file: string): Promise<boolean> => {
  try {
    if (!(await fs.stat(file)).isFile()) return false
    await fs.access(file, fsConstants.X_OK)
    return true
  } catch {
    return false
  }
}

// How long a PATH lookup is trusted, so frequent library reads don't each spawn a shell
const COMMAND_CHECK_TTL_MS = 5000
const commandChecks = new Map<string, { at: number; installed: Promise<boolean> }>()

/**
 * Whether each of `commands` is on PATH, by name. One lookup per command is
 * shared for a few seconds, so a backend installed meanwhile shows up soon after.
 */
export const commandsInstalled = async (
  commands: readonly string[],
): Promise<Map<string, boolean>> => {
  const now = Date.now()
  const results = await Promise.all(
    [...new Set(commands)].map(async (command) => {
      let check = commandChecks.get(command)
      if (!check || now - check.at > COMMAND_CHECK_TTL_MS) {
        check = { at: now, installed: hostCommandExists(command) }
        commandChecks.set(command, check)
      }
      return [command, await check.installed] as const
    }),
  )
  return new Map(results)
}
