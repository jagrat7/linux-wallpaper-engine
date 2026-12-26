import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  nativeTheme,
  Notification,
  Tray,
  type NativeImage,
} from 'electron'
import { Effect, Stream, type Fiber } from 'effect'
import { serviceOf, type AppRuntime } from '../runtime'
import { InvalidationService } from '../services/invalidation'
import { RotationService } from '../services/rotation/rotation'
import { SupervisorService } from '../services/supervisor/supervisor'
import { APP_NAME } from '@wallpaperx/contracts/app'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'
import { PlaylistRpcs } from '../../shared/rpc/playlist'
import { WallpaperRpcs } from '../../shared/rpc/wallpaper'
import { inProcessCaller } from '../rpc/client'
import { PlaylistHandlers } from '../rpc/routes/playlist'
import { WallpaperHandlers } from '../rpc/routes/wallpaper'
import { resolveAssetPath } from './assets'
import { startTray } from './tray-startup'

export interface AppTray {
  /** Create the tray once the bar can show it (the StatusNotifier startup retry). No-op if it exists or is on its way. */
  ensure: () => void
  /** Rebuild the context menu from current playback state / theme. No-op without a tray. */
  refreshMenu: () => void
  /** Stop any pending startup retry and destroy the tray. */
  dispose: () => void
}

interface AppTrayOptions {
  mainWindow: BrowserWindow
  appIcon: NativeImage
  isQuitting: () => boolean
  /** The app's runtime, whose services the tray reads and acts through. */
  runtime: AppRuntime
}

// Standard tray icon size (22x22 ensures pixmap data is sent via SNI on Wayland)
const TRAY_ICON_SIZE = 22

// Menu icons follow the system theme so they stay legible on the bar's menu background
const trayMenuIcon = (name: string) =>
  nativeImage.createFromPath(
    resolveAssetPath(`tray/${nativeTheme.shouldUseDarkColors ? 'dark' : 'light'}/${name}.png`),
  )

// Tray actions have no other feedback surface — report failed results and
// thrown errors as a desktop notification so they aren't silent no-ops
const runTrayAction = async (
  action: () => Promise<{ success: boolean; error?: string }>,
  fallback: string,
): Promise<void> => {
  let error: string | undefined
  try {
    const result = await action()
    if (result.success) return
    error = result.error
  } catch (err) {
    error = err instanceof Error ? err.message : undefined
  }
  new Notification({ title: APP_NAME, body: error ?? fallback }).show()
}

/**
 * Owns the system tray: the tray icon, the live context menu
 * (pause/resume/random/stop), the StatusNotifier startup retry, and the
 * theme- and playback-state-driven menu refreshes.
 */
export const createAppTray = ({
  mainWindow,
  appIcon,
  isQuitting,
  runtime,
}: AppTrayOptions): AppTray => {
  const supervisor = serviceOf(runtime, SupervisorService)
  const rotation = serviceOf(runtime, RotationService)
  const invalidation = serviceOf(runtime, InvalidationService)
  // The tray asks for what the UI asks for, through the same handlers (ADR 0007)
  const call = inProcessCaller(WallpaperRpcs, WallpaperHandlers, runtime)
  const callPlaylist = inProcessCaller(PlaylistRpcs, PlaylistHandlers, runtime)
  // Ends playlists too
  const stopAllWallpapers = () => call('wallpaper.stopWalpaper', {})
  let tray: Tray | null = null
  let startup: Fiber.Fiber<void> | null = null
  const trayIcon = appIcon.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE })

  const toggleMainWindow = (): void => {
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    } else if (!mainWindow.isFocused()) {
      mainWindow.focus()
    }
  }

  // Tray menu reflects live playback state; rebuilt whenever it changes.
  // Pause/resume/stop work for playlists too: pausing one stops its clock as well.
  // Next and previous show while one plays.
  const buildTrayContextMenu = () => {
    // A screen kept without a backend, such as after a missing backend, is not playing
    const screens = [...supervisor.screens().values()].filter((screen) => screen.live)
    const hasActive = screens.length > 0
    const hasPaused = screens.some((screen) => screen.paused)
    const hasUnpaused = screens.some((screen) => !screen.paused)

    return Menu.buildFromTemplate([
      {
        label: 'Toggle App',
        icon: trayMenuIcon('toggle-app'),
        click: () => toggleMainWindow(),
      },
      { type: 'separator' },
      {
        label: 'Pause Wallpaper',
        icon: trayMenuIcon('pause'),
        enabled: hasUnpaused,
        click: () => runTrayAction(() => call('wallpaper.pause', {}), 'Failed to pause wallpapers'),
      },
      {
        label: 'Resume Wallpaper',
        icon: trayMenuIcon('play'),
        enabled: hasPaused,
        click: () =>
          runTrayAction(() => call('wallpaper.resume', {}), 'Failed to resume wallpapers'),
      },
      ...(rotation.rotations().size > 0
        ? [
            {
              label: 'Next Wallpaper',
              icon: trayMenuIcon('next'),
              click: () =>
                runTrayAction(
                  () => callPlaylist('playlist.step', { direction: 'next' }),
                  'Failed to show the next wallpaper',
                ),
            },
            {
              label: 'Previous Wallpaper',
              icon: trayMenuIcon('previous'),
              click: () =>
                runTrayAction(
                  () => callPlaylist('playlist.step', { direction: 'previous' }),
                  'Failed to show the previous wallpaper',
                ),
            },
          ]
        : []),
      {
        label: 'Random Wallpaper',
        icon: trayMenuIcon('shuffle'),
        click: () =>
          runTrayAction(() => call('wallpaper.random', {}), 'Failed to apply a random wallpaper'),
      },
      {
        label: 'Stop Wallpaper',
        icon: trayMenuIcon('stop'),
        enabled: hasActive,
        click: () => runTrayAction(stopAllWallpapers, 'Failed to stop wallpapers'),
      },
      { type: 'separator' },
      {
        label: 'Quit',
        icon: trayMenuIcon('quit'),
        click: () => {
          app.quit()
        },
      },
    ])
  }

  const refreshMenu = (): void => {
    if (tray !== null) {
      tray.setContextMenu(buildTrayContextMenu())
    }
  }

  // Initialize the system tray with context menu
  const initializeTray = (): void => {
    if (tray !== null) return
    tray = new Tray(trayIcon)

    tray.setToolTip(mainWindow.title)
    tray.setContextMenu(buildTrayContextMenu())
    tray.on('click', () => toggleMainWindow())
  }

  const ensure = (): void => {
    if (isQuitting() || tray !== null) return
    if (startup !== null && startup.pollUnsafe() === undefined) return
    startup = runtime.runFork(
      startTray({
        createTray: initializeTray,
        hasTray: () => tray !== null,
        shouldStop: isQuitting,
      }),
    )
  }

  // Keep the tray menu in sync with playback state (apply/stop/pause/resume)
  const menuRefresh = runtime.runFork(
    invalidation.subscribe.pipe(
      Stream.filter(isPlaybackInvalidationKey),
      Stream.runForEach(() => Effect.sync(refreshMenu)),
    ),
  )

  // Swap menu icon variants when the system theme flips between dark and light
  const handleThemeUpdated = () => refreshMenu()
  nativeTheme.on('updated', handleThemeUpdated)

  const dispose = (): void => {
    menuRefresh.interruptUnsafe()
    nativeTheme.off('updated', handleThemeUpdated)
    startup?.interruptUnsafe()
    startup = null
    if (tray) {
      tray.destroy()
      tray = null
    }
  }

  return { ensure, refreshMenu, dispose }
}
