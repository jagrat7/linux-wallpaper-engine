import type { ChildProcess } from 'node:child_process'

/** A swaybg that has been spawned for one screen but not yet handed out in a session. */
export interface ImageLaunch {
  screen: string
  proc: ChildProcess
  /** Call once `start` hands the session out; exits before that are `start`'s to report. */
  handOut(): void
}
