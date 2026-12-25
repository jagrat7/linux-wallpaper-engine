import type { Effect, Fiber, FiberHandle } from 'effect'

export type SteamworksModule = typeof import('steamworks.js')
export type SteamClient = ReturnType<SteamworksModule['init']>

export interface SteamWorkshopClient {
  workshop: Pick<
    SteamClient['workshop'],
    'getAllItems' | 'subscribe' | 'unsubscribe' | 'download' | 'downloadInfo' | 'state'
  >
}

/** What the Steam remote is made with; tests pass their own. */
export interface SteamRemoteOptions {
  initClient: () => Promise<SteamWorkshopClient>
  isSteamRunning: () => Promise<boolean>
  emitStatusChange: () => void
  reconnectIntervalMs: number
  downloadPollIntervalMs: number
  downloadIdleTimeoutMs: number
}

/** What the remote runs on, made in the scope it is made in. */
export interface SteamRemoteDeps extends SteamRemoteOptions {
  /** Forks into the remote's scope, with the context it was made in. */
  fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
  /** Looks for the Steam process until the first connection. */
  reconnecting: FiberHandle.FiberHandle
  /** Watches that Steam still runs once connected. */
  watching: FiberHandle.FiberHandle
  /** Polls Steam for the progress of downloads. */
  polling: FiberHandle.FiberHandle
}

export interface TrackedDownload {
  current: number
  total: number
  lastProgressAt: number
}
