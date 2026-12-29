import { nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_SOURCE_FILE,
  MAKER_MASK_DIR,
  MAKER_MEDIA_EXTENSIONS,
  MAKER_MAX_IMAGE_SIDE,
  MAKER_PARTICLE_PRESETS,
  MAKER_SOUND_EXTENSIONS,
  makerProjectId,
  makerTextureStem,
  nextMakerId,
  type MakerAction,
  type MakerDocument,
  type MakerImageInput,
  type MakerLayer,
  type MakerPaint,
  type MakerResult,
  type MakerSnapshot,
} from '@wallpaperx/contracts/maker'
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
import { copyMedia, openWallpaper } from '../../utils/maker-open'
import { readOriginal, type MakerOriginal } from '../../utils/maker-source'
import { readParticlePreset } from '../../utils/maker-particles'
import { readMdl } from '../../utils/mdl'
import { TEX_FLAGS, encodeTex } from '../../utils/tex'
import { addEffect, readEffectFiles, withEffect, writeEffectFiles } from './maker.effects'
import { addFile, addVideo, channels, exists, freeAsset, freeName, toRgba } from './maker.files'
import { starterScene } from './maker.starter'
import { placeNew } from '@wallpaperx/maker-space'
import { addModel } from './maker.models'
import { addPhotoshop, describePhotoshop, openPhotoshop } from './maker.photoshop'
import { dropFoldedSources, editPuppet, sweepPuppets } from './maker.puppets'

interface Picture {
  image: Electron.NativeImage
  file: Buffer
  width: number
  height: number
}

const THUMBNAIL_WIDTH = 512
const PAINT_SETTINGS = { clampuvs: true, nomip: true, nonpoweroftwo: true }
const NORMAL_SETTINGS = { format: 'rg88n', nomip: true, nonpoweroftwo: true }
const PAINT_FORMATS = { mask: 'r8', depth: 'r8', flow: 'rg88', color: 'rgba8888' }
// Particles need a few seconds on screen before a frame shows them
export const NO_INSTALL_MESSAGE = 'Install Wallpaper Engine through Steam to make wallpapers'
export const PARTICLE_SETTLE_MS = 2500

export const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

/** A picked file as a picture, or why it cannot be one. */
function decodePicture(input: MakerImageInput): Picture | { error: string } {
  const file = Buffer.from(input.data, 'base64')
  const image = nativeImage.createFromBuffer(
    input.sheet ? Buffer.from(input.sheet.png, 'base64') : file,
  )
  const { width, height } = image.getSize()
  if (image.isEmpty() || width === 0 || height === 0) {
    return { error: 'That file is not a PNG or JPEG image' }
  }
  if (width > MAKER_MAX_IMAGE_SIDE || height > MAKER_MAX_IMAGE_SIDE) {
    return { error: `Images can be at most ${MAKER_MAX_IMAGE_SIDE} pixels on a side` }
  }
  return { image, file, width, height }
}

/**
 * A picture's files under materials/, as the editor lays them out: the source image, the
 * compiler settings and the compiled texture. Returns the texture's stem.
 */
async function writeTexture(
  dir: string,
  input: MakerImageInput,
  picture: Picture,
  /** A normal map, which the shaders read as RG88. */
  normal = false,
) {
  const materials = path.join(dir, 'materials')
  await fs.mkdir(materials, { recursive: true })
  const { sheet } = input
  const extension = sheet
    ? '.gif'
    : path.extname(input.name).toLowerCase() === '.png'
      ? '.png'
      : '.jpg'
  const settings = sheet
    ? { ...PAINT_SETTINGS, nointerpolation: sheet.pointFilter, format: 'rgba8888' }
    : normal
      ? NORMAL_SETTINGS
      : MAKER_TEXTURE_SETTINGS
  const texture = await freeAsset(dir, input.name)
  await Promise.all([
    // Keep the original GIF for Wallpaper Engine's editor. The compiled TEX below uses the
    // composited atlas from the image input's sheet field.
    fs.writeFile(
      path.join(materials, `${texture}${extension}`),
      sheet ? Buffer.from(input.data, 'base64') : picture.file,
    ),
    fs.writeFile(path.join(materials, `${texture}.tex-json`), makerJson(settings)),
  ])
  // Last: Wallpaper Engine recompiles a .tex older than its source or sidecar (docs/re/native.md)
  await fs.writeFile(
    path.join(materials, `${texture}.tex`),
    encodeTex(
      normal
        ? {
            width: picture.width,
            height: picture.height,
            flow: channels(toRgba(picture.image), 2),
          }
        : {
            width: picture.width,
            height: picture.height,
            rgba: toRgba(picture.image),
            sheet,
            flags: TEX_FLAGS.clampUvs | (sheet?.pointFilter ? TEX_FLAGS.noInterpolation : 0),
          },
    ),
  )
  return texture
}

