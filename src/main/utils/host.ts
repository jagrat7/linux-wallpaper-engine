import * as fs from 'node:fs/promises'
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

export const hostCommandExists = async (command: string): Promise<boolean> => {
  try {
    await hostExecAsync(`command -v ${command}`)
    return true
  } catch {
    return false
  }
}

/** Whether `folder` is there on disk. */
export const folderExists = (folder: string): Promise<boolean> =>
  fs.access(folder).then(
    () => true,
    () => false,
  )
