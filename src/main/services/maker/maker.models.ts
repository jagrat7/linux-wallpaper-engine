import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { parsePuppet } from '@wallpaperx/puppet/compile'
import { pointsOf } from '@wallpaperx/puppet/pose'
import { Schema } from 'effect'
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js'
import {
  MAKER_MAX_IMAGE_SIDE,
  nextMakerId,
  type MakerAction,
  type MakerAnimation,
  type MakerDocument,
  type MakerLayer,
  type MakerPuppet,
} from '@wallpaperx/contracts/maker'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { hostExecFileAsync } from '../../utils/host'
import { makerJson } from '../../utils/maker-project'
import { readLook } from '../../utils/maker-material'
import { readMdl, type MdlClip } from '../../utils/mdl'
import { writeMdl } from '../../utils/mdl-writer'
import { readModelScene, type SceneMaterial } from '../../utils/model-scene'
import { openPackage } from '../../utils/pkg'
import { encodeTex, readTexSize } from '../../utils/tex'
import { exists, freeAsset, toRgba } from './maker.files'
import { compileSource, renameSource } from './maker.puppets'

// Adding puppets and 3D models: from wherever a model is, with the files it uses, to a project.

/** A model and the files it names, by their path from the project folder it was made in. */
interface Source {
  /** What its layer is called, and its files are named after. */
  name: string
  mdl: Buffer
  read(this: void, relative: string): Promise<Buffer | null>
  /** Where the files were looked for, for a message. */
  where: string
  /** What the model was added without. */
  note?: string
  /** What the editor made a puppet of, to go on editing it. */
  puppet?: string
}

type ModelAction = Extract<MakerAction, { kind: 'addModel' }>

/**
 * Copies a picked model into the project, with the pictures, materials and shaders it uses, and
 * returns its layer, or the models to pick from. The renderer stops at a file it cannot find, which
 * would take the whole wallpaper down, so everything is checked before anything is written. Throws
 * an error to show.
 */
export async function addModel(
  dir: string,
  action: ModelAction,
  assetsDir: string,
  canAnimateModels: boolean,
  canRigPuppets = true,
): Promise<
  { layer: (document: MakerDocument) => MakerLayer; note?: string } | { models: string[] }
> {
  const found = await openSource(dir, action, canAnimateModels, canRigPuppets)
  if ('models' in found) return found
  return { layer: await writeModel(dir, found, assetsDir, canAnimateModels), note: found.note }
}