/**
 * A painted texture's files, as `writeTexture` lays them out, but in the folder and format Wallpaper
 * Engine gives its own. Every stroke makes a new mask, named after its contents, so undoing one
 * only has to name the mask before it.
 */
async function writeMask(
  dir: string,
  input: MakerImageInput,
  { image, file, ...size }: Picture,
  paint: MakerPaint,
) {
  const hash = createHash('sha1').update(file).digest('hex')
  const texture = `${MAKER_MASK_DIR}/${makerTextureStem(input.name)}_${hash}`
  const target = path.join(dir, 'materials', texture)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(`${target}.png`, file)
  await fs.writeFile(
    `${target}.tex-json`,
    makerJson({ ...PAINT_SETTINGS, format: PAINT_FORMATS[paint] }),
  )
  const rgba = toRgba(image)
  const pixels =
    paint === 'color'
      ? { rgba }
      : paint === 'flow'
        ? { flow: channels(rgba, 2) }
        : { gray: channels(rgba, 1) }
  await fs.writeFile(`${target}.tex`, encodeTex({ ...size, ...pixels, flags: TEX_FLAGS.clampUvs }))
  return texture
}

// The projects whose old masks are gone
const swept = new Set<string>()

/**
 * Deletes the masks that strokes before the last left behind, on a project's first edit since the
 * app started: what is on disk then is the furthest back that undoing can go.
 */
async function sweepMasks(dir: string) {
  if (swept.has(dir)) return
  swept.add(dir)
  const { document } = await readProject(path.basename(dir), dir)
  // A web page's own files are its business
  if (document.media) return
  let saved = (
    await Promise.all(
      [MAKER_DOCUMENT_FILE, MAKER_SOURCE_FILE].map((file) =>
        fs.readFile(path.join(dir, file), 'utf8').catch(() => ''),
      ),
    )
  ).join('')
  // An opened wallpaper's puppets are named in files of its own, so they stay
  if (!document.source) await sweepPuppets(dir, saved)
  // Put together from masks, so the document names those and not them
  const built = buildProject(document, undefined, 'linux', await readOriginal(dir, document))
  const surfaces = new Set(built.surfaces.map(({ to }) => path.basename(to)))
  const masks = path.join(dir, 'materials', MAKER_MASK_DIR)
  // Puppets name the masks that clip their parts in their own files
  const models = path.join(dir, 'models')
  for (const file of await fs.readdir(models).catch(() => [])) {
    if (file.endsWith('_puppet.json')) {
      saved += (await fs.readFile(path.join(models, file), 'utf8')).replaceAll('\\/', '/')
    } else if (file.endsWith('.mdl')) {
      try {
        saved += JSON.stringify(readMdl(await fs.readFile(path.join(models, file))).masks)
      } catch {
        // Which masks a model of an unknown version uses can't be told, so all stay
        return
      }
    }
  }
  for (const file of await fs.readdir(masks).catch(() => [])) {
    if (saved.includes(`"${MAKER_MASK_DIR}/${path.parse(file).name}"`)) continue
    if (surfaces.has(path.parse(file).name)) continue
    await fs.rm(path.join(masks, file))
  }
}

