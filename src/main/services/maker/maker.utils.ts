import { nativeImage } from 'electron'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_DOCUMENT_FILE,
  MAKER_MASK_DIR,
  MAKER_MAX_IMAGE_SIDE,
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
import { TEX_FLAGS, encodeTex } from '../../utils/tex'

interface Picture {
  image: Electron.NativeImage
  file: Buffer
  width: number
  height: number
}

const THUMBNAIL_WIDTH = 512
const PAINT_SETTINGS = { clampuvs: true, nomip: true, nonpoweroftwo: true }
const PAINT_FORMATS = { mask: 'r8', depth: 'r8', flow: 'rg88', color: 'rgba8888' }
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

/** The first of `name`, `name-2`, `name-3`, ... that nothing in `directory` uses yet. */
async function freeName(directory: string, name: string, extension = ''): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const candidate = attempt === 1 ? name : `${name}-${attempt}`
    const taken = await fs.access(path.join(directory, `${candidate}${extension}`)).then(
      () => true,
      () => false,
    )
    if (!taken) return candidate
  }
}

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
  const texture = await freeName(materials, makerTextureStem(input.name), '.tex')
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
  const first = (channels: number) =>
    Uint8Array.from(
      { length: size.width * size.height * channels },
      (_, place) => rgba[Math.floor(place / channels) * 4 + (place % channels)],
    )
  const pixels =
    paint === 'color' ? { rgba } : paint === 'flow' ? { flow: first(2) } : { gray: first(1) }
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
  const saved = await fs.readFile(path.join(dir, MAKER_DOCUMENT_FILE), 'utf8')
  const masks = path.join(dir, 'materials', MAKER_MASK_DIR)
  for (const file of await fs.readdir(masks).catch(() => [])) {
    if (saved.includes(`"${MAKER_MASK_DIR}/${path.parse(file).name}"`)) continue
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
    return { error: 'Pick an MP3, OGG or WAV file' }
  }
  const sounds = path.join(dir, 'sounds')
  await fs.mkdir(sounds, { recursive: true })
  const stem = await freeName(sounds, makerTextureStem(input.name), extension)
  await fs.writeFile(path.join(sounds, `${stem}${extension}`), Buffer.from(input.data, 'base64'))
  return `sounds/${stem}${extension}`
}

/** Keeps `image`, made small, as the picture the library and the project list show for a project. */
export const writeThumbnail = (dir: string, image: Electron.NativeImage): Promise<void> =>
  fs.writeFile(
    path.join(dir, MAKER_PREVIEW_FILE),
    image
      .resize({ width: Math.min(image.getSize().width, THUMBNAIL_WIDTH), quality: 'good' })
      .toJPEG(85),
  )

/** Writes a create, save, added layer or delete to the project folders under `root`, or reads a texture. */
export const writeAction = async (
  action: Exclude<MakerAction, { kind: 'preview' }>,
  root: string,
  assetsDir: string,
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
  if (action.kind === 'readTexture') {
    return { success: true, image: await readTexture(dir, action.texture) }
  }
  await sweepMasks(dir)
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
    if (action.target && action.target !== 'layer') {
      const texture =
        action.target === 'texture'
          ? await writeTexture(dir, action.image, picture)
          : await writeMask(dir, action.image, picture, action.target)
      return { success: true, texture }
    }
    const texture = await writeTexture(dir, action.image, picture)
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
  } else {
    await writeProject(dir, buildProject(action.document), assetsDir)
    const live = await showInPreview(action.id, action.document)
    return { success: true, project: await readProject(action.id, dir), live }
  }
  return { success: true, project: await readProject(action.id, dir) }
}
