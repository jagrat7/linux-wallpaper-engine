import * as path from 'node:path'
import { REMOTE_DOWNLOADS_FOLDER, type RemoteId } from '@wallpaperx/contracts/remote'

/**
 * The folder the app manages for `remote`'s downloads, such as
 * `~/.config/Linux Wallpaper Engine/downloads/wallhaven`. The remote writes it
 * and the provider with the same id reads it. Electron loads on first use, so
 * modules that read the library load without it.
 */
export const downloadFolder = async (remote: RemoteId): Promise<string> =>
  path.join((await import('electron')).app.getPath('userData'), REMOTE_DOWNLOADS_FOLDER, remote)