/** The picture a texture was made from, as a data URL. */
async function readTexture(dir: string, texture: string): Promise<string> {
  const source = path.join(dir, 'materials', texture)
  const png = await fs.readFile(`${source}.png`).catch(() => null)
  const data = png ?? (await fs.readFile(`${source}.jpg`))
  return `data:image/${png ? 'png' : 'jpeg'};base64,${data.toString('base64')}`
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
    return { error: 'Pick an MP3, OGG, WAV or FLAC file' }
  }
  const sounds = path.join(dir, 'sounds')
  await fs.mkdir(sounds, { recursive: true })
  const stem = await freeName(sounds, makerTextureStem(input.name), (name) => [
    `${name}${extension}`,
  ])
  await fs.writeFile(path.join(sounds, `${stem}${extension}`), Buffer.from(input.data, 'base64'))
  return `sounds/${stem}${extension}`
}

/** Keeps `image`, made small, as the picture the library and the project list show for a project. */
export const writeThumbnail = (
  dir: string,
  image: Electron.NativeImage,
  file = MAKER_PREVIEW_FILE,
): Promise<void> =>
  fs.writeFile(
    path.join(dir, file),
    image
      .resize({ width: Math.min(image.getSize().width, THUMBNAIL_WIDTH), quality: 'good' })
      .toJPEG(85),
  )

// The normal and cloth textures ship with Wallpaper Engine's Flag template. Compile
// them into the new project only, in their own directory so imports cannot collide.
async function writeFlagTextures(dir: string, assetsDir: string) {
  const target = path.join(dir, 'materials', 'flag')
  await fs.mkdir(target, { recursive: true })
  for (const name of ['cloth', 'flag_normal']) {
    const source = path.join(
      assetsDir,
      '..',
      'projects',
      'templates',
      'flag',
      'materials',
      name + '.png',
    )
    const file = await fs.readFile(source)
    const image = nativeImage.createFromBuffer(file)
    if (image.isEmpty()) throw new Error('Wallpaper Engine’s Flag template is missing a texture')
    await fs.writeFile(path.join(target, name + '.png'), file)
    await fs.writeFile(
      path.join(target, name + '.tex-json'),
      makerJson({ nonpoweroftwo: true, nomip: true, format: 'rgba8888' }),
    )
    await fs.writeFile(
      path.join(target, name + '.tex'),
      encodeTex({ ...image.getSize(), rgba: toRgba(image) }),
    )
  }
}

type CreateAction = Extract<MakerAction, { kind: 'create' }>
type CreateInput = Exclude<CreateAction, { picture: string }>

/** A new project with its picture at hand, read from the library when it names one there. */
async function withPicture(action: CreateAction): Promise<CreateInput> {
  if (!('picture' in action)) return action
  const { kind, title, picture } = action
  const data = (await fs.readFile(picture)).toString('base64')
  return { kind, title, image: { name: path.basename(picture), data } }
}

/** What the installed Lovely can do; see `MakerSnapshot`. */
export type MakerRenderer = Pick<
  MakerSnapshot,
  'canAnimateModels' | 'canUsePaths' | 'canRigPuppets'
>
const savedFormat = ({ canUsePaths }: MakerRenderer) => (canUsePaths ? 'paths' : 'linux')

