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
import { Effect, Option, Scope } from 'effect'
import { makeAppRuntime, serviceOf } from './runtime.ts'
import { SettingsService } from './services/settings.ts'
import { setAutostart } from './utils/autostart.ts'
import { resolveAssetPath } from './utils/assets.ts'
import { devServer } from './utils/config.ts'
import { fromPromise, logFailures } from './utils/effect.ts'
import { makeAppTray, type AppTray } from './utils/tray.ts'
import { InvalidationService } from './services/invalidation.ts'
import { SupervisorService } from './services/supervisor/supervisor.ts'
import { SystemThemeService } from './services/system-theme/system-theme.ts'
import { DatabaseService } from './services/database/database.ts'
import { PlaylistService } from './services/playlists/playlist.ts'
import type { DevTarget } from '@wallpaperx/contracts/development'
import { MakerService } from './services/maker/maker.ts'
import { makerPreviewResponse } from './utils/maker-project.ts'
import { MAKER_PREVIEW_SCHEME } from '@wallpaperx/contracts/maker'
import { APP_NAME, APP_PAGE_ROUTES, type AppPage } from '@wallpaperx/contracts/app'
import { RENDERER_BACKENDS } from '@wallpaperx/contracts/provider'
import { withReleaseFolders } from './utils/host.ts'
import { claimDataFolder } from './utils/old-name.ts'
import { pageFromArgv, pageFromLaunchData, revealWindow } from './utils/launch.ts'

// Global ref to tray to avoid GC
let appTray: AppTray | null = null
let isQuitting = false
// Set once quitting starts disposing the runtime, so a second quit waits for the same dispose
let disposing = false
// How long quitting waits for the services to clean up before it goes on anyway
const DISPOSE_TIMEOUT_MS = 5000
// How long a hidden window may take to save its last edit before it is shown
const HELD_CLOSE_MS = 2000

// `--page <name>` opens the app on that page, on a fresh start or in the running instance
const launchPage = pageFromArgv(process.argv)

// One instance owns every wallpaper backend. A second launch (autostart plus the
// launcher, say) hands its page to the first instead of restoring on top of it.
// Before anything else reads the data folder, as an older version's is moved here
const isPrimaryInstance = app.commandLine.hasSwitch('user-data-dir')
  ? app.requestSingleInstanceLock({ page: launchPage })
  : Effect.runSync(claimDataFolder(app, { page: launchPage }))

// Ends here, before a service opens the settings: they belong to the running instance, which may
// be an older version, and opening them writes the defaults they lack
if (!isPrimaryInstance) {
  Effect.runSync(Effect.logInfo(`${APP_NAME} is already running, focusing that window instead`))
  process.exit()
}

// Every main-process service, built once. The RPC server, the tray and the app's
// own events below all use these instances
const runtime = makeAppRuntime()
const settings = serviceOf(runtime, SettingsService)
const supervisor = serviceOf(runtime, SupervisorService)
const database = serviceOf(runtime, DatabaseService)

runtime.runSync(
  serviceOf(runtime, SystemThemeService).configureElectronPlatform(nativeTheme, systemPreferences),
)

