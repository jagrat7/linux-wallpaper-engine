export type StartFailureReason = 'missing-backend' | 'exited-early' | 'failed'

export type StartResult =
  | { ok: true; sessions: RenderSession[] }
  | { ok: false; reason: StartFailureReason; message?: string }

/** One running backend, with the functions that control it. */
export interface RenderSession {
  readonly screens: readonly string[]
  /**
   * Stops the backend and resolves once it has exited, or after a bounded wait if the
   * process lingers. `onExit` is never called for it afterwards.
   */
  stop(): Promise<void>
  /** Both missing when the backend cannot pause. False if it could not be reached. */
  pause?(): Promise<boolean>
  resume?(): Promise<boolean>
}