/** Opens the picked file, turning one that is not a compiled model into one. */
async function openSource(
  dir: string,
  { path: file, model, plain = false }: ModelAction,
  canAnimateModels: boolean,
  canRigPuppets: boolean,
): Promise<Source | { models: string[] }> {
  const extension = path.extname(file).toLowerCase()
  const fileName = path.basename(file).replace(/_puppet(?=\.(mdl|json)$)/i, '')
  const name = path.basename(fileName, path.extname(fileName))

  if (extension === '.pkg') {
    const packed = await openPackage(file)
    const models = packed.names.filter((entry) => /\.mdl$/i.test(entry))
    if (models.length === 0) throw new Error('That scene has no puppets or 3D models in it')
    const picked = models.length === 1 ? models[0] : models.find((entry) => entry === model)
    if (!picked) return { models: models.toSorted() }
    const mdl = await packed.read(picked)
    if (!mdl) throw new Error('That scene package is cut short')
    return {
      name: path.basename(picked).replace(/(_puppet)?\.mdl$/i, ''),
      mdl,
      read: packed.read,
      where: 'the scene package',
    }
  }

  if (extension === '.obj' || extension === '.fbx') {
    return convertScene(dir, file, name, canAnimateModels, plain)
  }

  // Models name their files from the project folder, which holds `models` and `materials`
  const inModels = file.lastIndexOf(`${path.sep}models${path.sep}`)
  if (inModels < 0) {
    throw new Error('Pick the model where its project keeps it, in a folder named “models”')
  }
  const where = file.slice(0, inModels)
  const read = (relative: string) => fs.readFile(path.join(where, relative)).catch(() => null)
  if (extension !== '.json') {
    const mdl = await fs.readFile(file)
    const beside = await fs.readFile(file.replace(/\.mdl$/i, '.json'), 'utf8').catch(() => null)
    // Only one that can be read is worth keeping, and the model is whole without it
    const puppet = beside && isPuppetSource(beside) ? beside : undefined
    return { name, mdl, read, where, puppet }
  }

  const puppet = await fs.readFile(file, 'utf8')
  const { model: compiled, material, texture } = await compileSource(where, puppet, canRigPuppets)
  return {
    name,
    mdl: writeMdl(compiled),
    where,
    puppet,
    read: async (relative) => {
      const own = await read(relative)
      if (own || relative !== material) return own
      // The editor writes the material apart from the puppet, and not before it is first saved
      return Buffer.from(makerJson({ passes: [picturePass(texture.replace(/^materials\//, ''))] }))
    },
  }
}

const isPuppetSource = (text: string) => {
  try {
    return parsePuppet(text).puppet.bones.length > 0
  } catch {
    return false
  }
}

const picturePass = (texture: string) => ({
  blending: 'translucent',
  cullmode: 'nocull',
  depthtest: 'disabled',
  depthwrite: 'disabled',
  shader: 'genericimage4',
  textures: [texture],
})

/** Makes a model of an OBJ or FBX file, with a material and picture for each it uses. */
async function convertScene(
  dir: string,
  file: string,
  name: string,
  canAnimateModels: boolean,
  plain: boolean,
): Promise<Source> {
  const folder = path.dirname(file)
  // A file names its pictures the way they were on the machine it was made on
  const readBeside = async (named: string) => {
    const base = named.split(/[\\/]/).at(-1) ?? named
    for (const place of [
      named.replaceAll('\\', '/'),
      base,
      `textures/${base}`,
      `${name}.fbm/${base}`,
    ]) {
      const from = path.resolve(folder, place)
      if (from.startsWith(folder + path.sep) && (await exists(from))) return fs.readFile(from)
    }
    return null
  }
  const { model, materials } = await readModelScene(
    file,
    await fs.readFile(file),
    async (sibling) => (await readBeside(sibling))?.toString('utf8') ?? null,
    canAnimateModels,
  )
  if (plain) for (const mesh of model.meshes) delete mesh.colors
  const stem = await freeAsset(dir, path.basename(file))
  const files = new Map<string, Buffer>()
  const lost: string[] = []
  for (const [index, material] of materials.entries()) {
    const own = `models/${stem}/${index + 1}`
    files.set(
      `materials/${own}.json`,
      Buffer.from(
        makerJson({
          passes: [
            modelPass(
              own,
              model.meshes.some((mesh) => mesh.colors && Number(mesh.material) === index),
            ),
          ],
        }),
      ),
    )
    files.set(`materials/${own}.tex`, await modelTexture(material, readBeside, lost))
  }
  const mdl = writeMdl({
    ...model,
    meshes: model.meshes.map((mesh) => ({
      ...mesh,
      material: `materials/models/${stem}/${Number(mesh.material) + 1}.json`,
    })),
  })
  return {
    name,
    mdl,
    where: folder,
    read: async (relative) => files.get(relative) ?? null,
    ...(lost.length > 0 && {
      note: `Added in plain colors where these pictures are missing: ${[...new Set(lost)].join(', ')}`,
    }),
  }
}

const modelPass = (texture: string, colored: boolean) => ({
  blending: 'normal',
  cullmode: 'nocull',
  depthtest: 'enabled',
  depthwrite: 'enabled',
  shader: 'generic4',
  ...(colored && { combos: { VERTEXCOLOR: 1 } }),
  textures: [texture],
})

/** A material's picture as a texture, or its plain colour when it has none that can be read. */
async function modelTexture(
  { color, picture }: SceneMaterial,
  readBeside: (name: string) => Promise<Buffer | null>,
  lost: string[],
): Promise<Buffer> {
  if (picture) {
    const data = 'data' in picture ? picture.data : await readBeside(picture.name)
    const pixels = data && decodeImage(data, 'name' in picture ? picture.name : '')
    if (pixels) return encodeTex(pixels)
    lost.push(
      'name' in picture ? (picture.name.split(/[\\/]/).at(-1) ?? '') : 'one inside the file',
    )
  }
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
  const plain = Array.from({ length: 16 }, () => [red, green, blue, 255]).flat()
  return encodeTex({ width: 4, height: 4, rgba: Uint8Array.from(plain) })
}

function decodeImage(data: Buffer, name: string) {
  if (/\.tga$/i.test(name)) {
    try {
      const pixels: { width: number; height: number; data?: unknown } = new TGALoader().parse(
        Uint8Array.from(data).buffer,
      )
      const { width, height, data: rgba } = pixels
      return rgba instanceof Uint8Array ? { width, height, rgba } : null
    } catch {
      return null
    }
  }
  let image = nativeImage.createFromBuffer(data)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  const longest = Math.max(width, height)
  if (longest > MAKER_MAX_IMAGE_SIDE) {
    image = image.resize({ width: Math.round((width * MAKER_MAX_IMAGE_SIDE) / longest) })
  }
  return { ...image.getSize(), rgba: toRgba(image) }
}

// Only what is looked at; the rest of a material is kept as it is
const Material = Schema.fromJsonString(
  Schema.Struct({
    passes: Schema.Array(
      Schema.StructWithRest(
        Schema.Struct({
          shader: Schema.String,
          textures: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
        }),
        [Schema.Record(Schema.String, Schema.Unknown)],
      ),
    ),
  }),
)

async function writeModel(
  dir: string,
  source: Source,
  assetsDir: string,
  canAnimateModels: boolean,
): Promise<(document: MakerDocument) => MakerLayer> {
  const { name, mdl, where } = source
  const { materials, masks, puppet, bounds, drawable, clips, bones } = readMdl(mdl)
  const extent = Math.max(...[0, 1, 2].map((axis) => bounds[axis + 3] - bounds[axis]))
  if (!drawable) {
    if (!canAnimateModels) throw new Error('Drawing this model takes a newer Lovely')
    await checkModel(mdl, puppet)
  }

  const safe = (relative: string) =>
    !path.isAbsolute(relative) && !relative.split(/[\\/]/).includes('..')
  const read = async (relative: string) => {
    if (!safe(relative)) {
      throw new Error(`The model points outside its project: ${relative}`)
    }
    const data = await source.read(relative)
    if (!data) throw new Error(`The model needs ${relative}, which isn’t in ${where}`)
    return data
  }
  const readMaterial = async (relative: string) => {
    const text = (await read(relative)).toString('utf8')
    // Wallpaper Engine's own materials have lines commented out
    return Schema.decodeUnknownSync(Material)(text.replace(/^\s*\/\/.*$/gm, '')).passes
  }
  const bundled = (relative: string) => exists(path.join(assetsDir, relative))
  // One Wallpaper Engine brings needs no copy, and `_rt_` names what the scene has drawn
  const isOwn = async (texture: string | null): Promise<boolean> =>
    Boolean(texture && !texture.startsWith('_rt_') && !(await bundled(`materials/${texture}.tex`)))

  const files = new Map<string, Buffer>()
  // A shader the project has itself, with the files it includes
  const addShader = async (relative: string): Promise<void> => {
    if (files.has(relative) || (await bundled(relative))) return
    const code = await read(relative)
    files.set(relative, code)
    for (const [, include] of code.toString('utf8').matchAll(/^\s*#include\s+"([^"]+)"/gm)) {
      await addShader(`shaders/${include}`)
    }
  }
  const addShaders = async (shader: string) => {
    await addShader(`shaders/${shader}.vert`)
    await addShader(`shaders/${shader}.frag`)
  }

  const place = (document: MakerDocument) => ({
    id: nextMakerId(document),
    name,
    visible: true,
    origin: [document.width / 2, document.height / 2] as [number, number],
  })
  const stem = await freeAsset(dir, `${name}.mdl`)
  // By the name Wallpaper Engine looks for a puppet's source beside it
  const model = `models/${stem}${source.puppet ? '_puppet' : ''}.mdl`
  files.set(model, mdl)

  if (puppet) {
    const passes = await readMaterial(materials[0])
    const picture = passes[0]?.textures?.[0]
    if (!picture) throw new Error('That puppet has no picture')
    const { width, height } = readTexSize(await read(`materials/${picture}.tex`))
    // The project may have other files by these names, so its pictures go by the puppet's
    const renamed = new Map([[picture, stem]])
    for (const { shader, textures = [] } of passes) {
      await addShaders(shader)
      for (const texture of textures) {
        if (!texture || renamed.has(texture) || !(await isOwn(texture))) continue
        renamed.set(texture, `${stem}/${renamed.size}`)
      }
    }
    for (const [from, to] of renamed) {
      files.set(`materials/${to}.tex`, await read(`materials/${from}.tex`))
    }
    // What ties it to the settings of the scene it came from has nothing to tie to here
    const kept = passes.map((pass) => ({
      ...Object.fromEntries(Object.entries(pass).filter(([key]) => !key.startsWith('user'))),
      textures: pass.textures?.map((texture) => (texture && renamed.get(texture)) ?? texture),
    }))
    files.set(`materials/${stem}.json`, Buffer.from(makerJson({ passes: kept })))
    let points: NonNullable<MakerPuppet['points']> = []
    // The masks that clip its parts keep their names, which the model has too
    const painted = new Map(masks.map((mask) => [mask, mask]))
    if (source.puppet) {
      const { text, masks: named } = renameSource(source.puppet, stem)
      files.set(model.replace(/\.mdl$/, '.json'), Buffer.from(text))
      for (const mask of named) painted.set(mask, mask)
      points = pointsOf((await compileSource(where, source.puppet)).model, { width, height })
    }
    for (const mask of masks)
      files.set(`materials/${mask}.tex`, await read(`materials/${mask}.tex`))
    // And the pictures as they were painted, to go on painting
    for (const [from, to] of [...painted, [picture, stem]]) {
      for (const extension of ['.png', '.jpg', '.tex-json', '.tex']) {
        const own = safe(from) && (await source.read(`materials/${from}${extension}`))
        if (own) files.set(`materials/${to}${extension}`, own)
      }
    }
    await write(dir, files)
    return (document) => {
      const layer = place(document)
      return {
        ...layer,
        kind: 'image',
        texture: stem,
        puppet: {
          model,
          ...(source.puppet && { source: true }),
          ...(points.length > 0 && { points }),
          clips,
          animations: firstAnimation(layer.id + 1, clips),
        },
        size: [width, height],
        scale: [1, 1],
        effects: [],
      }
    }
  }

  if (!(extent > 0)) throw new Error('That model is neither a puppet with bones nor a 3D model')
  // The model file names its materials, and they their textures and shaders, so all keep their paths
  const looks = new Map<string, ReturnType<typeof readLook>>()
  for (const material of new Set(materials)) {
    files.set(material, await read(material))
    const passes = await readMaterial(material)
    looks.set(material, readLook(passes[0]))
    for (const { shader, textures = [] } of passes) {
      await addShaders(shader)
      for (const texture of textures) {
        if (!(await isOwn(texture))) continue
        const image = `materials/${texture}.tex`
        files.set(image, await read(image))
      }
    }
  }
  await write(dir, files)
  return (document) => {
    const layer = place(document)
    const size = Math.round(document.height / 2)
    // Its middle goes in the canvas's, wherever its own centre is; the canvas counts Y down
    const middle = [0, 1].map((axis) => ((bounds[axis] + bounds[axis + 3]) / 2 / extent) * size)
    return {
      ...layer,
      origin: [layer.origin[0] - middle[0], layer.origin[1] + middle[1]],
      kind: 'model',
      model,
      extent,
      bounds,
      ...(canAnimateModels &&
        clips.length > 0 && {
          rig: { clips, bones, animations: firstAnimation(layer.id + 1, clips) },
        }),
      size,
      rotation: [0, 0, 0],
      // A material another model has already keeps what was changed of it
      materials: Object.fromEntries(
        [...looks].map(([name, file]) => [
          name,
          document.layers
            .map((other) => other.kind === 'model' && other.materials?.[name])
            .find(Boolean) || { values: {}, file },
        ]),
      ),
    }
  }
}

/** Writes a model's files, unless one would replace a different file of the project. */
async function write(dir: string, files: ReadonlyMap<string, Buffer>) {
  const missing: [string, Buffer][] = []
  for (const [relative, data] of files) {
    const to = path.join(dir, relative)
    // One changed in the project has the file as it came beside it
    const original = `${to}.original`
    const there = await fs.readFile((await exists(original)) ? original : to).catch(() => null)
    if (!there) missing.push([to, data])
    else if (!there.equals(data)) throw new Error(`The project already has a different ${relative}`)
  }
  for (const [to, data] of missing) {
    await fs.mkdir(path.dirname(to), { recursive: true })
    await fs.writeFile(to, data)
  }
}

/** Asks Lovely whether it draws a model; throws an error to show when not. */
async function checkModel(mdl: Buffer, puppet: boolean) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'wallpaperx-model-'))
  const file = path.join(folder, 'model.mdl')
  try {
    await fs.writeFile(file, mdl)
    const { stdout } = await hostExecFileAsync(WALLPAPER_ENGINE_BACKEND.command, [
      '--check-model',
      file,
    ]).catch((error: Error & { stdout?: string }) => {
      const reason = error.stdout?.trim() || error.message
      throw new Error(`Lovely can’t draw this model: ${reason}`, { cause: error })
    })
    if (!puppet && stdout.trim() === 'puppet') {
      throw new Error('Lovely can’t draw this model as a 3D model')
    }
  } finally {
    await fs.rm(folder, { recursive: true, force: true })
  }
}

/** What a new model plays, so it moves as soon as it is added. */
const firstAnimation = (id: number, clips: MdlClip[]): MakerAnimation[] =>
  clips.slice(0, 1).map((clip) => ({ id, clip: clip.id, rate: 1, blend: 1, additive: false }))
