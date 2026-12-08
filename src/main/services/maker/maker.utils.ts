import { nativeImage } from 'electron'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {
  MAKER_MAX_IMAGE_SIDE,
  MAKER_SOUND_EXTENSIONS,
  makerTextureStem,
  type MakerImageInput,
} from '@wallpaperx/contracts/maker'
import { WALLPAPER_ENGINE_BACKEND } from '@wallpaperx/contracts/provider'
import { MAKER_TEXTURE_SETTINGS, makerJson } from '../../utils/maker-project'
import { backendService } from '../backends/backend'
import { TEX_FLAGS, encodeTex } from '../../utils/tex'
interface Picture {
  image: Electron.NativeImage
  file: Buffer
  width: number
  height: number
}

export const THUMBNAIL_WIDTH = 512
// Particles need a few seconds on screen before a frame shows them
export const PARTICLE_SETTLE_MS = 2500

export const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback

/** A picked file as a picture, or why it cannot be one. */
export function decodePicture(input: MakerImageInput): Picture | { error: string } {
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
export async function freeName(directory: string, name: string, extension = ''): Promise<string> {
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
export async function writeTexture(dir: string, input: MakerImageInput, picture: Picture) {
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
 * A picked audio file copied under sounds/, where the editor puts imported sounds. Returns its
 * path in the project, or why it cannot be a sound.
 */
export async function writeSound(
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

/**
 * The optional flags the installed linux-wallpaperengine's help lists (`BackendState.accepts`),
 * read once per build of the program by the backend service.
 */
export async function rendererAccepts(): Promise<string[]> {
  const states = await backendService.query([WALLPAPER_ENGINE_BACKEND])
  return states.get(WALLPAPER_ENGINE_BACKEND.command)?.accepts ?? []
}
