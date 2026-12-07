import {
  app,
  protocol,
  net,
  nativeImage,
  nativeTheme,
  systemPreferences,
  BrowserWindow,
  screen,
} from 'electron'
import path from 'node:path'
import { startRpcServer } from './rpc/server.ts'
import { serveRpcToWindow } from './rpc/electron.ts'
import { Effect } from 'effect'
import { makeAppRuntime, serviceOf } from './runtime.ts'
import { SettingsService } from './services/settings.ts'
import { setAutostart } from './utils/autostart.ts'
import { resolveAssetPath } from './utils/assets.ts'
import { createAppTray, type AppTray } from './utils/tray.ts'
import { InvalidationService } from './services/invalidation.ts'
import { RemoteService } from './services/remotes/remote.ts'
import { SupervisorService } from './services/supervisor/supervisor.ts'
import { SystemThemeService } from './services/system-theme/system-theme.ts'
import { DatabaseService } from './services/database/database.ts'
import { PlaylistService } from './services/playlists/playlist.ts'
import { DEV_TARGETS, type DevTarget } from '@wallpaperx/contracts/development'
import { APP_PAGE_ROUTES, type AppPage } from '@wallpaperx/contracts/app'
import { pageFromArgv, pageFromLaunchData, revealWindow } from './utils/launch.ts'

// Global ref to tray to avoid GC
let appTray: AppTray | null = null
let isQuitting = false

// `--page <name>` opens the app on that page, on a fresh start or in the running instance
const launchPage = pageFromArgv(process.argv)

// One instance owns every wallpaper backend. A second launch (autostart plus the
// launcher, say) hands its page to the first instead of restoring on top of it
const isPrimaryInstance = app.requestSingleInstanceLock({ page: launchPage })
if (!isPrimaryInstance) {
  console.log('Linux Wallpaper Engine is already running, focusing that window instead')
  app.quit()
}

// Every main-process service, built once. The RPC server, the tray and the app's
// own events below all use these instances
const runtime = makeAppRuntime()
const settings = serviceOf(runtime, SettingsService)
const supervisor = serviceOf(runtime, SupervisorService)
const database = serviceOf(runtime, DatabaseService)

serviceOf(runtime, SystemThemeService).configureElectronPlatform(nativeTheme, systemPreferences)

// Set by `bun dev` (scripts/app.mjs); production builds compile this to undefined
const devServerUrl = import.meta.env.DEV ? process.env.VITE_DEV_SERVER_URL : undefined
// Packaged builds always open the desktop window; `bun dev` scripts pick a target through DEV_TARGET
const devTarget: DevTarget = devServerUrl
  ? (DEV_TARGETS.find((target) => target === process.env.DEV_TARGET) ?? 'desktop')
  : 'desktop'
const opensWindow = devTarget !== 'web'

const appIcon = nativeImage.createFromPath(resolveAssetPath('transparent-logo.png'))

const shouldMinimizeOnClose = (): boolean => {
  return settings.getSetting('enableSystemTray') && settings.getSetting('minimizeOnClose')
}

const shouldMinimizeOnStartup = (): boolean => {
  return settings.getSetting('enableSystemTray') && settings.getSetting('minimizeOnStartup')
}

// Register the local-file protocol for serving local wallpaper images
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-file',
    privileges: {
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
    },
  },
])

const createWindow = (page: AppPage = 'installed') => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.once('ready-to-show', () => {
    if (!shouldMinimizeOnStartup()) mainWindow.show()
  })

  // and load the index.html of the app, on `page` (the renderer uses a hash router)
  const hash = APP_PAGE_ROUTES[page]
  if (devServerUrl) {
    void mainWindow.loadURL(`${devServerUrl}#${hash}`)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/main_window/index.html'), { hash })
  }

  // Open the DevTools.
  // mainWindow.webContents.openDevTools()

  return mainWindow
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
const notifyDisplayChange = () => serviceOf(runtime, InvalidationService).emit('display.list')

void app.whenReady().then(() => {
  if (!isPrimaryInstance) return

  startRpcServer(runtime)

  // Write / delete autostart file from saved settings
  setAutostart(settings.getSetting('launchOnLogin'))

  // Services wait for it, the supervisor's first command too, so it is opened
  // even when the Steam libraries cannot be found; the playlist import then
  // stays owed. The old JSON files beside it, and the playlists in Steam's
  // config, are imported once
  const userData = app.getPath('userData')
  void runtime.runPromise(
    serviceOf(runtime, PlaylistService)
      .resolveSteamLibraryPaths()
      .pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            console.error(
              'Finding the Steam libraries failed; playlists are imported later:',
              error,
            )
            return null
          }),
        ),
        Effect.flatMap((steamLibraries) =>
          database.open({ filename: path.join(userData, 'library.db'), steamLibraries }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => console.error('Opening the database failed:', error)),
        ),
      ),
  )

  // Bring back the last run's wallpapers. Only this instance holds the
  // single-instance lock, so a second launch never restores on top of the first
  runtime
    .runPromise(supervisor.dispatch({ kind: 'restart' }))
    .catch((error: unknown) => console.error('Restoring saved wallpapers failed:', error))

  // Register protocol handler for local files
  protocol.handle('local-file', (request) => {
    // URL format: local-file:///path/to/file
    const filePath = decodeURIComponent(request.url.replace('local-file://', ''))
    return net.fetch(`file://${filePath}`)
  })

  if (opensWindow) {
    const mainWindow = createWindow(launchPage)

    appTray = createAppTray({ mainWindow, appIcon, isQuitting: () => isQuitting, runtime })

    if (settings.getSetting('enableSystemTray')) appTray.ensure()

    app.on('second-instance', (_event, _argv, _workingDirectory, data) => {
      // The window is already gone while this instance is quitting
      if (mainWindow.isDestroyed()) return
      revealWindow(mainWindow, pageFromLaunchData(data))
    })

    mainWindow.on('close', (e) => {
      if (shouldMinimizeOnClose() && !isQuitting) {
        e.preventDefault()
        mainWindow.hide()
        appTray?.ensure()
      }
    })

    serveRpcToWindow(mainWindow)
  }

  // Dev only (undefined in packaged builds): serve the same RPC group to browser tabs
  if (devServerUrl && devTarget !== 'desktop') {
    import('./development/gateway.ts')
      .then(({ startDevGateway }) => startDevGateway(devServerUrl, runtime))
      .then(() => console.log(`Web preview: ${devServerUrl}`))
      .catch((error: unknown) => console.error('Browser dev backend failed to start:', error))
  }

  // Push a display.list invalidation to the renderer whenever monitors
  // are added, removed, or change resolution so apply menus stay accurate
  screen.on('display-added', notifyDisplayChange)
  screen.on('display-removed', notifyDisplayChange)
  screen.on('display-metrics-changed', notifyDisplayChange)
})

// Dispose tray before quitting
app.on('before-quit', () => {
  serviceOf(runtime, SystemThemeService).stopWatching()
  serviceOf(runtime, RemoteService).disposeRemotes()
  isQuitting = true
  appTray?.dispose()
  appTray = null
})

// Backends die with the app; the next launch restores them from saved state.
// Electron routes SIGTERM, SIGINT and SIGHUP through this same quit sequence
app.on('will-quit', () => {
  if (isPrimaryInstance) supervisor.shutdown()
  void runtime.runPromise(database.close)
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !shouldMinimizeOnClose()) {
    app.quit()
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (opensWindow && BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
