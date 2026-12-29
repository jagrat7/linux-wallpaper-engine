import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { makerTextureStem } from '@wallpaperx/contracts/maker'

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

/** The first `count` channels of RGBA pixels. */
export const channels = (rgba: Uint8Array, count: number) =>
  Uint8Array.from(
    { length: (rgba.length / 4) * count },
    (_, place) => rgba[Math.floor(place / count) * 4 + (place % count)],
  )
