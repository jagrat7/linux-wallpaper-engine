// Minimal PNG reader for checking renderer captures: 8-bit RGB or RGBA, no interlacing.
import { inflateSync } from 'node:zlib'

export interface Pixels {
  width: number
  height: number
  /** RGBA8888, rows top to bottom. */
  rgba: Uint8Array
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

export function decodePng(png: Buffer): Pixels {
  let offset = 8
  let width = 0
  let height = 0
  let channels = 0
  const data: Buffer[] = []
  while (offset < png.length) {
    const length = png.readUInt32BE(offset)
    const type = png.toString('ascii', offset + 4, offset + 8)
    const body = png.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = body.readUInt32BE(0)
      height = body.readUInt32BE(4)
      const colorType = body[9]
      if (body[8] !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) {
        throw new Error('Only 8-bit non-interlaced RGB and RGBA PNGs are supported')
      }
      channels = colorType === 6 ? 4 : 3
    }
    if (type === 'IDAT') data.push(body)
    offset += length + 12
  }

  const raw = inflateSync(Buffer.concat(data))
  const stride = width * channels
  const rgba = new Uint8Array(width * height * 4)
  let previous = new Uint8Array(stride)
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]
    const row = new Uint8Array(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)))
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? row[x - channels] : 0
      const up = previous[x]
      const upLeft = x >= channels ? previous[x - channels] : 0
      if (filter === 1) row[x] += left
      else if (filter === 2) row[x] += up
      else if (filter === 3) row[x] += (left + up) >> 1
      else if (filter === 4) row[x] += paeth(left, up, upLeft)
    }
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4
      rgba[target] = row[x * channels]
      rgba[target + 1] = row[x * channels + 1]
      rgba[target + 2] = row[x * channels + 2]
      rgba[target + 3] = channels === 4 ? row[x * channels + 3] : 255
    }
    previous = row
  }
  return { width, height, rgba }
}

/** Number of distinct RGB colours; a blank or failed render has one. */
export function distinctColors({ rgba }: Pixels): number {
  const colors = new Set<number>()
  for (let offset = 0; offset < rgba.length; offset += 4) {
    colors.add((rgba[offset] << 16) | (rgba[offset + 1] << 8) | rgba[offset + 2])
  }
  return colors.size
}

/** Share of pixels, 0 to 1, whose colour differs by more than `tolerance` on some channel. */
export function differingShare(a: Pixels, b: Pixels, tolerance = 8): number {
  if (a.width !== b.width || a.height !== b.height) return 1
  let differing = 0
  for (let offset = 0; offset < a.rgba.length; offset += 4) {
    if (
      Math.abs(a.rgba[offset] - b.rgba[offset]) > tolerance ||
      Math.abs(a.rgba[offset + 1] - b.rgba[offset + 1]) > tolerance ||
      Math.abs(a.rgba[offset + 2] - b.rgba[offset + 2]) > tolerance
    ) {
      differing++
    }
  }
  return differing / (a.width * a.height)
}

/** A test picture with gradients, hard edges and a few saturated blocks. */
export function testPicture(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const block = (Math.floor(x / (width / 8)) + Math.floor(y / (height / 6))) % 2
      rgba[offset] = Math.round((x / width) * 255)
      rgba[offset + 1] = Math.round((y / height) * 255)
      rgba[offset + 2] = block ? 200 : 60
      rgba[offset + 3] = 255
      const dx = x - width / 2
      const dy = y - height / 2
      if (dx * dx + dy * dy < (height / 5) ** 2) {
        rgba[offset] = 250
        rgba[offset + 1] = 220
        rgba[offset + 2] = 40
      }
    }
  }
  return rgba
}
