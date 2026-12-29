import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Schema } from 'effect'
import {
  MAKER_PARTICLE_VALUES,
  MAKER_SOURCE_FILE,
  MakerDocument,
  makerLayerEffects,
  type MakerLayer,
  type MakerUserProperty,
} from '@wallpaperx/contracts/maker'
import { settingTexts } from '@wallpaperx/maker-settings'
import { LIVE_LAYER, vector } from './maker-scripts'
import { serializePropertyValue } from './wallpaper-properties'

// Keeps what Create does not know of a wallpaper made elsewhere. A save builds the project's files
// twice: for the document as it was opened and as it is now. What differs between the two is what
// the user changed, and only that is written over the wallpaper's own files.

export type Json = Record<string, unknown>

/** What a project was opened from: the wallpaper's own files, and the document they became. */
export const MakerOriginal = Schema.Struct({
  scene: Schema.Record(Schema.String, Schema.Unknown),
  project: Schema.Record(Schema.String, Schema.Unknown),
  document: MakerDocument,
})
export type MakerOriginal = typeof MakerOriginal.Type

/** The generated scene.json and project.json of a document. */
export interface MakerManifests {
  document: MakerDocument
  scene: Json
  project: Json
}

const opened = new Map<string, { modified: number; original: MakerOriginal }>()

/** What the project in a folder was opened from; undefined for one made in Create. */
export async function readOriginal(
  dir: string,
  document: MakerDocument,
): Promise<MakerOriginal | undefined> {
  if (!document.source) return undefined
  const file = path.join(dir, MAKER_SOURCE_FILE)
  const { mtimeMs: modified } = await fs.stat(file).catch(() => {
    throw new Error(`This project can’t be saved without its ${MAKER_SOURCE_FILE}`)
  })
  const known = opened.get(file)
  if (known?.modified === modified) return known.original
  const original = Schema.decodeUnknownSync(Schema.fromJsonString(MakerOriginal))(
    await fs.readFile(file, 'utf8'),
  )
  opened.set(file, { modified, original })
  return original
}

export const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value with what drives it: a user property, a script or an animation. */
export const isWrapper = (value: unknown): value is Json =>
  isJson(value) && ['value', 'user', 'script', 'animation'].some((key) => key in value)

// What a layer's fields, and a particle's, are when scene.json leaves them out
const DEFAULTS: Json = {
  visible: true,
  ...LIVE_LAYER,
  parallaxDepth: vector(1, 1),
  colorn: LIVE_LAYER.color,
  ...Object.fromEntries(MAKER_PARTICLE_VALUES.map(({ field }) => [field, 1])),
}
// Vectors whose components change one at a time, so a depth Create does not show stays
const PLACES = new Set(['origin', 'angles', 'scale', 'parallaxDepth', 'size'])

const numbers = (value: unknown): number[] | null => {
  if (typeof value !== 'string' || !value.trim()) return null
  const parts = value.trim().split(/\s+/).map(Number)
  return parts.every(Number.isFinite) ? parts : null
}

function mergePlace(key: string, ...values: unknown[]): string | undefined {
  const [original, base, next] = values.map((value) => numbers(value ?? DEFAULTS[key]))
  if (!original || !base || !next || base.length !== next.length || original.length < next.length)
    return undefined
  return vector(
    ...original.map((own, axis) => {
      if (next[axis] === base[axis]) return own
      // X and Y can be measured from another layer, or from an edge of the layer's picture
      return key === 'origin' && axis < 2 ? own + next[axis] - base[axis] : next[axis]
    }),
  )
}

const DRIVERS = new Set(['user', 'animation', 'scriptproperties'])

