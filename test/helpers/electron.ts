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

export const shell = { openPath: async () => '' }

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
