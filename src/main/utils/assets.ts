import { app } from 'electron'
import path from 'node:path'

/** Where `name`, a file or folder that ships beside the app's code, is. */
export const resolveResourcePath = (...name: string[]): string => {
  // If packaged by electron-builder
  if (app.isPackaged) return path.join(process.resourcesPath, ...name)

  // If packaged with Nix, the resource path will point to Electron's default,
  // so it needs to point to the app directory, where they are copied
  const appPath = app.getAppPath()
  if (appPath.includes('app.asar')) return path.join(path.dirname(appPath), ...name)

  // For local dev, relative paths just work
  return path.join(__dirname, '../..', ...name)
}

export const resolveAssetPath = (assetName: string): string =>
  resolveResourcePath('assets', assetName)
