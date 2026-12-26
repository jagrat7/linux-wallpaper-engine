import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option, Schema } from 'effect'
import { configHome, omarchyPath } from './config'
import { fromPromise } from './effect'
import { isImageFile } from './host'
import { decodeJson } from './json'

// Where a desktop keeps its themes, as data. Omarchy's is built in; any other
// system describes its own in one small file
// (docs/adr/0016-every-playlist-is-smart.md).

/** Stands for the theme's name in a wallpapers path. */
const NAME = '{name}'

/**
 * How to find a desktop's current theme and the wallpapers each theme comes
 * with. A path starts with `/` or `~`.
 */
const ThemeSource = Schema.Struct({
  /** The current theme's name: the name itself, or a file whose first line holds it. */
  name: Schema.Union([Schema.NonEmptyString, Schema.Struct({ file: Schema.NonEmptyString })]),
  /**
   * Folders of images, or image files. In a path, `{name}` stands for each
   * theme's name, so every theme's wallpapers are found; a path without it
   * belongs to the current theme. Of two files with one name, the first folder's wins.
   */
  wallpapers: Schema.Array(Schema.NonEmptyString),
})
export type ThemeSource = typeof ThemeSource.Type

/** Omarchy's themes, where OMARCHY_PATH says it is installed, or where it usually is. */
const omarchy: Effect.Effect<ThemeSource> = omarchyPath.pipe(
  Effect.map(Option.toArray),
  Effect.map((set) => (set.length > 0 ? set : ['/usr/share/omarchy', '~/.local/share/omarchy'])),
  Effect.map((installs) => ({
    name: { file: '~/.local/state/omarchy/current/theme.name' },
    // The user's own backgrounds for a theme, then the ones it ships, in the user's
    // themes and Omarchy's. `current/theme/backgrounds` is left out: a theme switch
    // replaces that folder while it runs
    wallpapers: [
      `~/.config/omarchy/backgrounds/${NAME}`,
      `~/.config/omarchy/themes/${NAME}/backgrounds`,
      ...installs.map((install) => `${install}/themes/${NAME}/backgrounds`),
    ],
  })),
)

/** The file a system without a built-in source describes its themes in. */
export const themeSourceFile: Effect.Effect<string> = Effect.map(configHome, (folder) =>
  path.join(folder, 'wallpaperx', 'theme.json'),
)

const absolute = (target: string): string =>
  path.resolve(target.replace(/^~(?=\/|$)/, process.env.HOME ?? '~'))

const isMissing = (error: Error): boolean =>
  'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')

/** The text of `file`; undefined when there is none. */
const readText = (file: string): Effect.Effect<string | undefined, Error> =>
  fromPromise(() => fs.readFile(file, 'utf8')).pipe(
    Effect.catchIf(isMissing, () => Effect.succeed(undefined)),
  )

const nameFile = ({ name }: ThemeSource): string | null =>
  typeof name === 'string' ? null : absolute(name.file)

/** The current theme's name, or null when its file cannot be read or is empty. */
const nameOf = (source: ThemeSource): Effect.Effect<string | null> =>
  Effect.gen(function* () {
    if (typeof source.name === 'string') return source.name
    const text = yield* Effect.orElseSucceed(readText(absolute(source.name.file)), () => undefined)
    return text?.split('\n', 1)[0].trim() || null
  })

export interface DesktopTheme {
  /** Null when no source describes this desktop, or its theme has no name now. */
  name: string | null
  source: ThemeSource | null
  /** Why the user's file could not be used. */
  problem?: string
  /** What to watch for a change of the source or the theme. */
  watch: string[]
}

/**
 * The desktop's theme by the first source that fits: the user's file, then
 * Omarchy, where its current theme has a name. A user's file that cannot be read
 * is a problem to show, not a reason to fall back to another system's themes.
 */
export const readDesktopTheme: Effect.Effect<DesktopTheme> = Effect.gen(function* () {
  const file = yield* themeSourceFile
  return yield* Effect.gen(function* () {
    const text = yield* readText(file)
    const own = text === undefined ? null : yield* decodeJson(ThemeSource, file)(text)
    const source = own ?? (yield* omarchy)
    const name = yield* nameOf(source)
    return {
      name,
      source: own === null && name === null ? null : source,
      watch: [file, nameFile(source) ?? []].flat(),
    }
  }).pipe(
    Effect.catch(({ message }) =>
      Effect.succeed({ name: null, source: null, problem: `${file}: ${message}`, watch: [file] }),
    ),
  )
})

const isFolder = (target: string): Effect.Effect<boolean> =>
  Effect.promise(() =>
    fs.stat(target).then(
      (stat) => stat.isDirectory(),
      () => false,
    ),
  )

/** One place a theme's wallpapers are in. */
export interface ThemeFolder {
  theme: string
  /** A folder of images, or one image. It may not exist. */
  path: string
}

/**
 * Every path the desktop's source gives, for every theme it finds, in the
 * source's order, and the `parents` those themes were found in, where a new
 * theme shows up.
 */
export const themeFolders = ({
  source,
  name,
}: DesktopTheme): Effect.Effect<{ folders: ThemeFolder[]; parents: string[] }> =>
  Effect.gen(function* () {
    const folders: ThemeFolder[] = []
    const parents: string[] = []
    for (const template of source?.wallpapers ?? []) {
      const full = absolute(template)
      const at = full.indexOf(NAME)
      if (at === -1) {
        if (name !== null) folders.push({ theme: name, path: full })
        continue
      }
      // The names are the entries of the folder `{name}` is in, less what is written around it
      const parent = full.slice(0, full.lastIndexOf('/', at))
      const prefix = full.slice(parent.length + 1, at)
      const suffix = full.slice(at + NAME.length).split('/', 1)[0]
      // The path ends with the name, so an entry can be an image rather than the theme's folder
      const last = !full.includes('/', at)
      const entries = yield* Effect.promise(() => fs.readdir(parent).catch((): string[] => []))
      parents.push(parent)
      for (const entry of entries.toSorted()) {
        const theme = entry.slice(prefix.length, entry.length - suffix.length)
        const named = theme !== '' && !entry.startsWith('.') && entry === prefix + theme + suffix
        if (!named) continue
        // Another file beside the themes, such as the one that names the current theme, is none
        if ((last && isImageFile(entry)) || (yield* isFolder(path.join(parent, entry)))) {
          folders.push({ theme, path: full.replaceAll(NAME, theme) })
        }
      }
    }
    return { folders, parents }
  })
