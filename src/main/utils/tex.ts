// Writer for Wallpaper Engine's `.tex` texture container, ported from the verified reference
// in dev/re/tools/tex.py (`from_rgba`). Layout and field meanings: docs/re/formats/tex.md.

/** TEXI flag bits a generated texture can set. */
export const TEX_FLAGS = {
  /** Point sampling. */
  noInterpolation: 0x01,
  /** Clamp UVs instead of repeating. */
  clampUvs: 0x02,
} as const

export type TexImage = {
  width: number
  height: number
  /** OR of `TEX_FLAGS`. */
  flags?: number
} & (
  | {
      /** RGBA8888, 4 bytes per pixel in R, G, B, A order, rows top to bottom. */
      rgba: Uint8Array
    }
  | {
      /** R8, 1 byte per pixel, rows top to bottom: a mask, which effects read the red of. */
      gray: Uint8Array
    }
  | {
      /** RG88, 2 bytes per pixel, rows top to bottom: a flow map, right and down. */
      flow: Uint8Array
    }
)

// What the compiler stores for images without a dominant hue: bytes R, G, B, A = 0, 0, 0, 255
const NEUTRAL_COLOR = 0xff000000
const FORMAT_RGBA8888 = 0
const FORMAT_RG88 = 8
const FORMAT_R8 = 9
const RAW_PIXELS = -1
// The engine's reader rejects larger textures ("Invalid texture resolution")
const MAX_SIDE = 8192

const tag = (name: string) => Buffer.from(`${name}\0`, 'ascii')

const u32 = (...values: number[]) => {
  const buffer = Buffer.alloc(values.length * 4)
  values.forEach((value, index) => buffer.writeUInt32LE(value >>> 0, index * 4))
  return buffer
}

/**
 * One uncompressed RGBA8888, RG88 or R8 texture with a single mip level, laid out like the output of
 * Wallpaper Engine's resource compiler for `{"format":"rgba8888","nomip":true}`.
 */
export function encodeTex(image: TexImage): Buffer {
  const { width, height, flags = 0 } = image
  const [format, pixels, bytesPerPixel] =
    'gray' in image
      ? [FORMAT_R8, image.gray, 1]
      : 'flow' in image
        ? [FORMAT_RG88, image.flow, 2]
        : [FORMAT_RGBA8888, image.rgba, 4]
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error(`Invalid texture size ${width}x${height}`)
  }
  if (width > MAX_SIDE || height > MAX_SIDE) {
    throw new Error(`Texture ${width}x${height} is larger than ${MAX_SIDE} pixels on a side`)
  }
  const size = width * height * bytesPerPixel
  if (pixels.length !== size) {
    throw new Error(`Expected ${size} bytes for ${width}x${height}, got ${pixels.length}`)
  }

  const imageFormat = Buffer.alloc(4)
  imageFormat.writeInt32LE(RAW_PIXELS)

  return Buffer.concat([
    tag('TEXV0005'),
    tag('TEXI0001'),
    // format, flags, texture size, image size, dominant colour
    u32(format, flags, width, height, width, height, NEUTRAL_COLOR),
    tag('TEXB0004'),
    u32(1), // image count
    imageFormat,
    u32(0), // variant definitions
    u32(1), // mip count
    // mip size, not LZ4, decompressed size, stored size
    u32(width, height, 0, size, size),
    pixels,
  ])
}

/** A texture filled with one colour; components are 0–255. */
export function solidTex(
  width: number,
  height: number,
  [r, g, b, a]: [number, number, number, number],
): Buffer {
  const rgba = new Uint8Array(width * height * 4)
  for (let offset = 0; offset < rgba.length; offset += 4) {
    rgba[offset] = r
    rgba[offset + 1] = g
    rgba[offset + 2] = b
    rgba[offset + 3] = a
  }
  return encodeTex({ width, height, rgba, flags: TEX_FLAGS.clampUvs })
}

/** The size of the picture in a texture. Throws an error to show when it is not a `.tex` file. */
export function readTexSize(tex: Buffer): { width: number; height: number } {
  if (tex.toString('latin1', 0, 13) !== 'TEXV0005\0TEXI' || tex.length < 42) {
    throw new Error('The picture is not a Wallpaper Engine texture')
  }
  return { width: tex.readUInt32LE(34), height: tex.readUInt32LE(38) }
}
