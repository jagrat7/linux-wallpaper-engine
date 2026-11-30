import { Effect } from 'effect'
import { BrowserWindow, shell } from 'electron'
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
})