/** What `original` is once the change from `base` to `next` is made to it. */
export function merge(original: unknown, base: unknown, next: unknown, key = ''): unknown {
  if (isDeepStrictEqual(base, next)) return original
  // What the wallpaper left out reads as `base`, so there is nothing of its own to keep
  if (original === undefined) return next
  // Which files a sound picks from changes as a whole
  if (key === 'sound') return next
  if ([original, base, next].some(isWrapper)) {
    const wrap = (value: unknown) => (isWrapper(value) ? value : { value: value ?? DEFAULTS[key] })
    const merged = mergeFields(wrap(original), wrap(base), wrap(next), (field) =>
      field === 'value' ? key : field,
    )
    const fields = Object.keys(merged)
    return fields.length === 0 || (fields.length === 1 && 'value' in merged) ? merged.value : merged
  }
  if (PLACES.has(key)) {
    const place = mergePlace(key, original, base, next)
    if (place !== undefined) return place
  }
  if (isJson(next))
    return mergeFields(isJson(original) ? original : {}, isJson(base) ? base : {}, next)
  // What drove a value goes as a whole
  if (next === undefined && DRIVERS.has(key)) return undefined
  // A block Create leaves out once all it knows is at its default can still hold what it doesn't
  if (next === undefined && isJson(original) && isJson(base)) {
    const left = mergeFields(original, base, {})
    return Object.keys(left).length > 0 ? left : undefined
  }
  if (next === undefined && Array.isArray(original) && Array.isArray(base)) {
    const left = merge(original, base, [])
    return Array.isArray(left) && left.some((item) => item !== null) ? left : undefined
  }
  const slots = key === 'usertextures'
  if (slots && base === undefined) return merge(original, [], next, key)
  if (Array.isArray(next) && Array.isArray(original) && Array.isArray(base)) {
    const framed = [original, base, next].every((keys) =>
      keys.every((key) => isJson(key) && 'frame' in key),
    )
    if (framed && original.length === base.length) {
      // A keyframe is the one that was at its frame, or, when one was only moved, in its place
      return next.map((key, index) => {
        const same = base.findIndex(({ frame }) => frame === key.frame)
        const at = same < 0 && base.length === next.length ? index : same
        return at < 0 ? key : merge(original[at], base[at], key)
      })
    }
    // Texture slots and shader passes count from the first; other lists change as a whole
    const placed = slots || [...original, ...base, ...next].some((item) => !isJson(item))
    if (!placed && base.length !== next.length) return next
    const length = Math.max(original.length, base.length, next.length)
    const merged = Array.from({ length }, (_, index) =>
      merge(original[index], base[index], next[index]),
    )
    while (merged.length > original.length && merged.at(-1) === undefined) merged.pop()
    return merged.map((item) => item ?? null)
  }
  return next
}

function mergeFields(original: Json, base: Json, next: Json, named = (field: string) => field) {
  const merged = { ...original }
  for (const field of new Set([...Object.keys(base), ...Object.keys(next)])) {
    const value = merge(original[field], base[field], next[field], named(field))
    if (value === undefined) delete merged[field]
    else merged[field] = value
  }
  return merged
}

/** Whether a value names a user property that `names` holds. */
const follows = (value: Json, names: ReadonlySet<string>) => {
  const { user } = value
  const name = isJson(user) ? user.name : user
  return typeof name === 'string' && names.has(name)
}

/** A value without the links to user properties that are gone; each keeps the value it had. */
function unlink(value: unknown, gone: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item) => unlink(item, gone))
  if (!isJson(value)) return value
  const entries = Object.entries(value).map(([key, item]) => [key, unlink(item, gone)] as const)
  if (!follows(value, gone)) return Object.fromEntries(entries)
  const rest = Object.fromEntries(entries.filter(([key]) => key !== 'user'))
  return Object.keys(rest).length === 1 && 'value' in rest ? rest.value : rest
}

/** A value whose links to user properties go by the names those have now. */
function relink(value: unknown, names: ReadonlyMap<string, string>, slots = false): unknown {
  const named = (link: unknown): unknown =>
    typeof link === 'string'
      ? (names.get(link) ?? link)
      : isJson(link) && typeof link.name === 'string'
        ? { ...link, name: names.get(link.name) ?? link.name }
        : link
  if (Array.isArray(value)) return value.map((item) => (slots ? named(item) : relink(item, names)))
  if (!isJson(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === 'user' ? named(item) : relink(item, names, key === 'usertextures'),
    ]),
  )
}

/** The names the settings an opened wallpaper came with have now, by those they had there. */
const renamed = (document: MakerDocument) =>
  new Map(
    document.properties.flatMap(({ name, source }) =>
      source === undefined ? [] : [[source, name] as const],
    ),
  )

const shown = (visible: unknown) => (isWrapper(visible) ? visible.value : visible) !== false

/**
 * A layer or effect hidden or shown here stays so: the user property it follows would undo that
 * when the wallpaper starts, unless it says the same.
 */
