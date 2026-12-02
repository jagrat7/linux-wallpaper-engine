/** What the Wallhaven remote talks to; tests pass their own. */
export interface WallhavenRemoteDeps {
  fetch: typeof fetch
  /** The folder downloads land in, which the Wallhaven provider reads. */
  folder: () => string | Promise<string>
  emitStatusChange: () => void
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** How long an API call may take, answer included. */
  timeoutMs: number
}

/** A download in progress. */
export interface WallhavenDownload {
  current: number
  total: number
  abort: AbortController
}

/** Why Wallhaven cannot be used, until when. */
export interface WallhavenOutage {
  message: string
  until: number
  /** Outages in a row, which lengthen the next one. */
  strikes: number
}
