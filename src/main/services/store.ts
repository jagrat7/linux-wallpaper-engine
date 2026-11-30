import Store from 'electron-store'
import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/contracts/app'
import type { ApplyWallpaperOptions } from '../../shared/contracts/wallpaper'

// Store schemas
export interface ActivePlaylistInfo {
  name: string
  screen: string
}

export interface ActiveWallpapersSchema {
  activeWallpapers: Record<string, ApplyWallpaperOptions>
  activePlaylists: Record<string, ActivePlaylistInfo>
  activePlaylist: ActivePlaylistInfo | null
  // Screens whose wallpaper process is currently frozen (SIGSTOP), survives restarts
  pausedScreens: string[]
  // Screen -> other screens sharing its process (needed after restart, when handles are gone)
  screenGroups: Record<string, string[]>
  // Wallpaper path -> last applied timestamp, drives the "recent" sort
  appliedHistory: Record<string, number>
}

class StoreService {
  private static instance: StoreService | null = null

  readonly settings: Store<AppSettings>
  readonly activeWallpapers: Store<ActiveWallpapersSchema>

  private constructor() {
    this.settings = new Store<AppSettings>({
      name: 'settings',
      defaults: DEFAULT_SETTINGS,
    })

    this.activeWallpapers = new Store<ActiveWallpapersSchema>({
      name: 'active-wallpapers',
      defaults: {
        activeWallpapers: {},
        activePlaylists: {},
        activePlaylist: null,
        pausedScreens: [],
        screenGroups: {},
        appliedHistory: {},
      },
    })
  }

  static getInstance(): StoreService {
    if (!StoreService.instance) {
      StoreService.instance = new StoreService()
    }
    return StoreService.instance
  }
}

export const storeService = StoreService.getInstance()
