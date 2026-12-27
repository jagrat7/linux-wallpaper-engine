import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Effect, Option, Schema } from 'effect'
import { PROPERTY_CONTROL_TYPES, type WallpaperProperty } from '@wallpaperx/contracts/wallpaper'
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

// The block of project.json the host program's PropertyParser reads
const ProjectProperties = Schema.Struct({
  general: Schema.Struct({ properties: Schema.Record(Schema.String, Schema.Unknown) }),
})

const Property = Schema.Struct({
  type: Schema.Literals(PROPERTY_CONTROL_TYPES),
  text: lenient(Schema.String),
  value: Schema.optionalKey(Schema.Unknown),
  min: lenient(Schema.Finite),
  max: lenient(Schema.Finite),
  step: lenient(Schema.Finite),
  order: lenient(Schema.Finite),
  index: lenient(Schema.Finite),
  options: lenient(Schema.Array(Schema.Unknown)),
})

const PropertyOption = Schema.Struct({
  label: Schema.Union([Schema.String, Schema.Finite]),
  value: Schema.optionalKey(Schema.Unknown),
})

const decodeProjectProperties = Schema.decodeUnknownOption(ProjectProperties)
const decodeProperty = Schema.decodeUnknownOption(Property)
const decodeOption = Schema.decodeUnknownOption(PropertyOption)

// Extract user-settable properties from a parsed project.json. This reads the
// same `general.properties` block the host program's PropertyParser consumes, so it
// works even for wallpapers whose full project the host program fails to load.
export function parseProjectProperties(project: unknown): WallpaperProperty[] {
  const parsedProject = decodeProjectProperties(project)
  if (Option.isNone(parsedProject)) return []

  const result: Array<WallpaperProperty & { sortKey: number }> = []

  for (const [name, def] of Object.entries(parsedProject.value.general.properties)) {
    const parsed = decodeProperty(def)
    if (Option.isNone(parsed)) continue
    const d = parsed.value

    const options = d.options?.flatMap((option) => {
      const parsedOption = decodeOption(option)
      if (Option.isNone(parsedOption)) return []
      const { label, value } = parsedOption.value
      if (value === undefined) return []
      return [{ label: String(label), value: serializePropertyValue(value) }]
    })

    result.push({
      name,
      type: d.type,
      text: d.text ?? name,
      value: serializePropertyValue(d.value),
      min: d.min,
      max: d.max,
      step: d.step,
      options,
      sortKey: d.order ?? d.index ?? Number.MAX_SAFE_INTEGER,
    })
  }

  result.sort((a, b) => a.sortKey - b.sortKey)
  return result.map(({ sortKey: _sortKey, ...prop }) => prop)
}

/** A wallpaper's customizable properties, read from its project.json. None when the file is missing or is not JSON. */
export const listProperties = (wallpaperPath: string): Effect.Effect<WallpaperProperty[]> => {
  const file = path.join(wallpaperPath, 'project.json')
  return Effect.tryPromise({ try: () => fs.readFile(file, 'utf-8'), catch: toError }).pipe(
    Effect.flatMap(decodeJson(Schema.Unknown, file)),
    Effect.map(parseProjectProperties),
    Effect.orElseSucceed(() => []),
  )
}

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
