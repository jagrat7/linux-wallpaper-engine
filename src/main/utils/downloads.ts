import * as path from 'node:path'
import { app } from 'electron'
import { REMOTE_DOWNLOADS_FOLDER, type RemoteId } from '@wallpaperx/contracts/remote'

/**
 * The folder the app manages for `remote`'s downloads, such as
 * `~/.config/Linux Wallpaper Engine/downloads/wallhaven`. The remote writes it
 * and the provider with the same id reads it.
 */
export const downloadFolder = (remote: RemoteId): string =>
  path.join(app.getPath('userData'), REMOTE_DOWNLOADS_FOLDER, remote)
