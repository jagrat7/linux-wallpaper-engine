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
import { invalidationService } from '../services/invalidation'
import { wallpaperService } from '../services/wallpaper/wallpaper'
import { supervisorService } from '../services/supervisor/supervisor'
import { rotationService } from '../services/rotation/rotation'
import { Effect } from 'effect'
import { APP_NAME } from '@wallpaperx/contracts/app'
import { isPlaybackInvalidationKey } from '@wallpaperx/contracts/wallpaper'
import { resolveAssetPath } from './assets'
import { createTrayStartupRetry, type TrayStartupRetry } from './tray-startup'

export interface AppTray {
  /** Create the tray (with the StatusNotifier startup retry). No-op if it already exists. */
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

// Stops playlists too: their rotations end and their screens clear
const stopAllWallpapers = () => wallpaperService.stop()

// Every rotating screen shows its next or previous item now
const stepPlaylists = async (kind: 'next' | 'previous') => {
  const result = await Effect.runPromise(rotationService.dispatch({ kind }))
  if (result.changed.length > 0) invalidationService.emit('wallpaper.applied')
  return { success: result.failed.length === 0 }
}

/**
 * Owns the system tray: the tray icon, the live context menu
 * (pause/resume/random/stop), the StatusNotifier startup retry, and the
 * theme- and playback-state-driven menu refreshes.
 */
export const createAppTray = ({ mainWindow, appIcon, isQuitting }: AppTrayOptions): AppTray => {
  let tray: Tray | null = null
  let trayStartupRetry: TrayStartupRetry | null = null
  const trayIcon = appIcon.resize({ width: TRAY_ICON_SIZE, height: TRAY_ICON_SIZE })

  const toggleMainWindow = (): void => {
    if (!mainWindow.isVisible()) {
      mainWindow.show()
    } else if (!mainWindow.isFocused()) {
      mainWindow.focus()
    }
  }

  // Tray menu reflects live playback state; rebuilt whenever it changes.
  // Pause/resume/stop work for playlists too: pausing a rotating screen freezes
  // its backend and its rotation's clock. Next and previous show while one rotates.
  const buildTrayContextMenu = () => {
    // A screen kept without a backend, such as after a missing backend, is not playing
    const screens = [...supervisorService.screens().values()].filter((screen) => screen.live)
    const hasActive = screens.length > 0
    const hasPaused = screens.some((screen) => screen.paused)
    const hasUnpaused = screens.some((screen) => !screen.paused)
    const rotating = rotationService.rotations().size > 0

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
        click: () =>
          runTrayAction(() => wallpaperService.setPaused(true), 'Failed to pause wallpapers'),
      },
      {
        label: 'Resume Wallpaper',
        icon: trayMenuIcon('play'),
        enabled: hasPaused,
        click: () =>
          runTrayAction(() => wallpaperService.setPaused(false), 'Failed to resume wallpapers'),
      },
      ...(rotating
        ? [
            {
              label: 'Next Wallpaper',
              icon: trayMenuIcon('next'),
              click: () => runTrayAction(() => stepPlaylists('next'), 'Failed to switch'),
            },
            {
              label: 'Previous Wallpaper',
              icon: trayMenuIcon('previous'),
              click: () => runTrayAction(() => stepPlaylists('previous'), 'Failed to switch'),
            },
          ]
        : []),
      {
        label: 'Random Wallpaper',
        icon: trayMenuIcon('shuffle'),
        click: () =>
          runTrayAction(
            () => wallpaperService.apply({ kind: 'random' }),
            'Failed to apply a random wallpaper',
          ),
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
    if (trayStartupRetry === null) {
      trayStartupRetry = createTrayStartupRetry({
        createTray: initializeTray,
        hasTray: () => tray !== null,
        shouldStop: isQuitting,
      })
    }

    trayStartupRetry.start()
  }

  // Keep the tray menu in sync with playback state (apply/stop/pause/resume)
  const unsubscribeInvalidation = invalidationService.subscribe((key) => {
    if (isPlaybackInvalidationKey(key)) refreshMenu()
  })

  // Swap menu icon variants when the system theme flips between dark and light
  const handleThemeUpdated = () => refreshMenu()
  nativeTheme.on('updated', handleThemeUpdated)

  const dispose = (): void => {
    unsubscribeInvalidation()
    nativeTheme.off('updated', handleThemeUpdated)
    if (trayStartupRetry !== null) {
      trayStartupRetry.stop()
      trayStartupRetry = null
    }
    if (tray) {
      tray.destroy()
      tray = null
    }
  }

  return { ensure, refreshMenu, dispose }
}