// Set by `bun dev` (scripts/app.mjs); production builds compile this to undefined
const dev = import.meta.env.DEV ? runtime.runSync(devServer) : undefined
const devServerUrl = dev ? Option.getOrUndefined(dev.url) : undefined
// Packaged builds always open the desktop window; `bun dev` scripts pick a target through DEV_TARGET
const devTarget: DevTarget = devServerUrl && dev ? dev.target : 'desktop'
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
  // The maker's live preview: a fetch whose body is the renderer's frame stream
  {
    scheme: MAKER_PREVIEW_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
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
  // The backends the app downloads run ahead of any copy on PATH, for every lookup and spawn
  process.env.PATH = withReleaseFolders(
    process.env.PATH,
    app.getPath('userData'),
    Object.values(RENDERER_BACKENDS),
  )

  startRpcServer(runtime)

  // Write / delete autostart file from saved settings
  runtime.runFork(
    setAutostart(settings.getSetting('launchOnLogin')).pipe(
      logFailures('Updating the autostart entry failed:'),
    ),
  )

  // Services wait for it, the supervisor's first command too, so it is opened
  // even when the Steam libraries cannot be found; the playlist import then
  // stays owed. The old JSON files beside it, and the playlists in Steam's
  // config, are imported once
  const userData = app.getPath('userData')
  runtime.runFork(
    Effect.gen(function* () {
      const playlists = yield* PlaylistService
      const steamLibraries = yield* playlists
        .resolveSteamLibraryPaths()
        .pipe(
          Effect.catch((error) =>
            Effect.logError(
              'Finding the Steam libraries failed; playlists are imported later:',
              error,
            ).pipe(Effect.as(null)),
          ),
        )
      yield* database.open({ filename: path.join(userData, 'library.db'), steamLibraries })
    }).pipe(logFailures('Opening the database failed:')),
  )

  // Bring back the last run's wallpapers. Only this instance holds the
  // single-instance lock, so a second launch never restores on top of the first
  runtime.runFork(
    supervisor
      .dispatch({ kind: 'restart' })
      .pipe(logFailures('Restoring saved wallpapers failed:')),
  )

  // Register protocol handler for local files
  protocol.handle('local-file', (request) => {
    // URL format: local-file:///path/to/file, with an optional `?v=` the renderer adds so a file
    // rewritten in place loads again. A `?` in the path itself arrives encoded as %3F
    const filePath = decodeURIComponent(request.url.replace('local-file://', '').split('?')[0])
    return net.fetch(`file://${filePath}`)
  })
  protocol.handle(MAKER_PREVIEW_SCHEME, (request) =>
    makerPreviewResponse(request, () =>
      runtime.runPromise(serviceOf(runtime, MakerService).snapshot),
    ),
  )

  if (opensWindow) {
    const mainWindow = createWindow(launchPage)

    // The tray lives in the runtime's own scope, so disposing the runtime destroys it first
    appTray = runtime.runSync(
      makeAppTray({ mainWindow, isQuitting: () => isQuitting }).pipe(Scope.provide(runtime.scope)),
    )

    if (settings.getSetting('enableSystemTray')) appTray.ensure()

    app.on('second-instance', (_event, _argv, _workingDirectory, data) => {
      // The window is already gone while this instance is quitting
      if (mainWindow.isDestroyed()) return
      runtime.runFork(revealWindow(mainWindow, pageFromLaunchData(data)))
    })

    // The page holds the window open while its last edit is saved, then closes it (use-maker-editor.ts).
    // A reload asks the page too, and is not held: this process stays to finish the save
    let closing = false
    mainWindow.webContents.on('will-prevent-unload', (e) => {
      if (!closing) {
        e.preventDefault()
        return
      }
      closing = false
      // Still open by then, the save failed or is slow; hidden in the tray, nobody would see why
      setTimeout(() => {
        if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show()
      }, HELD_CLOSE_MS)
    })
    mainWindow.on('close', (e) => {
      if (shouldMinimizeOnClose() && !isQuitting) {
        e.preventDefault()
        mainWindow.hide()
        appTray?.ensure()
        return
      }
      closing = true
    })

    serveRpcToWindow(mainWindow)
  }

  // Dev only (undefined in packaged builds): serve the same RPC group to browser tabs
  if (devServerUrl && devTarget !== 'desktop') {
    runtime.runFork(
      fromPromise(async () => {
        const { startDevGateway } = await import('./development/gateway.ts')
        await startDevGateway(devServerUrl, runtime)
      }).pipe(
        Effect.andThen(Effect.logInfo(`Web preview: ${devServerUrl}`)),
        logFailures('Browser dev backend failed to start:'),
      ),
    )
  }

  // Push a display.list invalidation to the renderer whenever monitors
  // are added, removed, or change resolution so apply menus stay accurate
  screen.on('display-added', notifyDisplayChange)
  screen.on('display-removed', notifyDisplayChange)
  screen.on('display-metrics-changed', notifyDisplayChange)
})

// The page can still hold the window open here, so nothing is torn down yet
app.on('before-quit', () => {
  isQuitting = true
})

// Backends die with the app; the next launch restores them from saved state.
// Quitting disposes the runtime: each service's layer cleans up after itself, the
// tray, the backends, the remotes, the watchers and the database, and the quit
// waits for it. Electron routes SIGTERM, SIGINT and SIGHUP through this same quit sequence.
// Electron ignores `app.quit()` once `will-quit` was prevented, so it exits with `app.exit()`;
// every window has closed by now
app.on('will-quit', (event) => {
  event.preventDefault()
  if (disposing) return
  disposing = true
  appTray = null
  const timeout = new Promise<void>((resolve) => setTimeout(resolve, DISPOSE_TIMEOUT_MS))
  void Promise.race([runtime.dispose(), timeout]).finally(() => app.exit())
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  // A quit the page held up ends here, as the window closing by itself
  if (process.platform !== 'darwin' && (isQuitting || !shouldMinimizeOnClose())) {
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