/** Reserves a fresh folder. A failed import must never leave a half-built project in Create. */
async function createProject(
  requested: CreateAction,
  root: string,
  assetsDir: string,
  renderer: MakerRenderer,
): Promise<MakerResult> {
  const action = await withPicture(requested)
  const native = 'from' in action && action.format === 'native'
  const picture = 'image' in action ? decodePicture(action.image) : null
  if (picture && 'error' in picture) return { success: false, error: picture.error }
  await fs.mkdir(root, { recursive: true })
  const id = await freeName(root, makerProjectId(action.title))
  const dir = path.join(root, id)
  await fs.mkdir(dir)
  try {
    let document: MakerDocument
    let opened: MakerOriginal | undefined
    if ('from' in action) {
      const source = path.join(root, action.from)
      const original = await readProject(action.from, source)
      // Include imported assets that aren't on a layer at the moment. Never follow a link
      // out of the project, or put one in the copy that a later save could write through.
      await fs.cp(source, dir, {
        recursive: true,
        // Wallpaper Engine recompiles a .tex older than its source (docs/re/native.md)
        preserveTimestamps: true,
        filter: async (file) => {
          if (file === path.join(source, MAKER_DOCUMENT_FILE)) return false
          const stat = await fs.lstat(file)
          if (!stat.isFile() && !stat.isDirectory()) {
            throw new Error('Only regular files and folders can be copied into a project')
          }
          return true
        },
      })
      document = { ...original.document, title: action.title }
      opened = await readOriginal(source, document)
      if (native) {
        await fs.rm(path.join(dir, MAKER_SOURCE_FILE), { force: true })
        await dropFoldedSources(dir)
      }
    } else if ('media' in action) {
      const media = await copyMedia(action.media, dir)
      document = { ...newDocument(action.title, 1920, 1080, null), media }
      // A page's own picture by the name of ours is its cover, and never drawn over
      if (await exists(path.join(dir, MAKER_PREVIEW_FILE))) {
        document = { ...document, preview: MAKER_PREVIEW_FILE }
      }
    } else if ('open' in action) {
      const copy = await openWallpaper(action.open, dir)
      opened = copy.original
      document = { ...copy.document, title: action.title }
    } else if ('image' in action && picture) {
      const texture = await writeTexture(dir, action.image, picture)
      const { sheet }: MakerImageInput = action.image
      const { width, height } = sheet ?? picture
      document = newDocument(action.title, width, height, texture)
      const layer = document.layers[0]
      if (layer.kind === 'image' && 'template' in action && action.template === 'flag') {
        if (sheet) throw new Error('Choose a still image for the Flag template')
        await writeFlagTextures(dir, assetsDir)
        document.layers[0] = {
          ...layer,
          name: 'Flag',
          locked: true,
          scale: [1.05, 1.05],
          flag: { speed: 0.4, strength: 0.5 },
        }
      } else if (layer.kind === 'image' && sheet) {
        document.layers[0] = { ...layer, animated: true }
        document = { ...document, scene: { values: { clearcolor: '0 0 0' } } }
      }
    } else if ('photoshop' in action) {
      const psd = await openPhotoshop(action.photoshop)
      const blank = newDocument(action.title, psd.width, psd.height, null)
      const source = { path: action.photoshop, as: action.as }
      document = (await addPhotoshop(dir, blank, source, psd)).document
    } else if ('width' in action) {
      document = newDocument(action.title, action.width, action.height, null)
      if (action.template === '3d') {
        const starter = starterScene(action.title, action.width, action.height)
        document = starter.document
        for (const file of starter.files) {
          await fs.mkdir(path.dirname(path.join(dir, file.path)), { recursive: true })
          await fs.writeFile(path.join(dir, file.path), file.data)
        }
      }
    } else {
      throw new Error('The picture could not be read')
    }
    await writeProject(
      dir,
      buildProject(document, undefined, native ? 'native' : savedFormat(renderer), opened),
      assetsDir,
    )
    if (native) return { success: true, exported: dir }
    if (picture) {
      const { sheet }: Partial<MakerImageInput> = 'image' in action ? action.image : {}
      const preview = sheet
        ? picture.image.crop({ x: 0, y: 0, width: sheet.width, height: sheet.height })
        : picture.image
      await writeThumbnail(dir, preview)
    }
    return { success: true, project: await readProject(id, dir) }
  } catch (error) {
    await fs.rm(dir, { recursive: true, force: true })
    throw error
  }
}

