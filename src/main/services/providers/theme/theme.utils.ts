import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect } from 'effect'
import type { Wallpaper } from '@wallpaperx/contracts/wallpaper'
import {
  readDesktopTheme,
  themeFolders,
  themeSourceFile,
  type ThemeFolder,
} from '../../../utils/theme-source'
import { isImageFile, readImages, type Scan } from '../provider.utils'

export const REMOVE_MESSAGE =
  "This wallpaper belongs to one of your desktop's themes; remove it there"
export const FOLDERS_MESSAGE = "Your desktop's themes say which folders are read"

/**
 * A theme file's name as a title: `1-tree-tops` reads `Tree tops`. The number
 * themes put first is only an order, which the wallpaper's id keeps.
 */
export const themeWallpaperTitle = (name: string): string => {
  const words =
    name
      .replace(/^\d+[-_. ]+/, '')
      .replace(/[-_]+/g, ' ')
      .trim() || name
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The images at `target`, a folder or one image, and whether something is there. */
const imagesAt = (target: string) =>
  Effect.promise(async () => {
    const entries = await fs.readdir(target, { withFileTypes: true }).catch(() => null)
    if (!entries) return isImageFile(target) ? [target] : []
    return entries
      .filter((entry) => !entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => path.join(target, entry.name))
      .filter(isImageFile)
      .toSorted()
  })

/** What a scan found besides the wallpapers. */
export interface ThemeScan {
  /** Why there are no themes, or null. */
  problem: string | null
  /** The folders it read, for every theme. */
  folders: readonly ThemeFolder[]
}

/** Whether the desktop's themes are in other folders now than `scan` read. */
export const movedSince = (scan: ThemeScan): Effect.Effect<boolean> =>
  readDesktopTheme.pipe(
    Effect.flatMap(themeFolders),
    Effect.map(({ folders }) => JSON.stringify(folders) !== JSON.stringify(scan.folders)),
  )

/**
 * Every theme's images, by the source the desktop has now. Only images directly in a folder count: Omarchy keeps the videos it
 * plays between themes in folders beside them.
 */
export const readThemes: Effect.Effect<Scan<ThemeScan>> = Effect.gen(function* () {
  const desktop = yield* readDesktopTheme
  const file = yield* themeSourceFile
  const { folders, parents } = yield* themeFolders(desktop)

  // The first of two files a theme has under one name wins, as the user's own come first
  const files = new Map<string, { id: string; theme: string }>()
  const taken = new Set<string>()
  for (const { theme, path: target } of folders) {
    for (const image of yield* imagesAt(target)) {
      const id = `${theme}/${path.basename(image)}`
      if (taken.has(id)) continue
      taken.add(id)
      files.set(image, { id, theme })
    }
  }
  const images = yield* Effect.promise(() => readImages([...files.keys()]))
  const wallpapers = images.flatMap((image): Wallpaper[] => {
    const found = files.get(image.path)
    if (!found) return []
    const { id, theme } = found
    return [
      {
        ...image,
        id,
        provider: 'theme',
        title: themeWallpaperTitle(image.title),
        author: theme,
        tags: [theme],
      },
    ]
  })
  return {
    wallpapers,
    folders: [path.dirname(file), ...parents, ...folders.map((folder) => folder.path)],
    found: {
      folders,
      problem:
        desktop.problem ??
        (desktop.source ? null : `No desktop themes found. Describe yours in ${file}`),
    },
  }
})
