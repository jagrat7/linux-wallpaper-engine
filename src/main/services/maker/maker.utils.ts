import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { Schema } from 'effect'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_MAX_IMAGE_SIDE,
  MAKER_SOUND_EXTENSIONS,
  makerProjectId,
  makerTextureStem,
  nextMakerId,
  type MakerAction,
  type MakerAnimation,
  type MakerDocument,
  type MakerImageInput,
  type MakerLayer,
  type MakerResult,
} from '@wallpaperx/contracts/maker'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import {
  MAKER_PREVIEW_FILE,
  MAKER_TEXTURE_SETTINGS,
  buildProject,
  imageLayer,
  makerJson,
  newDocument,
  readProject,
  showInPreview,
  writeProject,
} from '../../utils/maker-project'
import { hostExecFileAsync } from '../../utils/host'
import { readMdl, type MdlClip } from '../../utils/mdl'
import { TEX_FLAGS, encodeTex, readTexSize } from '../../utils/tex'

interface Picture {
  image: Electron.NativeImage
  file: Buffer
  width: number
  height: number
}

const THUMBNAIL_WIDTH = 512
// Particles need a few seconds on screen before a frame shows them
export const NO_INSTALL_MESSAGE = 'Install Wallpaper Engine through Steam to make wallpapers'
export const PARTICLE_SETTLE_MS = 2500

export const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

/** A picked file as a picture, or why it cannot be one. */
function decodePicture(input: MakerImageInput): Picture | { error: string } {
  const file = Buffer.from(input.data, 'base64')
  const image = nativeImage.createFromBuffer(file)
  const { width, height } = image.getSize()
  if (image.isEmpty() || width === 0 || height === 0) {
    return { error: 'That file is not a PNG or JPEG image' }
  }
  if (width > MAKER_MAX_IMAGE_SIDE || height > MAKER_MAX_IMAGE_SIDE) {
    return { error: `Images can be at most ${MAKER_MAX_IMAGE_SIDE} pixels on a side` }
  }
  return { image, file, width, height }
}

const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

/** The first of `name`, `name-2`, `name-3`, ... that no file in `directory` uses yet. */
async function freeName(
  directory: string,
  name: string,
  files = (stem: string) => [stem],
): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? name : `${name}-${attempt}`
    const taken = await Promise.all(
      files(candidate).map((file) => exists(path.join(directory, file))),
    )
    if (!taken.includes(true)) return candidate
  }
}

/** A name for a picture or model: none of the files either is made of has it yet. */
const freeAsset = (dir: string, fileName: string) =>
  freeName(dir, makerTextureStem(fileName), (stem) => [
    `materials/${stem}.tex`,
    `materials/${stem}.json`,
    `models/${stem}.json`,
    `models/${stem}.mdl`,
  ])

// Electron hands out premultiplied BGRA; a texture stores straight RGBA
function toRgba(image: Electron.NativeImage): Uint8Array {
  const pixels = new Uint8Array(image.toBitmap())
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3]
    const blue = pixels[offset]
    const red = pixels[offset + 2]
    if (alpha === 255 || alpha === 0) {
      pixels[offset] = red
      pixels[offset + 2] = blue
      continue
    }
    const scale = 255 / alpha
    pixels[offset] = Math.min(255, Math.round(red * scale))
    pixels[offset + 1] = Math.min(255, Math.round(pixels[offset + 1] * scale))
    pixels[offset + 2] = Math.min(255, Math.round(blue * scale))
  }
  return pixels
}

/**
 * A picture's files under materials/, as the editor lays them out: the source image, the
 * compiler settings and the compiled texture. Returns the texture's stem.
 */
async function writeTexture(dir: string, input: MakerImageInput, picture: Picture) {
  const materials = path.join(dir, 'materials')
  await fs.mkdir(materials, { recursive: true })
  const extension = path.extname(input.name).toLowerCase() === '.png' ? '.png' : '.jpg'
  const texture = await freeAsset(dir, input.name)
  await Promise.all([
    fs.writeFile(path.join(materials, `${texture}${extension}`), picture.file),
    fs.writeFile(path.join(materials, `${texture}.tex-json`), makerJson(MAKER_TEXTURE_SETTINGS)),
  ])
  // Last: Wallpaper Engine recompiles a .tex older than its source or sidecar (docs/re/native.md)
  await fs.writeFile(
    path.join(materials, `${texture}.tex`),
    encodeTex({
      width: picture.width,
      height: picture.height,
      rgba: toRgba(picture.image),
      flags: TEX_FLAGS.clampUvs,
    }),
  )
  return texture
}

/**
 * A picked audio file copied under sounds/, where the editor puts imported sounds. Returns its
 * path in the project, or why it cannot be a sound.
 */