function settleVisible(result: Json, base: Json, next: Json, properties: MakerUserProperty[]) {
  const { visible } = result
  if (shown(base.visible) === shown(next.visible) || !isWrapper(visible)) return result
  const { user, ...rest } = visible
  const link = isJson(user) ? user : { name: user }
  const property = properties.find(({ name }) => name === link.name)
  const says =
    property && ('condition' in link ? property.value === link.condition : property.value === '1')
  if (user === undefined || says === shown(next.visible)) return result
  const alone = Object.keys(rest).every((key) => key === 'value')
  return { ...result, visible: alone ? shown(next.visible) : rest }
}

// Fields that move a picture placed by one of its edges, when they change
const ALIGNED = ['size', 'scale'] as const

/** An origin with the X and Y of another, whatever drives it; an animated one stays as it is. */
function placedAt(origin: unknown, at: unknown) {
  const place = numbers(isWrapper(at) ? at.value : at)
  if (!place || (isWrapper(origin) && 'animation' in origin)) return origin
  const own = numbers(isWrapper(origin) ? origin.value : origin)
  const value = vector(place[0], place[1], own?.[2] ?? 0)
  return isWrapper(origin) ? { ...origin, value } : value
}

/** Places a picture by its middle once its size changes, as Create scales it around that. */
function settleAlignment(result: Json, base: Json, next: Json): Json {
  const { alignment, origin } = result
  if (typeof alignment !== 'string' || alignment === 'center') return result
  if (ALIGNED.every((key) => isDeepStrictEqual(base[key], next[key]))) return result
  const middle = numbers(isWrapper(next.origin) ? next.origin.value : next.origin)
  const own = numbers(isWrapper(origin) ? origin.value : origin)
  if (!middle || (isWrapper(origin) && 'animation' in origin)) return result
  const value = vector(middle[0], middle[1], own?.[2] ?? 0)
  return {
    ...result,
    alignment: 'center',
    origin: isWrapper(origin) ? { ...origin, value } : value,
  }
}

const list = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isJson) : [])

