import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { nativeImage } from 'electron'
import {
  MAKER_SETTING_IMAGE,
  makerTextureStem,
  type MakerAction,
} from '@wallpaperx/contracts/maker'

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

const SETTING_IMAGES = ['.png', '.apng', '.jpg', '.jpeg', '.gif', '.webp', '.avif']

/** Why a picture cannot go between the settings; it stays within Wallpaper Engine's limits. */
async function settingImageProblem(source: string): Promise<string | undefined> {
  const { side, bytes } = MAKER_SETTING_IMAGE
  if ((await fs.stat(source)).size > bytes) return 'Pick a picture of at most 1 MB'
  const { width, height } = nativeImage.createFromPath(source).getSize()
  // Electron reads no size from the formats it cannot decode, which still show in the settings
  if (width > side || height > side) return `Pick a picture of at most ${side} × ${side} pixels`
  return undefined
}

/** Copies a file into the project as it is. Returns its place there, or throws an error to show. */
export async function addFile(
  dir: string,
  { path: source }: Extract<MakerAction, { kind: 'addFile' }>,
): Promise<string> {
  const extension = path.extname(source).toLowerCase()
  if (!SETTING_IMAGES.includes(extension)) throw new Error('Pick a PNG, JPEG, GIF, WebP or AVIF')
  const problem = await settingImageProblem(source)
  if (problem) throw new Error(problem)
  const folder = path.join(dir, 'assets')
  await fs.mkdir(folder, { recursive: true })
  const stem = await freeName(folder, makerTextureStem(path.basename(source)), (name) => [
    `${name}${extension}`,
  ])
  await fs.copyFile(source, path.join(folder, `${stem}${extension}`))
  return `assets/${stem}${extension}`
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
