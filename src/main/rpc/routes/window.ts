import { Effect } from 'effect'
import { BrowserWindow, dialog, shell } from 'electron'
import { WindowRpcs } from '../../../shared/rpc/window'

// TODO: Add a window service for more controls like minimize, restore, close, etc.
export const WindowHandlers = WindowRpcs.toLayer({
  'window.maximize': () =>
    Effect.sync(() => {
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      if (win && !win.isMaximized()) {
        win.maximize()
      }
      return { success: true }
    }),
  'window.openExternal': ({ url }) =>
    Effect.promise(async () => {
      await shell.openExternal(url)
      return { success: true }
    }),
  'window.choosePath': ({ files }) =>
    Effect.promise(async () => {
      const options = files
        ? { properties: ['openFile' as const], filters: [files] }
        : { properties: ['openDirectory' as const] }
      const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
      const result = await (win
        ? dialog.showOpenDialog(win, options)
        : dialog.showOpenDialog(options))
      return { path: result.canceled ? null : (result.filePaths[0] ?? null) }
    }),
})
