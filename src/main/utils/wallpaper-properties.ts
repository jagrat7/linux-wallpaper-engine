import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option, Schema } from 'effect'
import {
  PROPERTY_ALERTS,
  PROPERTY_CONTROL_TYPES,
  PROPERTY_DIVIDERS,
  PROPERTY_LAYOUT_TYPES,
  WALLPAPER_LANGUAGES,
  type WallpaperLanguage,
  type WallpaperProperty,
} from '@wallpaperx/contracts/wallpaper'
import { toError } from './effect'
import { decodeJson, type InvalidJson } from './json'

// Serialize a project.json property value into the string form used for
// `--set-property name=value` (booleans as 1/0, everything else verbatim).
export const serializePropertyValue = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? '1' : '0'
  if (value === null || value === undefined) return ''
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

// A field read leniently: one of the wrong type reads as not there
const lenient = <S extends Schema.Top>(schema: S) =>
  Schema.optionalKey(schema.pipe(Schema.catchDecoding(() => Effect.succeedNone)))

/**
 * The fields of a wallpaper's `project.json` the app reads, as Wallpaper
 * Engine's editor writes them. Any other field is ignored, and one of the wrong
 * type reads as not there, so a stray field never hides the wallpaper.
 */
export const ProjectJson = Schema.Struct({
  title: lenient(Schema.String),
  author: lenient(Schema.String),
  workshopurl: Schema.optionalKey(Schema.Unknown),
  preview: lenient(Schema.String),
  type: lenient(Schema.String),
  contentrating: lenient(Schema.String),
  tags: lenient(Schema.Array(Schema.Unknown)),
})

/** The `project.json` in `wallpaperPath`. Fails when it cannot be read, or with `InvalidJson` saying what is wrong with it. */
export const readProject = (
  wallpaperPath: string,
): Effect.Effect<typeof ProjectJson.Type, Error | InvalidJson> => {
  const file = path.join(wallpaperPath, 'project.json')
  return Effect.tryPromise({ try: () => fs.readFile(file, 'utf-8'), catch: toError }).pipe(
    Effect.flatMap(decodeJson(ProjectJson, file)),
  )
}

const Translations = Schema.Record(Schema.String, Schema.Unknown)

// The block of project.json the backend's PropertyParser reads
const ProjectProperties = Schema.Struct({
  general: Schema.Struct({
    properties: Schema.Record(Schema.String, Schema.Unknown),
    /** By language, then by the `user_...` token a text or label holds in place of words. */
    localization: lenient(Schema.Record(Schema.String, Translations)),
  }),
})

const Property = Schema.Struct({
  // Without a type it is a description, as Wallpaper Engine shows it
  type: Schema.Literals([...PROPERTY_CONTROL_TYPES, ...PROPERTY_LAYOUT_TYPES]).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed('text' as const)),
  ),
  text: lenient(Schema.String),
  value: Schema.optionalKey(Schema.Unknown),
  min: lenient(Schema.Finite),
  max: lenient(Schema.Finite),
  step: lenient(Schema.Finite),
  order: lenient(Schema.Finite),
  index: lenient(Schema.Finite),
  options: lenient(Schema.Array(Schema.Unknown)),
  condition: lenient(Schema.String),
  fileType: lenient(Schema.Literals(['image', 'video'])),
  alerttype: lenient(Schema.Literals(PROPERTY_ALERTS)),
  style: lenient(Schema.Literals(PROPERTY_DIVIDERS.map(({ value }) => value))),
  color: lenient(Schema.String),
  hue: lenient(Schema.Finite),
  image: lenient(Schema.String),
  alignment: lenient(Schema.String),
  url: lenient(Schema.String),
})

const PropertyOption = Schema.Struct({
  label: Schema.Union([Schema.String, Schema.Finite]),
  value: Schema.optionalKey(Schema.Unknown),
})

const decodeProjectProperties = Schema.decodeUnknownOption(ProjectProperties)
const decodeProperty = Schema.decodeUnknownOption(Property)
const decodeOption = Schema.decodeUnknownOption(PropertyOption)

// No setting says this much, and reading Markdown slows down on more
const MAX_TEXT = 4000

/** The language of Wallpaper Engine's a system locale such as `pt-BR` or `zh-Hant-TW` reads best in. */
export function wallpaperLanguage(locale: string): WallpaperLanguage {
  const { language, script, region } = new Intl.Locale(locale).maximize()
  if (language === 'zh') return script === 'Hant' ? 'zh-cht' : 'zh-chs'
  if (language === 'es') return region === 'ES' ? 'es-es' : 'es-419'
  const codes = WALLPAPER_LANGUAGES.map(({ value }) => value)
  return (
    codes.find((code) => code === `${language}-${region}`.toLowerCase()) ??
    codes.find((code) => code.startsWith(`${language}-`)) ??
    'en-us'
  )
}

const USER_PROPERTY_IMAGE = /^assets\/.+\.(png|apng|jpe?g|gif|webp|avif)$/i

/** A wallpaper's own value. Only the user says what a shortcut opens and which of their files are used. */
const ownValue = (type: WallpaperProperty['type'], value: string): string =>
  type === 'usershortcut' ||
  (value.startsWith('/') && ['file', 'directory', 'scenetexture'].includes(type))
    ? ''
    : value