/** The scene with the changes made to the document since it was opened, and nothing else. */
export function mergeScene(original: Json, base: MakerManifests, next: MakerManifests): Json {
  const { objects: _base, globalanimations: _clocks, ...baseRest } = base.scene
  const { objects: _next, globalanimations, ...nextRest } = next.scene
  const merged = mergeFields(original, baseRest, nextRest)
  // Those the wallpaper came with aren't in the document, and its layers still play on them
  const clocks = [...list(original.globalanimations), ...list(globalanimations)]
  if (clocks.length > 0) merged.globalanimations = clocks
  const { width, height } = next.document
  if (
    isJson(merged.general) &&
    (width !== base.document.width || height !== base.document.height)
  ) {
    const own = isJson(original.general) ? original.general.orthogonalprojection : undefined
    // One that fits the screen gets a size of its own; a 3D scene has none
    if (isJson(own)) {
      const { auto: _auto, ...rest } = own
      merged.general.orthogonalprojection = { ...rest, width, height }
    } else merged.general.orthogonalprojection = own ?? null
  }
  // The document that was opened has a layer for every object, in the same order
  const originals = Array.isArray(original.objects) ? original.objects : []
  const before = new Map(list(base.scene.objects).map((object) => [object.id, object]))
  const now = new Map(list(next.scene.objects).map((object) => [object.id, object]))
  const { properties } = next.document
  // An effect can be pasted on another layer, so its original is looked for in the whole scene
  const effectsBefore = new Map<number, { original: Json; base: Json }>()
  base.document.layers.forEach((layer, place) => {
    const generated = list(before.get(layer.id)?.effects)
    const { effects } = isJson(originals[place]) ? originals[place] : {}
    const own = list(effects)
    makerLayerEffects(layer).forEach(({ id }, at) => {
      const was = generated.find((effect) => effect.id === id)
      if (was && own[at]) effectsBefore.set(id, { original: own[at], base: was })
    })
  })
  const mergeEffects = (layer: MakerLayer, effects: unknown) => {
    const sources = new Map(makerLayerEffects(layer).map(({ id, source }) => [id, source]))
    return list(effects).map((effect) => {
      const from = effectsBefore.get(sources.get(Number(effect.id)) ?? 0)
      if (!from) return effect
      const merged = mergeFields(from.original, from.base, effect)
      return settleVisible(merged, from.base, effect, properties)
    })
  }
  // Pictures now placed by their middle, which what is in them is measured from
  const settled = new Set<number>()
  const results = next.document.layers.flatMap(
    (layer): { layer: MakerLayer; object: unknown }[] => {
      const object = now.get(layer.id)
      if (!object) return []
      const as = (result: unknown) => [{ layer, object: result }]
      const place = base.document.layers.findIndex(({ id }) => id === layer.source)
      const source = base.document.layers[place]
      const own: unknown = originals[place]
      const was = source && before.get(source.id)
      // Not an object at all, so there is nothing to change in it
      if (was && own !== undefined && !isJson(own)) {
        return as(isDeepStrictEqual(was, object) ? own : object)
      }
      if (!isJson(own) || !was) {
        const effects = mergeEffects(layer, object.effects)
        return as(effects.length > 0 ? { ...object, effects } : object)
      }
      const { effects, animationlayers, ...fields } = object
      const { effects: hadEffects, animationlayers: hadAnimations, ...had } = was
      const result = settleAlignment(
        settleVisible(mergeFields(own, had, fields), had, fields, properties),
        had,
        fields,
      )

      if (!isDeepStrictEqual(hadEffects, effects)) {
        const kept = mergeEffects(layer, effects)
        if (kept.length > 0) result.effects = kept
        else delete result.effects
      }
      if (!isDeepStrictEqual(hadAnimations, animationlayers)) {
        const old = list(hadAnimations)
        const originalAnimations = list(own.animationlayers)
        const kept = list(animationlayers).map((item) => {
          const same = old.findIndex(({ id }) => id === item.id)
          // A copy of the layer plays the same animations under ids of its own
          const at =
            same < 0 && layer.id !== layer.source
              ? old.findIndex(({ animation }) => animation === item.animation)
              : same
          return originalAnimations[at] ? mergeFields(originalAnimations[at], old[at], item) : item
        })
        if (kept.length > 0) result.animationlayers = kept
        else delete result.animationlayers
      }
      if (result.alignment !== own.alignment) settled.add(layer.id)
      return as(result)
    },
  )
  merged.objects = results.map(({ layer, object }) => {
    if (!isJson(object) || layer.parent === undefined || !settled.has(layer.parent)) return object
    return { ...object, origin: placedAt(object.origin, now.get(layer.id)?.origin) }
  })
  const left = new Set(properties.map(({ name, source }) => source ?? name))
  const gone = new Set(
    base.document.properties.flatMap(({ name }) => (left.has(name) ? [] : [name])),
  )
  const names = renamed(next.document)
  const linked = names.size > 0 ? relink(merged, names) : merged
  const unlinked = gone.size > 0 ? unlink(linked, gone) : linked
  return isJson(unlinked) ? unlinked : merged
}

/** What an entry of `general.properties`, or one of its choices, says or has a token for. */
export function settingWords(entry: unknown, option?: string): unknown {
  if (!isJson(entry)) return undefined
  if (option === undefined) return entry.text
  return list(entry.options).find(({ value }) => serializePropertyValue(value) === option)?.label
}

/**
 * The settings with the words and translations that changed. Those the wallpaper came with keep its
 * own tokens, which a save would otherwise name after the setting.
 */
function settleWords(general: Json, original: Json, base: MakerManifests, next: MakerManifests) {
  const ours = isJson(next.project.general) ? next.project.general : {}
  const own = isJson(original.general) ? original.general : {}
  const entries = (from: Json) => (isJson(from.properties) ? from.properties : {})
  const properties = { ...entries(general) }
  const localization = { ...(isJson(own.localization) && own.localization) }
  const before = settingTexts(base.document.properties)
  const sources = new Map(next.document.properties.map(({ name, source }) => [name, source]))
  for (const { name, option, token, ...words } of settingTexts(next.document.properties)) {
    const from = sources.get(name) ?? name
    const was = before.find((text) => text.name === from && text.option === option)
    const had = settingWords(entries(own)[from], option)
    const kept =
      had !== undefined &&
      was?.text === words.text &&
      was.phrase === words.phrase &&
      isDeepStrictEqual(was.translations ?? {}, words.translations ?? {})
    let said = kept ? had : settingWords(entries(ours)[name], option)
    if (!kept && said === token) {
      const taken = (key: string) =>
        key !== had && Object.values(localization).some((texts) => isJson(texts) && key in texts)
      while (typeof said === 'string' && taken(said)) said = `${said}_2`
      for (const [language, texts] of Object.entries(
        isJson(ours.localization) ? ours.localization : {},
      )) {
        if (!isJson(texts) || texts[token] === undefined) continue
        const others = localization[language]
        localization[language] = { ...(isJson(others) && others), [String(said)]: texts[token] }
      }
    }
    const entry = properties[name]
    if (!isJson(entry) || said === undefined) continue
    properties[name] =
      option === undefined
        ? { ...entry, text: said }
        : {
            ...entry,
            options: list(entry.options).map((choice) =>
              serializePropertyValue(choice.value) === option ? { ...choice, label: said } : choice,
            ),
          }
  }
  return {
    ...general,
    properties,
    ...(Object.keys(localization).length > 0 && { localization }),
  }
}