async function writeSound(
  dir: string,
  input: MakerImageInput,
): Promise<string | { error: string }> {
  const extension = path.extname(input.name).toLowerCase()
  if (!MAKER_SOUND_EXTENSIONS.some((allowed) => allowed === extension)) {
    return { error: 'Pick an MP3, OGG or WAV file' }
  }
  const sounds = path.join(dir, 'sounds')
  await fs.mkdir(sounds, { recursive: true })
  const stem = await freeName(sounds, makerTextureStem(input.name), (name) => [
    `${name}${extension}`,
  ])
  await fs.writeFile(path.join(sounds, `${stem}${extension}`), Buffer.from(input.data, 'base64'))
  return `sounds/${stem}${extension}`
}

/** What of a material JSON importing reads. */
const Material = Schema.fromJsonString(
  Schema.Struct({
    passes: Schema.Array(
      Schema.Struct({
        shader: Schema.String,
        textures: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
      }),
    ),
  }),
)

/**
 * Copies a picked `.mdl` into the project, with the pictures and materials it uses, and returns its
 * layer. The renderer stops at a file it cannot find, which would take the whole wallpaper down, so
 * everything is checked before anything is written. Throws an error to show.
 */
async function writeModel(
  dir: string,
  file: string,
  assetsDir: string,
  canAnimateModels: boolean,
): Promise<(document: MakerDocument) => MakerLayer> {
  const mdl = await fs.readFile(file)
  const { materials, puppet, bounds, drawable, clips } = readMdl(mdl)
  const extent = Math.max(...[0, 1, 2].map((axis) => bounds[axis + 3] - bounds[axis]))
  if (!drawable) {
    if (!canAnimateModels) throw new Error('Drawing this model takes a newer linux-wallpaperengine')
    await checkModel(file, puppet)
  }
  const fileName = path.basename(file).replace(/_puppet(?=\.mdl$)/i, '')
  const name = path.basename(fileName, path.extname(fileName))

  // Models name their files from the project folder, which holds `models` and `materials`
  const inModels = file.lastIndexOf(`${path.sep}models${path.sep}`)
  if (inModels < 0) {
    throw new Error('Pick the model where its project keeps it, in a folder named “models”')
  }
  const source = file.slice(0, inModels)
  const locate = async (relative: string) => {
    if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
      throw new Error(`The model points outside its project: ${relative}`)
    }
    const found = path.join(source, relative)
    if (await exists(found)) return found
    throw new Error(`The model needs ${relative}, which isn’t in ${source}`)
  }
  const readMaterial = async (relative: string) => {
    const text = await fs.readFile(await locate(relative), 'utf8')
    // Wallpaper Engine's own materials have lines commented out
    return Schema.decodeUnknownSync(Material)(text.replace(/^\s*\/\/.*$/gm, '')).passes
  }

  const place = (document: MakerDocument) => ({
    id: nextMakerId(document),
    name,
    visible: true,
    origin: [document.width / 2, document.height / 2] as [number, number],
  })

  if (puppet) {
    const texture = (await readMaterial(materials[0]))[0]?.textures?.[0]
    if (!texture) throw new Error('That puppet has no picture')
    const picture = await fs.readFile(await locate(`materials/${texture}.tex`))
    const { width, height } = readTexSize(picture)
    const stem = await freeAsset(dir, fileName)
    const model = `models/${stem}.mdl`
    await Promise.all(
      ['models', 'materials'].map((folder) =>
        fs.mkdir(path.join(dir, folder), { recursive: true }),
      ),
    )
    await fs.writeFile(path.join(dir, `materials/${stem}.tex`), picture)
    await fs.writeFile(path.join(dir, model), mdl)
    return (document) => {
      const layer = place(document)
      return {
        ...layer,
        kind: 'image',
        texture: stem,
        puppet: {
          model,
          clips,
          animations: firstAnimation(layer.id + 1, clips),
        },
        size: [width, height],
        scale: [1, 1],
        effects: [],
      }
    }
  }

  if (extent === 0) throw new Error('That model is neither a puppet with bones nor a 3D model')
  // The model file names its materials, and they their textures and shaders, so all keep their paths
  const files = new Map<string, string>()
  // A shader the project has itself, with the files it includes, unless Wallpaper Engine brings them
  const addShader = async (relative: string): Promise<void> => {
    if (files.has(relative) || (await exists(path.join(assetsDir, relative)))) return
    const from = await locate(relative)
    files.set(relative, from)
    const code = await fs.readFile(from, 'utf8')
    for (const [, include] of code.matchAll(/^\s*#include\s+"([^"]+)"/gm)) {
      await addShader(`shaders/${include}`)
    }
  }
  for (const material of new Set(materials)) {
    files.set(material, await locate(material))
    for (const { shader, textures = [] } of await readMaterial(material)) {
      await addShader(`shaders/${shader}.vert`)
      await addShader(`shaders/${shader}.frag`)
      for (const texture of textures) {
        const image = `materials/${texture}.tex`
        // One Wallpaper Engine brings needs no copy, and `_rt_` names what the scene has drawn
        if (!texture || texture.startsWith('_rt_') || (await exists(path.join(assetsDir, image))))
          continue
        files.set(image, await locate(image))
      }
    }
  }
  for (const [relative, from] of files) {
    const to = path.join(dir, relative)
    if ((await exists(to)) && !(await fs.readFile(to)).equals(await fs.readFile(from))) {
      throw new Error(`The project already has a different ${relative}`)
    }
  }
  const model = `models/${await freeAsset(dir, fileName)}.mdl`
  for (const [relative, from] of [...files, [model, file] as const]) {
    await fs.mkdir(path.dirname(path.join(dir, relative)), { recursive: true })
    await fs.copyFile(from, path.join(dir, relative))
  }
  return (document) => {
    const layer = place(document)
    return {
      ...layer,
      kind: 'model',
      model,
      extent,
      bounds,
      ...(canAnimateModels &&
        clips.length > 0 && { rig: { clips, animations: firstAnimation(layer.id + 1, clips) } }),
      size: Math.round(document.height / 2),
      rotation: [0, 0, 0],
    }
  }
}

