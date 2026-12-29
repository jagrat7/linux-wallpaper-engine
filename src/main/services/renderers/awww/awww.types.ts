import type { ChildProcess } from 'node:child_process'

/** The one `awww-daemon` the renderer runs, and the screens it draws for the supervisor. */
export interface AwwwDaemon {
  proc: ChildProcess
  /** Each screen it draws, with the `onExit` of the start that drew it. */
  screens: Map<string, (screens: readonly string[]) => void>
  /** The `awww` arguments that drew what each of them shows, to draw it again. */
  drawn: Map<string, string[]>
  /** Its last lines on stderr, for a failed start. */
  output: string[]
}

/** How starting the daemon went. */
export type DaemonStart = { ok: true; daemon: AwwwDaemon } | { ok: false; message: string }

/** How one `awww` client call went. */
export interface ClientRun {
  ok: boolean
  /** What it wrote on stderr when it failed. */
  message?: string
}