/** An image in the wallpaper's own `assets` folder, which is the only place one can come from. */
const propertyImage = (wallpaperPath: string, image: string): string | undefined => {
  const file = image.replaceAll('\\', '/')
  const plain = file.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  return plain && USER_PROPERTY_IMAGE.test(file) ? path.join(wallpaperPath, file) : undefined
}

export interface PropertyContext {
  /** The wallpaper's folder, which its images are in. */
  wallpaperPath?: string
  language?: WallpaperLanguage
  /** Wallpaper Engine's own words, by its `ui_...` tokens. */
  words?: Readonly<Record<string, unknown>>
}

/**
 * The settings a parsed project.json offers, in the order the user sees them. This reads the same
 * `general.properties` block the backend's PropertyParser consumes, so it works even for wallpapers
 * whose full project the backend fails to load.
 */
export function parseProjectProperties(
  project: unknown,
  { wallpaperPath = '', language = 'en-us', words = {} }: PropertyContext = {},
): WallpaperProperty[] {
  const parsedProject = decodeProjectProperties(project)
  if (Option.isNone(parsedProject)) return []
  const { properties, localization } = parsedProject.value.general

  const translate = (text: string): string => {
    for (const texts of [localization?.[language], localization?.['en-us'], words]) {
      const translation = texts?.[text]
      if (typeof translation === 'string' && translation) return translation.slice(0, MAX_TEXT)
    }
    return text.slice(0, MAX_TEXT)
  }

  const result: Array<WallpaperProperty & { sortKey: number }> = []

  for (const [name, def] of Object.entries(properties)) {
    const parsed = decodeProperty(def)
    if (Option.isNone(parsed)) continue
    const d = parsed.value

    const options = d.options?.flatMap((option) => {
      const parsedOption = decodeOption(option)
      if (Option.isNone(parsedOption)) return []
      const { label, value } = parsedOption.value
      if (value === undefined) return []
      return [{ label: translate(String(label)), value: serializePropertyValue(value) }]
    })

    result.push({
      name,
      type: d.type,
      text: translate(
        d.text ?? (PROPERTY_LAYOUT_TYPES.some((type) => type === d.type) ? '' : name),
      ),
      value: ownValue(d.type, serializePropertyValue(d.value)),
      min: d.min,
      max: d.max,
      step: d.step,
      options,
      condition: d.condition?.trim() || undefined,
      fileType: d.fileType,
      alert: d.alerttype,
      ...(d.type === 'divider' && { divider: d.style ?? 'fade', color: d.color, hue: d.hue }),
      ...(d.type === 'image' && {
        image: d.image && propertyImage(wallpaperPath, d.image),
        fit: d.alignment === 'fit',
        url: d.url || undefined,
      }),
      sortKey: d.order ?? d.index ?? Number.MAX_SAFE_INTEGER,
    })
  }

  result.sort((a, b) => a.sortKey - b.sortKey)
  return result.map(({ sortKey: _sortKey, ...prop }) => prop)
}

const readJson = (file: string) =>
  Effect.tryPromise({ try: () => fs.readFile(file, 'utf-8'), catch: toError }).pipe(
    Effect.flatMap(decodeJson(Schema.Unknown, file)),
    Effect.orElseSucceed(() => null),
  )

/**
 * The settings a wallpaper's project.json offers, in `locale` where it is translated. None when the
 * file is missing or is not JSON. `assetsDir` is the installed Wallpaper Engine's, whose words some
 * texts use.
 */
export const listProperties = (
  wallpaperPath: string,
  { locale = 'en', assetsDir = null }: { locale?: string; assetsDir?: string | null } = {},
): Effect.Effect<WallpaperProperty[]> =>
  Effect.gen(function* () {
    const language = wallpaperLanguage(locale)
    const words = assetsDir
      ? yield* readJson(path.join(assetsDir, '../locale', `ui_${language}.json`))
      : null
    return parseProjectProperties(yield* readJson(path.join(wallpaperPath, 'project.json')), {
      wallpaperPath,
      language,
      words: Schema.is(Translations)(words) ? words : {},
    })
  })

const PREVIEW_CANDIDATES = ['preview.jpg', 'preview.png', 'preview.gif']

/**
 * Title and preview image of one wallpaper folder, read from its project.json
 * without a library scan. Without a project.json it reads, the first preview
 * file there is the image.
 */
export const readProjectSummary = (
  wallpaperPath: string,
): Effect.Effect<{ title?: string; thumbnail: string }> =>
  readProject(wallpaperPath).pipe(
    Effect.map((project) => ({
      title: project.title,
      thumbnail: project.preview ? path.join(wallpaperPath, project.preview) : '',
    })),
    Effect.catch(() =>
      Effect.promise(async () => {
        for (const candidate of PREVIEW_CANDIDATES) {
          const candidatePath = path.join(wallpaperPath, candidate)
          const found = await fs.access(candidatePath).then(
            () => true,
            () => false,
          )
          if (found) return { thumbnail: candidatePath }
        }
        return { thumbnail: '' }
      }),
    ),
  )