/** Writes a create, save, added layer or delete to the project folders under `root`, or reads a texture. */
export const writeAction = async (
  action: Exclude<MakerAction, { kind: 'preview' | 'findEffects' }>,
  root: string,
  assetsDir: string,
  renderer: MakerRenderer,
): Promise<MakerResult> => {
  if (action.kind === 'create') return createProject(action, root, assetsDir, renderer)

  if (action.kind === 'readPhotoshop') {
    return { success: true, photoshop: describePhotoshop(await openPhotoshop(action.path)) }
  }

  const dir = path.join(root, action.id)
  await fs.access(path.join(dir, MAKER_DOCUMENT_FILE))

  if (action.kind === 'delete') {
    await fs.rm(dir, { recursive: true })
    return { success: true }
  }
  if (action.kind === 'readTexture') {
    return { success: true, image: await readTexture(dir, action.texture) }
  }
  if (action.kind === 'readParticles') {
    const preset = MAKER_PARTICLE_PRESETS.find(({ id }) => id === action.preset)
    if (!preset) return { success: false, error: 'That particle preset no longer exists' }
    return { success: true, system: await readParticlePreset(assetsDir, preset) }
  }
  if (action.kind === 'addFile') {
    return { success: true, file: await addFile(dir, action) }
  }
  await sweepMasks(dir)
  if (action.kind === 'puppet') {
    return { success: true, puppet: await editPuppet(dir, action, renderer.canRigPuppets) }
  }
  const write = async (document: MakerDocument) =>
    writeProject(
      dir,
      buildProject(document, undefined, savedFormat(renderer), await readOriginal(dir, document)),
      assetsDir,
    )
  // The document on disk with one more layer on top
  const addLayer = async (layer: (document: MakerDocument) => MakerLayer, ownSize = false) => {
    const { document } = await readProject(action.id, dir)
    await write({
      ...document,
      layers: [...document.layers, placeNew(document, layer(document), ownSize)],
    })
  }
  if (action.kind === 'addImage') {
    const picture = decodePicture(action.image)
    if ('error' in picture) return { success: false, error: picture.error }
    if (action.target === 'preview') {
      const digest = createHash('sha256').update(picture.file).digest('hex').slice(0, 32)
      const preview = `preview-${digest}.jpg`
      await writeThumbnail(dir, picture.image, preview)
      return { success: true, preview }
    }
    if (action.target && action.target !== 'layer') {
      const texture =
        action.target === 'texture' || action.target === 'normal'
          ? await writeTexture(dir, action.image, picture, action.target === 'normal')
          : await writeMask(dir, action.image, picture, action.target)
      return { success: true, texture }
    }
    const texture = await writeTexture(dir, action.image, picture)
    const { width, height } = action.image.sheet ?? picture
    await addLayer((document) => ({
      ...imageLayer(document, nextMakerId(document), texture, width, height),
      ...(action.image.sheet && { animated: true }),
    }))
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
  } else if (action.kind === 'replaceMedia') {
    const { document } = await readProject(action.id, dir)
    if (document.media?.kind !== 'video') throw new Error('Only a video project has a video')
    if (
      !MAKER_MEDIA_EXTENSIONS.video.some((allowed) => action.media.toLowerCase().endsWith(allowed))
    ) {
      return { success: false, error: 'Pick a video file' }
    }
    await write({ ...document, media: await copyMedia(action.media, dir) })
  } else if (action.kind === 'addEffect' || action.kind === 'editEffect') {
    if (action.kind === 'editEffect' && !action.files) {
      return { success: true, files: await readEffectFiles(dir, action.effect) }
    }
    const definition =
      action.kind === 'addEffect'
        ? await addEffect(dir, action, assetsDir)
        : await writeEffectFiles(dir, assetsDir, action.effect, action.files ?? [])
    const { document } = await readProject(action.id, dir)
    await write(withEffect(document, definition))
    const project = await readProject(action.id, dir)
    return { success: true, project, effect: definition.id }
  } else if (action.kind === 'addVideo') {
    const texture = await addVideo(dir, action)
    await addLayer((document) => ({
      ...imageLayer(document, nextMakerId(document), texture, action.width, action.height),
      video: true,
    }))
  } else if (action.kind === 'addModel') {
    const added = await addModel(
      dir,
      action,
      assetsDir,
      renderer.canAnimateModels,
      renderer.canRigPuppets,
    )
    if ('models' in added) return { success: true, models: added.models }
    await addLayer(added.layer, action.ownSize)
    return { success: true, project: await readProject(action.id, dir), note: added.note }
  } else if (action.kind === 'addPhotoshop') {
    const { document } = await readProject(action.id, dir)
    const added = await addPhotoshop(dir, document, action, await openPhotoshop(action.path))
    await writeProject(dir, buildProject(added.document), assetsDir)
    return { success: true, project: await readProject(action.id, dir), note: added.note }
  } else {
    await write(action.document)
    const live = await showInPreview(action.id, action.document)
    return { success: true, project: await readProject(action.id, dir), live }
  }
  return { success: true, project: await readProject(action.id, dir) }
}
