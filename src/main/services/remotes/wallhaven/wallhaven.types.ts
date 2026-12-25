import type { Effect, Fiber, FiberHandle, FiberMap } from 'effect'
import type { HttpClient } from 'effect/http'
import type { MutationResult } from '@wallpaperx/contracts/wallpaper'

/** What the Wallhaven remote is made with; tests pass their own. */
export interface WallhavenRemoteOptions {
  /** The folder downloads land in, which the Wallhaven provider reads. */
  folder: () => string | Promise<string>
  emitStatusChange: () => void
  /** How long an API call may take, answer included. */
  timeoutMs: number
}

/** One answer from Wallhaven's API, read whole. */
export interface WallhavenAnswer {
  status: number
  body: string
  /** What its `Retry-After` header said, on a 429. */
  retryAfter: string | null
}

/** A download in progress. */
export interface WallhavenDownload {
  current: number
  total: number
}

/** Why Wallhaven cannot be used, while `active`. */
export interface WallhavenOutage {
  message: string
  /** Outages in a row, which lengthen the next one. An outage that ran out still counts. */
  strikes: number
  /** Whether it lasts yet. Its timer ends it. */
  active: boolean
}

/** What the remote runs on, made in the scope it is made in. */
export interface WallhavenRemoteDeps extends WallhavenRemoteOptions {
  client: HttpClient.HttpClient
  /** Forks into the remote's scope, with the context it was made in. */
  fork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
  /** The timer that ends the current outage. */
  outageTimer: FiberHandle.FiberHandle
  /** The downloads in progress, by wallpaper id, which `remove` interrupts. */
  downloads: FiberMap.FiberMap<string, MutationResult>
  /** Forks a download into `downloads`. */
  runDownload: (id: string, effect: Effect.Effect<MutationResult>) => Fiber.Fiber<MutationResult>
}