/** The settings numbered in the order they are in here, once that isn't the one they came in. */
function settleOrder({ properties }: Json, base: MakerManifests, next: MakerManifests): Json {
  const entries = isJson(properties) ? properties : {}
  const names = renamed(next.document)
  const wanted = next.document.properties.map(({ name }) => name)
  const came = base.document.properties
    .map(({ name }) => names.get(name) ?? name)
    .filter((name) => wanted.includes(name))
  if (isDeepStrictEqual(came, wanted)) return entries
  // Those Create doesn't know stay after the one they were after
  const following = new Map<string, string[]>()
  const place = (name: string) => {
    const entry = entries[name]
    return isJson(entry) ? Number(entry.order ?? entry.index ?? 0) : 0
  }
  let last = ''
  for (const name of Object.keys(entries).toSorted((a, b) => place(a) - place(b))) {
    if (came.includes(name)) last = name
    else if (!wanted.includes(name) && name !== 'schemecolor')
      following.set(last, [...(following.get(last) ?? []), name])
  }
  const order = ['', ...wanted].flatMap((name) => [
    ...(name ? [name] : []),
    ...(following.get(name) ?? []),
  ])
  return Object.fromEntries(
    Object.entries(entries).map(([name, entry]) => {
      const index = order.indexOf(name)
      return [name, isJson(entry) && index >= 0 ? { ...entry, index, order: 100 + index } : entry]
    }),
  )
}

// What says the wallpaper is a Workshop item, which a copy of it is not
const PUBLISHED = ['workshopid', 'workshopurl', 'approved', 'monetization', 'visibility']

/** The project settings with the changes made to the document since it was opened. */
export function mergeProject(original: Json, base: MakerManifests, next: MakerManifests): Json {
  const known = new Set(base.document.properties.map(({ name }) => name))
  // A renamed property keeps what it came with under its new name
  const names = renamed(next.document)
  const placed = new Set([...known, ...names.values()])
  // Where a property is listed is its own, not its place among those Create knows
  const unplaced = (project: Json): Json => {
    const { general } = project
    if (!isJson(general) || !isJson(general.properties)) return project
    const properties = Object.entries(general.properties).map(([name, entry]) => {
      if (!placed.has(name) || !isJson(entry)) return [name, entry] as const
      const { index: _index, order: _order, ...rest } = entry
      return [name, rest] as const
    })
    const { localization: _localization, ...others } = general
    return { ...project, general: { ...others, properties: Object.fromEntries(properties) } }
  }
  const rename = (project: Json): Json => {
    const { general } = project
    if (!isJson(general) || !isJson(general.properties)) return project
    const properties = Object.entries(general.properties).map(
      ([name, entry]) => [names.get(name) ?? name, entry] as const,
    )
    return { ...project, general: { ...general, properties: Object.fromEntries(properties) } }
  }
  const merged = mergeFields(
    rename(original),
    rename(unplaced(base.project)),
    unplaced(next.project),
  )
  for (const field of PUBLISHED) delete merged[field]
  if (isJson(merged.general) && isJson(merged.general.properties)) {
    for (const { name } of next.document.properties) known.delete(name)
    for (const removed of known) delete merged.general.properties[removed]
    const general = settleWords(merged.general, original, base, next)
    return { ...merged, general: { ...general, properties: settleOrder(general, base, next) } }
  }
  return merged
}
