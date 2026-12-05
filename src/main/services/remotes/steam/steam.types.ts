export type SteamworksModule = typeof import('steamworks.js')
export type SteamClient = ReturnType<SteamworksModule['init']>

export interface SteamWorkshopClient {
  workshop: Pick<
    SteamClient['workshop'],
    'getAllItems' | 'subscribe' | 'unsubscribe' | 'download' | 'downloadInfo' | 'state'
  >
}

export interface SteamRemoteDeps {
  initClient: () => Promise<SteamWorkshopClient>
  isSteamRunning: () => Promise<boolean>
  emitStatusChange: () => void
  reconnectIntervalMs: number
  downloadPollIntervalMs: number
  downloadIdleTimeoutMs: number
}

export interface TrackedDownload {
  current: number
  total: number
  lastProgressAt: number
}
