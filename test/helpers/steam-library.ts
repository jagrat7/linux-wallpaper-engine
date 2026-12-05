import * as fs from 'node:fs'
import * as path from 'node:path'
import { WALLPAPER_ENGINE_APP_ID } from '@wallpaperx/contracts/app'
import type { SteamConfig } from '@wallpaperx/contracts/playlist'

// A Steam library on disk, laid out as Steam and Wallpaper Engine leave it:
// Workshop downloads, the presets and assets Wallpaper Engine ships, and its
// `config.json`. Put at `~/.local/share/Steam` of a test HOME, the app finds it
// the way it finds the user's.

/** Where Steam keeps a library's Workshop downloads of Wallpaper Engine items. */
export const WORKSHOP_CONTENT = `steamapps/workshop/content/${WALLPAPER_ENGINE_APP_ID}`
/** Where Wallpaper Engine keeps its presets, inside its assets. */
export const PRESETS = 'steamapps/common/wallpaper_engine/assets/presets'
/** Wallpaper Engine's own `config.json`, which holds its playlists. */
export const STEAM_CONFIG = 'steamapps/common/wallpaper_engine/config.json'

/** One wallpaper folder to write. */
export interface FakeWallpaper {
  /** The folder name: a Workshop item id, or a preset's name. */
  id: string
  title?: string
  type?: string
  tags?: string[]
  contentrating?: string
  /** A preset that ships with Wallpaper Engine, not a Workshop download. */
  preset?: boolean
  /** The `general.properties` block of `project.json`. */
  properties?: Record<string, unknown>
  /** `missing` writes no project.json; `corrupt` writes one that is not JSON. */
  project?: 'ok' | 'missing' | 'corrupt'
}

export interface SteamLibrary {
  root: string
  workshopDir: string
  presetsDir: string
  assetsDir: string
  configPath: string
  /** The folder of wallpaper `id`. */
  folderOf(wallpaper: Pick<FakeWallpaper, 'id' | 'preset'>): string
  add(wallpaper: FakeWallpaper): string
  remove(wallpaper: Pick<FakeWallpaper, 'id' | 'preset'>): void
  /** Writes Wallpaper Engine's `config.json`; a string is written as is, to test broken ones. */
  writeConfig(config: SteamConfig | string): void
  readConfig(): SteamConfig
  /** Lists `library` in this root's `libraryfolders.vdf`, as Steam does for a second library. */
  linkLibrary(library: string): void
}

/** The wallpapers in the e2e tests' and the UI checks' Steam library. */
export const SAMPLE_WALLPAPERS = [
  {
    id: '3100000001',
    title: 'Aurora Ridge',
    tags: ['Landscape'],
    contentrating: 'Everyone',
    properties: {
      showclock: { type: 'bool', text: 'Show clock', value: true, order: 1 },
      speed: { type: 'slider', text: 'Snow speed', value: 5, min: 0, max: 10, order: 2 },
    },
  },
  { id: '3100000002', title: 'Neon Harbor', tags: ['City'], contentrating: 'Everyone' },
  { id: '3100000003', title: 'Paper Lanterns', tags: ['Relaxing'], contentrating: 'Everyone' },
] as const satisfies readonly FakeWallpaper[]

/** Write a Steam library at `root` holding `wallpapers`, with Wallpaper Engine's assets folder. */
export const createSteamLibrary = (
  root: string,
  wallpapers: readonly FakeWallpaper[] = [],
): SteamLibrary => {
  const workshopDir = path.join(root, WORKSHOP_CONTENT)
  const presetsDir = path.join(root, PRESETS)
  const configPath = path.join(root, STEAM_CONFIG)
  fs.mkdirSync(workshopDir, { recursive: true })
  fs.mkdirSync(presetsDir, { recursive: true })
  const linked: string[] = []

  const library: SteamLibrary = {
    root,
    workshopDir,
    presetsDir,
    assetsDir: path.dirname(presetsDir),
    configPath,
    folderOf: ({ id, preset }) => path.join(preset ? presetsDir : workshopDir, id),
    add(wallpaper) {
      const folder = library.folderOf(wallpaper)
      fs.mkdirSync(folder, { recursive: true })
      const project = {
        title: wallpaper.title ?? `Wallpaper ${wallpaper.id}`,
        type: wallpaper.type ?? 'scene',
        tags: wallpaper.tags ?? [],
        ...(wallpaper.contentrating !== undefined && { contentrating: wallpaper.contentrating }),
        ...(wallpaper.properties !== undefined && {
          general: { properties: wallpaper.properties },
        }),
      }
      if (wallpaper.project !== 'missing') {
        fs.writeFileSync(
          path.join(folder, 'project.json'),
          wallpaper.project === 'corrupt' ? '{ not json' : JSON.stringify(project),
        )
      }
      return folder
    },
    remove(wallpaper) {
      fs.rmSync(library.folderOf(wallpaper), { recursive: true, force: true })
    },
    writeConfig(config) {
      fs.mkdirSync(path.dirname(configPath), { recursive: true })
      fs.writeFileSync(
        configPath,
        typeof config === 'string' ? config : JSON.stringify(config, null, 2),
      )
    },
    readConfig: () => JSON.parse(fs.readFileSync(configPath, 'utf8')),
    linkLibrary(other) {
      linked.push(other)
      fs.mkdirSync(path.join(root, 'steamapps'), { recursive: true })
      const entries = linked.map((dir, index) => `  "${index + 1}" { "path" "${dir}" }`)
      fs.writeFileSync(
        path.join(root, 'steamapps/libraryfolders.vdf'),
        `"libraryfolders"\n{\n${entries.join('\n')}\n}\n`,
      )
    },
  }
  for (const wallpaper of wallpapers) library.add(wallpaper)
  return library
}