/** Asks linux-wallpaperengine whether it draws a model; throws an error to show when not. */
async function checkModel(file: string, puppet: boolean) {
  const { stdout } = await hostExecFileAsync(WALLPAPER_ENGINE_BACKEND.command, [
    '--check-model',
    file,
  ]).catch((error: Error & { stdout?: string }) => {
    throw new Error(
      `linux-wallpaperengine can’t draw this model: ${error.stdout?.trim() || error.message}`,
    )
  })
  if (!puppet && stdout.trim() === 'puppet') {
    throw new Error('linux-wallpaperengine can’t draw this model as a 3D model')
  }
}

/** What a new model plays, so it moves as soon as it is added. */
const firstAnimation = (id: number, clips: MdlClip[]): MakerAnimation[] =>
  clips.slice(0, 1).map((clip) => ({ id, clip: clip.id, rate: 1, blend: 1, additive: false }))

/** Keeps `image`, made small, as the picture the library and the project list show for a project. */
export const writeThumbnail = (dir: string, image: Electron.NativeImage): Promise<void> =>
  fs.writeFile(
    path.join(dir, MAKER_PREVIEW_FILE),
    image
      .resize({ width: Math.min(image.getSize().width, THUMBNAIL_WIDTH), quality: 'good' })
      .toJPEG(85),
  )

/** Writes a create, save, added layer or delete to the project folders under `root`. */
export const writeAction = async (
  action: Exclude<MakerAction, { kind: 'preview' }>,
  root: string,
  assetsDir: string,
  /** Whether linux-wallpaperengine does; see `MakerSnapshot`. */
  canAnimateModels: boolean,
): Promise<MakerResult> => {
  if (action.kind === 'create') {
    const picture = decodePicture(action.image)
    if ('error' in picture) return { success: false, error: picture.error }
    await fs.mkdir(root, { recursive: true })
    const id = await freeName(root, makerProjectId(action.title))
    const dir = path.join(root, id)
    const texture = await writeTexture(dir, action.image, picture)
    const document = newDocument(action.title, picture.width, picture.height, texture)
    await writeProject(dir, buildProject(document), assetsDir)
    await writeThumbnail(dir, picture.image)
    return { success: true, project: await readProject(id, dir) }
  }

  const dir = path.join(root, action.id)
  await fs.access(path.join(dir, MAKER_DOCUMENT_FILE))

  if (action.kind === 'delete') {
    await fs.rm(dir, { recursive: true })
    return { success: true }
  }
  // The document on disk with one more layer on top
  const addLayer = async (layer: (document: MakerDocument) => MakerLayer) => {
    const { document } = await readProject(action.id, dir)
    await writeProject(
      dir,
      buildProject({ ...document, layers: [...document.layers, layer(document)] }),
      assetsDir,
    )
  }
  if (action.kind === 'addImage') {
    const picture = decodePicture(action.image)
    if ('error' in picture) return { success: false, error: picture.error }
    const texture = await writeTexture(dir, action.image, picture)
    if (action.target === 'texture') return { success: true, texture }
    await addLayer((document) =>
      imageLayer(document, nextMakerId(document), texture, picture.width, picture.height),
    )
  } else if (action.kind === 'addSound') {
    const sound = await writeSound(dir, action.sound)
    if (typeof sound !== 'string') return { success: false, error: sound.error }
    await addLayer((document) => ({
      kind: 'sound',
      id: nextMakerId(document),
      name: path.basename(action.sound.name, path.extname(action.sound.name)),
      visible: true,
      origin: [document.width / 2, document.height / 2],
      sound,
      loop: true,
      volume: 1,
    }))
  } else if (action.kind === 'addModel') {
    await addLayer(await writeModel(dir, action.path, assetsDir, canAnimateModels))
  } else {
    await writeProject(dir, buildProject(action.document), assetsDir)
    const live = await showInPreview(action.id, action.document)
    return { success: true, project: await readProject(action.id, dir), live }
  }
  return { success: true, project: await readProject(action.id, dir) }
}
