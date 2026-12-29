import { createReadStream, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { nativeImage } from 'electron'
import {
  MAKER_FONT_EXTENSIONS,
  MAKER_SETTING_IMAGE,
  MAKER_SOUND_EXTENSIONS,
  makerTextureStem,
  type MakerAction,
} from '@wallpaperx/contracts/maker'
import type { Bitmap } from '@wallpaperx/puppet/sheet'
import { MAKER_TEXTURE_SETTINGS, makerJson } from '../../utils/maker-project'
import { encodePng } from '../../utils/png'
import { TEX_FLAGS, encodeTex, videoTexHeader } from '../../utils/tex'

// What adding pictures and adding models to a project both need.

export const exists = (file: string) =>
  fs.access(file).then(
    () => true,
    () => false,
  )

/** The first of `name`, `name-2`, `name-3`, ... that no file in `directory` uses yet. */
export async function freeName(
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
export const freeAsset = (dir: string, fileName: string) =>
  freeName(dir, makerTextureStem(fileName), (stem) => [
    `materials/${stem}.tex`,
    `materials/${stem}.json`,
    `models/${stem}.json`,
    `models/${stem}.mdl`,
  ])

/** Why a picture cannot go between the settings; it stays within Wallpaper Engine's limits. */
async function settingImageProblem(source: string): Promise<string | undefined> {
  const { side, bytes } = MAKER_SETTING_IMAGE
  if ((await fs.stat(source)).size > bytes) return 'Pick a picture of at most 1 MB'
  const { width, height } = nativeImage.createFromPath(source).getSize()
  // Electron reads no size from the formats it cannot decode, which still show in the settings
  if (width > side || height > side) return `Pick a picture of at most ${side} × ${side} pixels`
  return undefined
}

// TrueType and OpenType files start with one of these
const FONT_TAGS = ['\0\x01\0\0', 'OTTO', 'true']

async function fontProblem(source: string): Promise<string | undefined> {
  const file = await fs.open(source)
  try {
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0)
    return FONT_TAGS.includes(buffer.toString('latin1')) ? undefined : 'That file is not a font'
  } finally {
    await file.close()
  }
}

/** Where each kind of file goes, as Wallpaper Engine's editor lays a project out, and which it takes. */
const FILE_TARGETS: Record<
  Extract<MakerAction, { kind: 'addFile' }>['target'],
  {
    folder: string
    extensions: readonly string[]
    expected: string
    problem?: (source: string) => Promise<string | undefined>
  }
> = {
  font: {
    folder: 'fonts',
    extensions: MAKER_FONT_EXTENSIONS,
    expected: 'Pick a TTF or OTF font',
    problem: fontProblem,
  },
  sound: {
    folder: 'sounds',
    extensions: MAKER_SOUND_EXTENSIONS,
    expected: 'Pick an MP3, OGG, WAV or FLAC file',
  },
  setting: {
    folder: 'assets',
    extensions: ['.png', '.apng', '.jpg', '.jpeg', '.gif', '.webp', '.avif'],
    expected: 'Pick a PNG, JPEG, GIF, WebP or AVIF',
    problem: settingImageProblem,
  },
}

/** Copies a file into the project as it is. Returns its place there, or throws an error to show. */
export async function addFile(
  dir: string,
  { path: source, target }: Pick<Extract<MakerAction, { kind: 'addFile' }>, 'path' | 'target'>,
): Promise<string> {
  const { folder: name, extensions, expected, problem } = FILE_TARGETS[target]
  const extension = path.extname(source).toLowerCase()
  if (!extensions.includes(extension)) throw new Error(expected)
  const wrong = await problem?.(source)
  if (wrong) throw new Error(wrong)
  const folder = path.join(dir, name)
  await fs.mkdir(folder, { recursive: true })
  // A font is known by its file's name, so that stays as readable as a project's paths allow
  const wanted =
    target === 'font'
      ? path.basename(source, path.extname(source)).replace(/[^\w .-]+/g, '_')
      : makerTextureStem(path.basename(source))
  const stem = await freeName(folder, wanted, (candidate) => [`${candidate}${extension}`])
  await fs.copyFile(source, path.join(folder, `${stem}${extension}`))
  return `${name}/${stem}${extension}`
}

// Electron hands out premultiplied BGRA; a texture stores straight RGBA
export function toRgba(image: Electron.NativeImage): Uint8Array {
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

/** The first `count` channels of RGBA pixels. */
export const channels = (rgba: Uint8Array, count: number) =>
  Uint8Array.from(
    { length: (rgba.length / 4) * count },
    (_, place) => rgba[Math.floor(place / count) * 4 + (place % count)],
  )

// The renderer opens nothing larger
const MAX_VIDEO_BYTES = 1024 ** 3

/** Copies an MP4 into the project as a video texture, beside the file itself. Returns the texture's stem. */
export async function addVideo(
  dir: string,
  { path: source, width, height }: Extract<MakerAction, { kind: 'addVideo' }>,
): Promise<string> {
  const { size } = await fs.stat(source)
  if (size > MAX_VIDEO_BYTES) throw new Error('Pick a video of at most 1 GB')
  const file = await fs.open(source)
  const { buffer } = await file.read(Buffer.alloc(12), 0, 12, 0).finally(() => file.close())
  // Every MP4 names its kind right after the size of its first box
  if (buffer.toString('latin1', 4, 8) !== 'ftyp') throw new Error('Pick an MP4 video')
  const materials = path.join(dir, 'materials')
  await fs.mkdir(materials, { recursive: true })
  const stem = await freeAsset(dir, path.basename(source))
  const copy = path.join(materials, `${stem}.mp4`)
  await fs.copyFile(source, copy)
  // Last: Wallpaper Engine recompiles a .tex older than its source (docs/re/native.md)
  const tex = path.join(materials, `${stem}.tex`)
  await fs.writeFile(tex, videoTexHeader(width, height, size))
  await pipeline(createReadStream(copy), createWriteStream(tex, { flags: 'a' }))
  return stem
}

/** Adds pixels to a project as a picture and its texture. Returns the texture's stem. */
export async function writeBitmap(dir: string, name: string, bitmap: Bitmap): Promise<string> {
  // `freeAsset` takes a file's name, and a layer's can have dots in it
  const texture = await freeAsset(dir, `${name.slice(0, 60)}.png`)
  const file = path.join(dir, 'materials', texture)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(`${file}.png`, encodePng(bitmap))
  await fs.writeFile(`${file}.tex-json`, makerJson(MAKER_TEXTURE_SETTINGS))
  // Last: Wallpaper Engine compiles a texture older than its picture again
  await fs.writeFile(`${file}.tex`, encodeTex({ ...bitmap, flags: TEX_FLAGS.clampUvs }))
  return texture
}
