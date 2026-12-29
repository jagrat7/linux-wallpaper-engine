import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import * as path from 'node:path'
import { Schema } from 'effect'
import {
  MAKER_EFFECTS,
  MakerEffectDefinition,
  type MakerAction,
  type MakerDocument,
  type MakerEffectFile,
  type MakerFoundEffect,
} from '@wallpaperx/contracts/maker'
import { parseLoose, readEffect, type EffectLocale } from '../../utils/effect-source'
import { makerJson } from '../../utils/maker-project'
import { TEX_FLAGS, encodeTex } from '../../utils/tex'
import { channels, exists, freeName, toRgba } from './maker.files'

// A project's own effects: copied from a shipped one or imported from elsewhere, then edited as
// the text files they are.

type AddEffect = Extract<MakerAction, { kind: 'addEffect' }>

const SHADER_STAGES = ['vert', 'frag', 'geom']
const INCLUDE = /^(\s*#\s*include\s+")([^"]+)\.h(")/gm
// A sampler's texture when none is picked: `"default":"util/white"` in its annotation
const SAMPLER_DEFAULT = /(\buniform\s+sampler\w+\s.*"default"\s*:\s*")([^"]+)(")/g

const words = (value: string) => value.replace(/[_-]+/g, ' ').trim()
/** A name for files: letters, digits, dashes and underscores. */
const stemOf = (name: string) => {
  const plain =
    name
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'effect'
  // Other scripts leave nothing to tell two names apart by
  return /[^\x20-\x7e]/.test(name) ? `${plain}_${shortHash(name)}` : plain
}
const shortHash = (name: string) => createHash('sha1').update(name).digest('hex').slice(0, 6)
/** A path with only such names in it, still another one for every other path. */
const plainPath = (file: string) =>
  file
    .split('/')
    .map((name) =>
      /^[A-Za-z0-9_-]+$/.test(name)
        ? name
        : `${name.replace(/[^A-Za-z0-9_-]+/g, '_')}_${shortHash(name)}`,
    )
    .join('/')

/** Wallpaper Engine's words for the `ui_…` keys effects are labelled with. */
const readLocale = async (assetsDir: string): Promise<EffectLocale> =>
  fs.readFile(path.join(assetsDir, '../locale/ui_en-us.json'), 'utf8').then(parseLoose, () => ({}))

/** The first of some folders to have a file, never looking outside them. */
async function readFrom(folders: readonly string[], file: string): Promise<Buffer | null> {
  for (const folder of folders) {
    const target = path.join(folder, file)
    if (!target.startsWith(folder + path.sep)) return null
    const data = await fs.readFile(target).catch(() => null)
    if (data) return data
  }
  return null
}

/** What an effect's own files say about it, `edited` ones as they are given. */
async function describeEffect(
  dir: string,
  assetsDir: string,
  id: string,
  edited: ReadonlyMap<string, string> = new Map(),
): Promise<MakerEffectDefinition> {
  // The parser asks for files as it finds them named, so it runs again once those are read
  const files = new Map<string, string | null>(edited)
  const locale = await readLocale(assetsDir)
  for (;;) {
    const missing = new Set<string>()
    const read = (file: string) => {
      const text = files.get(file)
      if (text === undefined) missing.add(file)
      return text ?? null
    }
    let effect: ReturnType<typeof readEffect> | undefined
    let failure: unknown
    try {
      effect = readEffect(id, read, locale)
    } catch (error) {
      failure = error
    }
    if (missing.size === 0) {
      if (!effect) throw failure
      const { dependencies: _dependencies, ...definition } = effect
      // As it is read back from the document, which one that does not fit would make unreadable
      return Schema.decodeUnknownSync(MakerEffectDefinition)({
        ...definition,
        files: [],
        support: 'works',
      })
    }
    await Promise.all(
      [...missing].map(async (file) =>
        files.set(file, (await readFrom([dir, assetsDir], file))?.toString('utf8') ?? null),
      ),
    )
  }
}

/** The document with an effect's definition, in place of the one it had. */
export const withEffect = (
  document: MakerDocument,
  definition: MakerEffectDefinition,
): MakerDocument => {
  const own = document.effects ?? []
  return {
    ...document,
    effects: own.some(({ id }) => id === definition.id)
      ? own.map((effect) => (effect.id === definition.id ? definition : effect))
      : [...own, definition],
  }
}

/** A picture compiled the way its `.tex-json` asks for. */
function compileTexture(picture: Buffer, settings: Record<string, unknown>): Buffer {
  const image = nativeImage.createFromBuffer(picture)
  if (image.isEmpty()) throw new Error('A picture of that effect could not be read')
  const rgba = toRgba(image)
  const format = typeof settings.format === 'string' ? settings.format : ''
  return encodeTex({
    ...image.getSize(),
    flags:
      (settings.clampuvs ? TEX_FLAGS.clampUvs : 0) |
      (settings.nointerpolation ? TEX_FLAGS.noInterpolation : 0),
    ...(format === 'r8'
      ? { gray: channels(rgba, 1) }
      : format.startsWith('rg88')
        ? { flow: channels(rgba, 2) }
        : { rgba }),
  })
}

/**
 * Copies an effect into the project under a new id, with the materials, shaders and textures that
 * come with it. `place` gives each its name in the project; whatever else the effect names is
 * Wallpaper Engine's own and stays named as it is. Nothing is written unless all of it is there.
 */
async function copyEffect(
  dir: string,
  assetsDir: string,
  {
    from,
    folders,
    id,
    place,
    name,
  }: {
    /** The effect.json, as a path in one of the folders. */
    from: string
    folders: string[]
    id: string
    place: (stem: string, main: string) => string
    name?: string
  },
): Promise<MakerEffectDefinition> {
  const written = new Map<string, string | Buffer>()
  const read = (file: string) => readFrom(folders, file)
  const json = async (file: string) => {
    const data = await read(file)
    if (!data) throw new Error(`${file} is missing`)
    try {
      return parseLoose(data.toString('utf8'))
    } catch (error) {
      throw new Error(`${file} is not valid JSON`, { cause: error })
    }
  }
  const effect = await json(from)
  if (!Array.isArray(effect.passes)) throw new Error('That effect.json has no passes')

  // The material the effect is named after: the first that is its own
  const materials: string[] = []
  for (const { material } of effect.passes) {
    if (typeof material !== 'string' || !(await read(material))) continue
    materials.push(material.replace(/^materials\//, '').replace(/\.json$/, ''))
  }
  // Renamed only where the name would not do in a project
  const placed = (stem: string) => plainPath(place(stem, materials[0] ?? ''))

  const copyTexture = async (stem: string): Promise<string> => {
    const source = `materials/${stem}`
    const target = placed(stem)
    if (written.has(`materials/${target}.tex`)) return target
    const [tex, png, jpg, sidecar] = await Promise.all(
      ['tex', 'png', 'jpg', 'tex-json'].map((extension) => read(`${source}.${extension}`)),
    )
    const picture = png ?? jpg
    if (!tex && !picture) return stem
    const settings = sidecar ? parseLoose(sidecar.toString('utf8')) : {}
    written.set(`materials/${target}.tex`, tex ?? compileTexture(picture!, settings))
    if (picture) written.set(`materials/${target}.${png ? 'png' : 'jpg'}`, picture)
    if (sidecar) written.set(`materials/${target}.tex-json`, sidecar)
    return target
  }

  const copyShader = async (stem: string, extension: string): Promise<boolean> => {
    const file = `shaders/${placed(stem)}.${extension}`
    if (written.has(file)) return true
    const data = await read(`shaders/${stem}.${extension}`)
    if (!data) return false
    let text = data.toString('utf8')
    // Marked as copied first, as includes can name each other
    written.set(file, text)
    for (const [, , include] of text.matchAll(INCLUDE)) {
      if (!(await copyShader(include, 'h'))) continue
      text = text.replace(INCLUDE, (line, start, found, end) =>
        found === include ? `${start}${placed(include)}.h${end}` : line,
      )
    }
    for (const [, , texture] of text.matchAll(SAMPLER_DEFAULT)) {
      const target = await copyTexture(texture)
      text = text.replace(SAMPLER_DEFAULT, (line, start, found, end) =>
        found === texture ? `${start}${target}${end}` : line,
      )
    }
    written.set(file, text)
    return true
  }

  const copyMaterial = async (stem: string) => {
    const material = await json(`materials/${stem}.json`)
    for (const pass of material.passes ?? []) {
      const { shader, textures } = pass
      const stages: boolean[] = []
      for (const stage of SHADER_STAGES) stages.push(await copyShader(String(shader), stage))
      if (stages.includes(true)) pass.shader = placed(shader)
      else if (!(await exists(path.join(assetsDir, `shaders/${shader}.frag`))))
        throw new Error(`shaders/${shader}.frag is missing`)
      if (!Array.isArray(textures)) continue
      for (const [slot, texture] of textures.entries()) {
        if (typeof texture === 'string' && texture) textures[slot] = await copyTexture(texture)
      }
    }
    written.set(`materials/${placed(stem)}.json`, makerJson(material))
  }

  for (const stem of materials) await copyMaterial(stem)
  for (const pass of effect.passes) {
    if (typeof pass.material !== 'string') continue
    const stem = pass.material.replace(/^materials\//, '').replace(/\.json$/, '')
    if (materials.includes(stem)) pass.material = `materials/${placed(stem)}.json`
    else if (!(await exists(path.join(assetsDir, pass.material))))
      throw new Error(`${pass.material} is missing`)
  }
  // Its preview project and the key that finds shipped replacements are the original's
  const { preview: _preview, replacementkey: _replacementkey, ...rest } = effect
  const dependencies = [...written.keys()]
  written.set(
    `effects/${id}/effect.json`,
    makerJson({ ...rest, dependencies, ...(name && { name }) }),
  )

  // Read before anything is on disk, so one that makes no effect leaves nothing behind
  const texts = [...written].filter(([file]) => /\.(json|vert|frag|geom|h)$/.test(file))
  const definition = await describeEffect(
    dir,
    assetsDir,
    id,
    new Map(texts.map(([file, data]) => [file, data.toString()])),
  )
  for (const [file, data] of written) {
    const target = path.join(dir, file)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, data)
  }
  return definition
}

// `…/workshop/content/431960/<item>/effects/<name>/effect.json`
const WORKSHOP_ITEM = /\/workshop\/content\/431960\/(\d+)\//

// Names of the shipped effects and their files, which adding one of those writes over
const SHIPPED = new Set(
  MAKER_EFFECTS.flatMap(({ id, files }) => [
    id,
    ...files.flatMap(
      ({ to }) => /^(?:materials|shaders)\/effects\/([^/]+)\.\w+$/.exec(to)?.[1] ?? [],
    ),
  ]),
)

/** The first of `stem`, `stem-2`, ... that is neither in the project nor a shipped effect's. */
const freeEffect = (dir: string, stem: string) =>
  freeName(path.join(dir, 'effects'), SHIPPED.has(stem) ? `${stem}-own` : stem)

/** Copies a shipped effect or one of the project's own, or imports one from elsewhere. */
export async function addEffect(
  dir: string,
  { from, name }: AddEffect,
  assetsDir: string,
): Promise<MakerEffectDefinition> {
  const effects = path.join(dir, 'effects')
  if ('path' in from) {
    const file = path.resolve(from.path)
    if (path.basename(file) !== 'effect.json') throw new Error('Pick a folder with an effect.json')
    const folder = path.dirname(file)
    // A project keeps materials and shaders beside its effects folder; a shipped effect in its own
    const root = file.slice(0, Math.max(0, file.lastIndexOf('/effects/')))
    const item = WORKSHOP_ITEM.exec(file)?.[1]
    const stem = stemOf(path.basename(folder))
    // A second import is another copy, as the first may have been edited since
    const id = item
      ? `workshop/${item}/${await freeName(path.join(effects, 'workshop', item), stem)}`
      : await freeEffect(dir, stem)
    return copyEffect(dir, assetsDir, {
      from: 'effect.json',
      // Wallpaper Engine's quick effects keep the pictures they have in common beside them
      folders: [
        folder,
        ...(root ? [root] : []),
        path.join(folder, 'preview'),
        ...(path.dirname(folder) === path.join(assetsDir, 'quickeffects')
          ? [path.join(folder, '../shared')]
          : []),
      ],
      id,
      place: item ? (stem) => `${id}/${stem}` : placeUnder(id),
      name,
    })
  }
  const title = name ?? `${words(path.basename(from.effect))} copy`
  const id = await freeEffect(dir, stemOf(title.toLowerCase()))
  const own = path.join(effects, from.effect)
  const shipped = path.join(assetsDir, 'effects', from.effect)
  return copyEffect(dir, assetsDir, {
    from: 'effect.json',
    folders: (await exists(path.join(own, 'effect.json')))
      ? [own, dir]
      : [shipped, path.join(shipped, 'preview')],
    id,
    place: placeUnder(id),
    name: title,
  })
}

/** Names an effect's main material and shader after it, as Wallpaper Engine does, and the rest under it. */
const placeUnder = (id: string) => (stem: string, main: string) =>
  stem === main ? `effects/${id}` : `effects/${id}/${stem.replace(/^effects\//, '')}`

/** The files of an effect that are the project's own, its effect.json first and shaders before includes. */
export async function readEffectFiles(dir: string, id: string): Promise<MakerEffectFile[]> {
  const files: MakerEffectFile[] = []
  const add = async (file: string): Promise<string | null> => {
    if (files.some((known) => known.path === file)) return null
    const text = await fs.readFile(path.join(dir, file), 'utf8').catch(() => null)
    if (text !== null) files.push({ path: file, text })
    return text
  }
  const effect = await add(`effects/${id}/effect.json`)
  if (effect === null) throw new Error('That effect is no longer in the project')
  const parse = (text: string) => {
    try {
      return parseLoose(text)
    } catch {
      return {}
    }
  }
  const shaders: string[] = []
  for (const { material } of parse(effect).passes ?? []) {
    const text = typeof material === 'string' ? await add(material) : null
    for (const { shader } of (text && parse(text).passes) || []) shaders.push(String(shader))
  }
  const includes: string[] = []
  for (const shader of shaders) {
    for (const stage of SHADER_STAGES) {
      const text = await add(`shaders/${shader}.${stage}`)
      for (const [, , include] of text?.matchAll(INCLUDE) ?? []) includes.push(include)
    }
  }
  // Grows while it is read, as includes name others
  for (const include of includes) {
    const text = await add(`shaders/${include}.h`)
    for (const [, , nested] of text?.matchAll(INCLUDE) ?? []) includes.push(nested)
  }
  return files
}

/** Writes edited files of an effect, once they still make one. */
export async function writeEffectFiles(
  dir: string,
  assetsDir: string,
  id: string,
  files: readonly MakerEffectFile[],
): Promise<MakerEffectDefinition> {
  const edited = new Map(files.map((file) => [file.path, file.text]))
  const definition = await describeEffect(dir, assetsDir, id, edited)
  for (const [file, text] of edited) {
    const target = path.join(dir, file)
    await fs.mkdir(path.dirname(target), { recursive: true })
    await fs.writeFile(target, text)
  }
  return definition
}

// How deep effects are looked for in a picked folder: `<project>/effects/workshop/<item>/<name>`
const DEPTH = 6

// A picked folder can be a whole disk
const MOST_FOLDERS = 20_000

async function* effectFilesIn(
  folder: string,
  depth = DEPTH,
  left = { folders: MOST_FOLDERS },
): AsyncGenerator<string> {
  if (left.folders-- <= 0) return
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
  if (entries.some((entry) => entry.isFile() && entry.name === 'effect.json')) {
    yield path.join(folder, 'effect.json')
    return
  }
  if (depth === 0) return
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      yield* effectFilesIn(path.join(folder, entry.name), depth - 1, left)
  }
}

/** The effects in a folder, or in the Workshop items Steam keeps beside this Wallpaper Engine. */
export async function findEffects(
  folder: string | undefined,
  assetsDir: string,
): Promise<MakerFoundEffect[]> {
  const locale = await readLocale(assetsDir)
  const found: MakerFoundEffect[] = []
  const collect = async (root: string, from: string) => {
    for await (const file of effectFilesIn(root)) {
      const { name } = await fs.readFile(file, 'utf8').then(parseLoose, () => ({}))
      const folderName = words(path.basename(path.dirname(file)))
      const title = typeof name === 'string' && name ? (locale[name] ?? name) : folderName
      found.push({ path: file, name: title, from })
    }
  }
  if (folder) await collect(folder, path.basename(folder))
  else {
    const items = path.join(assetsDir, '../../../workshop/content/431960')
    for (const item of await fs.readdir(items).catch(() => [])) {
      const effects = path.join(items, item, 'effects')
      if (!(await exists(effects))) continue
      const { title } = await fs
        .readFile(path.join(items, item, 'project.json'), 'utf8')
        .then(parseLoose, () => ({}))
      await collect(effects, typeof title === 'string' && title ? title : item)
    }
  }
  return found.toSorted((a, b) => a.name.localeCompare(b.name))
}
