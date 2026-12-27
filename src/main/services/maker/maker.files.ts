import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { makerTextureStem } from '@wallpaperx/contracts/maker'
import type { Bitmap } from '@wallpaperx/puppet/sheet'
import { MAKER_TEXTURE_SETTINGS, makerJson } from '../../utils/maker-project'
import { encodePng } from '../../utils/png'
import { TEX_FLAGS, encodeTex } from '../../utils/tex'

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
