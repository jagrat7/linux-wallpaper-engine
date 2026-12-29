// Writer for Wallpaper Engine's `.tex` texture container, ported from the verified reference
// in dev/re/tools/tex.py (`from_rgba`). Layout and field meanings: docs/re/formats/tex.md.

import { MAKER_MAX_IMAGE_SIDE, type MakerImageInput } from '@wallpaperx/contracts/maker'

/** TEXI flag bits a generated texture can set. */
export const TEX_FLAGS = {
  /** Point sampling. */
  noInterpolation: 0x01,
  /** Clamp UVs instead of repeating. */
  clampUvs: 0x02,
  animated: 0x04,
  /** The one image is an MP4 file. */
  video: 0x20,
  /** The first channel of a surface map holds something; the next three bits are the others'. */
  component: 0x100000,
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
      /** TEXS0003 stores the source frame size and duration, in seconds. */
      sheet?: Omit<NonNullable<MakerImageInput['sheet']>, 'png'>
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
const MAX_SIDE = MAKER_MAX_IMAGE_SIDE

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

  const sheet = 'rgba' in image && image.sheet
  const frameData: Buffer[] = []
  if (sheet) {
    const { width: w, height: h, durations } = sheet
    const columns = width / w
    if (
      !Number.isInteger(w) ||
      !Number.isInteger(h) ||
      w < 1 ||
      h < 1 ||
      !Number.isInteger(columns) ||
      height !== Math.ceil(durations.length / columns) * h ||
      !durations.length ||
      durations.some((seconds) => !Number.isFinite(seconds) || seconds <= 0)
    ) {
      throw new Error('Invalid animated texture size or timing')
    }
    const frames = Buffer.alloc(32 * durations.length)
    durations.forEach((seconds, index) => {
      // All frames share image zero. Position and the two basis vectors are in pixels.
      const values = [seconds, (index % columns) * w, Math.floor(index / columns) * h, w, 0, 0, h]
      values.forEach((value, axis) => frames.writeFloatLE(value, index * 32 + 4 + axis * 4))
    })
    frameData.push(tag('TEXS0003'), u32(durations.length, w, h), frames)
  }
  const imageFormat = Buffer.alloc(4)
  imageFormat.writeInt32LE(RAW_PIXELS)

  return Buffer.concat([
    tag('TEXV0005'),
    tag('TEXI0001'),
    // format, flags, texture size, image size, dominant colour
    u32(
      format,
      flags | (sheet ? TEX_FLAGS.animated : 0),
      width,
      height,
      width,
      height,
      NEUTRAL_COLOR,
    ),
    tag('TEXB0004'),
    u32(1), // image count
    imageFormat,
    u32(0), // variant definitions
    u32(1), // mip count
    // mip size, not LZ4, decompressed size, stored size
    u32(width, height, 0, size, size),
    pixels,
    ...frameData,
  ])
}

/**
 * What goes before an MP4 of `bytes` to make it a video texture. TEXB0003, as Wallpaper Engine wrote
 * them up to 2.8: linux-wallpaperengine 1.4.0 and older cannot play the ones in TEXB0004.
 */
export function videoTexHeader(width: number, height: number, bytes: number): Buffer {
  return Buffer.concat([
    tag('TEXV0005'),
    tag('TEXI0001'),
    u32(FORMAT_RGBA8888, TEX_FLAGS.video | TEX_FLAGS.clampUvs, width, height, width, height, 0),
    tag('TEXB0003'),
    // image count, no embedded image format, mip count
    u32(1, RAW_PIXELS, 1),
    // mip size, not LZ4, no decompressed size, stored size
    u32(width, height, 0, 0, bytes),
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

/** The pixels of a texture `encodeTex` wrote, its first channel only. */
function firstChannel(tex: Buffer) {
  const { width, height } = readTexSize(tex)
  const format = tex.readUInt32LE(18)
  const size = { [FORMAT_R8]: 1, [FORMAT_RG88]: 2, [FORMAT_RGBA8888]: 4 }[format]
  // Past the TEXB header, the image's own and its mip's
  const start = 46 + 9 + 4 * 4 + 5 * 4
  if (!size || tex.length < start + width * height * size)
    throw new Error('That picture could not be read as a mask')
  return { width, height, at: (pixel: number) => tex[start + pixel * size] }
}

/**
 * Four masks as the channels of one RGBA8888 texture, as large as the largest of them. A channel
 * without one is black, and the texture's flags say which have one, as Wallpaper Engine's do.
 */
export function joinChannels(channels: ReadonlyArray<Buffer | null>): Buffer {
  const masks = channels.map((tex) => tex && firstChannel(tex))
  const width = Math.max(1, ...masks.map((mask) => mask?.width ?? 0))
  const height = Math.max(1, ...masks.map((mask) => mask?.height ?? 0))
  const rgba = new Uint8Array(width * height * 4)
  let flags: number = TEX_FLAGS.clampUvs
  masks.forEach((mask, channel) => {
    if (!mask) return
    flags |= TEX_FLAGS.component << channel
    for (let y = 0; y < height; y++) {
      const row = Math.floor((y * mask.height) / height) * mask.width
      for (let x = 0; x < width; x++) {
        rgba[(y * width + x) * 4 + channel] = mask.at(row + Math.floor((x * mask.width) / width))
      }
    }
  })
  return encodeTex({ width, height, rgba, flags })
}
