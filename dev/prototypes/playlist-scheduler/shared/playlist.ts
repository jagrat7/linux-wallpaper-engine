/** Pure helpers every candidate shares. */

export type Phase = 'applying' | 'waiting' | 'paused'

export interface Session {
  screen: string
  playlistId: string
  revision: number
  sequence: string[]
  position: number
  phase: Phase
  dueAt: number | null
  remainingMs: number | null
  delayMs: number
}

/** A switch that has been saved and not yet confirmed by the renderer. */
export interface Intent {
  screen: string
  playlistId: string
  revision: number
  wallpaperId: string
}

export interface Stale {
  stale: true
  /** The revision the row has now, or null when the session is gone. */
  current: number | null
}

export const isStale = (value: object): value is Stale => 'stale' in value

/** `playlists.delay` is in minutes whatever `time_unit` says (the engine's format). */
export const delayMs = (delayMinutes: number) => Math.round(delayMinutes * 60_000)

export const stepPosition = (position: number, by: number, length: number) =>
  (((position + by) % length) + length) % length

export type Recovery =
  /** The switch was saved but maybe not shown. Show it again, same revision. */
  | { kind: 'reapply' }
  /** The current item was showing and its time is not up. Show it again, then wait the rest. */
  | { kind: 'restore-and-wait'; remainingMs: number }
  /** The deadline passed while the app was down. Switch once now; never replay missed switches. */
  | { kind: 'switch-now' }
  | { kind: 'restore-paused' }

/** What a session needs after a restart, from its saved row alone. */
export function planRecovery(session: Session, now: number): Recovery {
  switch (session.phase) {
    case 'applying':
      return { kind: 'reapply' }
    case 'paused':
      return { kind: 'restore-paused' }
    case 'waiting': {
      const remainingMs = (session.dueAt ?? now) - now
      return remainingMs > 0 ? { kind: 'restore-and-wait', remainingMs } : { kind: 'switch-now' }
    }
  }
}
