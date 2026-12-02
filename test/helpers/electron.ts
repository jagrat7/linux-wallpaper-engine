import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

// What `electron` resolves to in `vp test` (see `test.alias` in vite.config.mts).
// Outside Electron the real package only exports the path of its binary, so
// `electron-store` could not find where to keep the settings. Here `userData` is
// read when asked, from the temporary XDG_CONFIG_HOME a test environment sets, so
// the real settings store writes into the test's own folder and never the user's.

const userData = () =>
  path.join(process.env.XDG_CONFIG_HOME ?? os.tmpdir(), 'linux-wallpaper-engine')

export const app = {
  getPath: (name: string) => (name === 'userData' ? userData() : os.tmpdir()),
  getVersion: () => '0.0.0-test',
  isPackaged: false,
}

export const ipcMain = { on: () => ipcMain, handle: () => undefined }

/** The machine's trash, `$XDG_DATA_HOME/Trash/files`, where `shell.trashItem` moves a file. */
export const trashFolder = () =>
  path.join(process.env.XDG_DATA_HOME ?? os.tmpdir(), 'Trash', 'files')

export const shell = {
  openPath: async () => '',
  // Moves the file into the test machine's trash, as the desktop's trash does
  trashItem: async (file: string) => {
    fs.mkdirSync(trashFolder(), { recursive: true })
    fs.renameSync(file, path.join(trashFolder(), `${Date.now()}-${path.basename(file)}`))
  },
}

export const nativeTheme = {
  shouldUseDarkColors: true,
  on: () => nativeTheme,
  off: () => nativeTheme,
}

export const systemPreferences = {
  on: () => systemPreferences,
  off: () => systemPreferences,
}

export default { app, ipcMain, shell, nativeTheme, systemPreferences }
