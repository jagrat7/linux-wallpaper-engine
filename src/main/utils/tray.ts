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
import { Cause, Effect, FiberSet, Stream, type Fiber, type Scope } from 'effect'
import type { AppServices } from '../runtime'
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
// failures as a desktop notification so they aren't silent no-ops
const trayAction = <R>(
  action: Effect.Effect<{ success: boolean; error?: string }, unknown, R>,
  fallback: string,
): Effect.Effect<void, never, R> =>
  action.pipe(
    Effect.map((result) => (result.success ? null : result.error)),
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause)
      return Effect.succeed(error instanceof Error ? error.message : undefined)
    }),
    Effect.flatMap((error) =>
      error === null
        ? Effect.void
        : Effect.sync(() => new Notification({ title: APP_NAME, body: error ?? fallback }).show()),
    ),
  )

/**
 * Owns the system tray: the tray icon, the live context menu
 * (pause/resume/random/stop), the StatusNotifier startup retry, and the
 * theme- and playback-state-driven menu refreshes. Lives as long as the scope
 * it is made in: closing it stops the startup retry, the refreshes and any
 * menu action still running, and destroys the tray.
 */
export const makeAppTray = Effect.fnUntraced(function* ({
  mainWindow,
  appIcon,
  isQuitting,
}: AppTrayOptions): Effect.fn.Return<AppTray, never, AppServices | Scope.Scope> {
  const supervisor = yield* SupervisorService
  const rotation = yield* RotationService
  const invalidation = yield* InvalidationService
  // The menu's clicks and the startup retry run in this scope, on the app's services
  const runFork = yield* FiberSet.makeRuntime<AppServices>()
  // The tray asks for what the UI asks for, through the same handlers (ADR 0007)
  const call = inProcessCaller(WallpaperRpcs, WallpaperHandlers)
  const callPlaylist = inProcessCaller(PlaylistRpcs, PlaylistHandlers)
  const runTrayAction = (
    action: Effect.Effect<{ success: boolean; error?: string }, unknown, AppServices>,
    fallback: string,
  ) => {
    runFork(trayAction(action, fallback))
  }
  // Ends playlists too
  const stopAllWallpapers = call('wallpaper.stopWalpaper', {})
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
        click: () => runTrayAction(call('wallpaper.pause', {}), 'Failed to pause wallpapers'),
      },
      {
        label: 'Resume Wallpaper',
        icon: trayMenuIcon('play'),
        enabled: hasPaused,
        click: () => runTrayAction(call('wallpaper.resume', {}), 'Failed to resume wallpapers'),
      },
      ...(rotation.rotations().size > 0
        ? [
            {
              label: 'Next Wallpaper',
              icon: trayMenuIcon('next'),
              click: () =>
                runTrayAction(
                  callPlaylist('playlist.step', { direction: 'next' }),
                  'Failed to show the next wallpaper',
                ),
            },
            {
              label: 'Previous Wallpaper',
              icon: trayMenuIcon('previous'),
              click: () =>
                runTrayAction(
                  callPlaylist('playlist.step', { direction: 'previous' }),
                  'Failed to show the previous wallpaper',
                ),
            },
          ]
        : []),
      {
        label: 'Random Wallpaper',
        icon: trayMenuIcon('shuffle'),
        click: () =>
          runTrayAction(call('wallpaper.random', {}), 'Failed to apply a random wallpaper'),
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
    startup = runFork(
      startTray({
        createTray: initializeTray,
        hasTray: () => tray !== null,
        shouldStop: isQuitting,
      }),
    )
  }

  // Keep the tray menu in sync with playback state (apply/stop/pause/resume)
  yield* Effect.forkScoped(
    invalidation.subscribe.pipe(
      Stream.filter(isPlaybackInvalidationKey),
      Stream.runForEach(() => Effect.sync(refreshMenu)),
    ),
  )

  // Swap menu icon variants when the system theme flips between dark and light
  const handleThemeUpdated = () => refreshMenu()
  yield* Effect.acquireRelease(
    Effect.sync(() => nativeTheme.on('updated', handleThemeUpdated)),
    () => Effect.sync(() => nativeTheme.off('updated', handleThemeUpdated)),
  )

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      startup = null
      tray?.destroy()
      tray = null
    }),
  )

  return { ensure, refreshMenu }
})
