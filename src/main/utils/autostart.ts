import { app } from 'electron'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Effect, Option } from 'effect'
import { APP_DATA_NAME, APP_NAME } from '@wallpaperx/contracts/app'
import { appImageFile, searchPath } from './config'

const BINARY_NAME = 'linux-wallpaper-engine'

// The file keeps the app's old name: under a new one, the entry an older version wrote would
// stay behind, and start the app even with the setting off
const getDesktopFilePath = (): string => {
  const autostartDir = path.join(app.getPath('home'), '.config', 'autostart')
  return path.join(autostartDir, `${APP_DATA_NAME}.desktop`)
}

const isBinaryInPath = (folders: string): boolean => {
  for (const dir of folders.split(path.delimiter)) {
    const fullPath = path.join(dir, BINARY_NAME)
    if (fs.existsSync(fullPath)) {
      return true
    }
  }
  return false
}

const getLinuxExec = (appImage: Option.Option<string>, folders: string): string => {
  // An AppImage runs from a temporary mount, so point at the .AppImage file itself
  if (Option.isSome(appImage)) return `"${appImage.value}"`

  // If in PATH, use the binary name
  if (isBinaryInPath(folders)) return BINARY_NAME

  // If wrapped with electron, wrap the app path command
  if (path.basename(process.execPath).toLowerCase().includes('electron'))
    return `"${process.execPath}" "${app.getAppPath()}"`

  return `"${process.execPath}"`
}

/**
 * Writes or deletes the autostart desktop entry; `undefined` leaves it as it is. An
 * entry that can't be written is logged.
 */
export const setAutostart = (enabled: boolean | undefined): Effect.Effect<void> =>
  Effect.gen(function* () {
    if (enabled === undefined) return

    if (process.platform === 'darwin') {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
      })
      return
    }

    const desktopFile = getDesktopFilePath()

    if (!enabled) {
      if (fs.existsSync(desktopFile)) {
        fs.unlinkSync(desktopFile)
      }
      return
    }

    const dir = path.dirname(desktopFile)
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true })
    }

    const content = [
      '[Desktop Entry]',
      'Type=Application',
      `Name=${APP_NAME}`,
      `Comment=Launch ${APP_NAME} on startup`,
      `Icon=${BINARY_NAME}`,
      `Exec=${getLinuxExec(yield* appImageFile, yield* searchPath)}`,
      'Terminal=false',
      'StartupNotify=false',
      'X-GNOME-Autostart-enabled=true',
      'X-KDE-autostart-after=panel',
    ]

    yield* Effect.try({
      try: () => fs.writeFileSync(desktopFile, content.join('\n') + '\n'),
      catch: (error) => error,
    }).pipe(Effect.catch((error) => Effect.logError('Failed to write autostart entry:', error)))
  })
