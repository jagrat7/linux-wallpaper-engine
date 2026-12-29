// Reader for the largest picture of a `.tex` texture, the counterpart of `tex.ts`.
// Layout: docs/re/formats/tex.md, "Pixel formats" and "Reading".

/** A texture's picture: straight RGBA, or the PNG or JPEG it holds. */
export type TexPicture = { width: number; height: number; rgba: Uint8Array } | { file: Buffer }

const FLAG_3D = 0x100000
const RAW_PIXELS = -1

/** One raw LZ4 block, without a frame header. */
function unpackLz4(source: Buffer, size: number): Buffer {
  const out = Buffer.alloc(size)
  let [from, to] = [0, 0]
  const length = (short: number) => {
    let total = short
    for (let more = short === 15 ? 255 : 0; more === 255; total += more) more = source[from++]
    return total
  }
  while (from < source.length) {
    const token = source[from++]
    const literal = length(token >> 4)
    source.copy(out, to, from, from + literal)
    from += literal
    to += literal
    if (from >= source.length) break
    const back = source.readUInt16LE(from)
    from += 2
    const match = length(token & 15) + 4
    if (back === 0 || back > to || to + match > size) throw new RangeError('The texture is damaged')
    // Byte by byte, as a match can run into what it writes
    for (let end = to + match; to < end; to++) out[to] = out[to - back]
  }
  return out
}

/** Blocks of 4×4 pixels: two colours each and the steps between, with the opacity before them. */
function unpackBlocks(
  data: Buffer,
  width: number,
  height: number,
  alpha: 'none' | 'plain' | 'steps',
) {
  const rgba = new Uint8Array(width * height * 4)
  const bytes = alpha === 'none' ? 8 : 16
  const channels = (color: number) => [
    ((color >> 11) * 255) / 31,
    (((color >> 5) & 63) * 255) / 63,
    ((color & 31) * 255) / 31,
  ]
  let at = 0
  for (let top = 0; top < height; top += 4) {
    for (let left = 0; left < width; left += 4, at += bytes) {
      if (at + bytes > data.length) throw new RangeError('The texture is cut short')
      const color = at + bytes - 8
      const [first, second] = [data.readUInt16LE(color), data.readUInt16LE(color + 2)]
      const [a, b] = [channels(first), channels(second)]
      const between = (share: number) => a.map((part, index) => part + (b[index] - part) * share)
      const three = alpha === 'none' && first <= second
      const colors = three
        ? [a, b, between(0.5), [0, 0, 0]]
        : [a, b, between(1 / 3), between(2 / 3)]
      const [high, low] = [data[at], data[at + 1]]
      const steps = (index: number) => {
        if (index < 2) return index === 0 ? high : low
        if (high > low) return high + ((low - high) * (index - 1)) / 7
        return index === 6 ? 0 : index === 7 ? 255 : high + ((low - high) * (index - 1)) / 5
      }
      const picks = data.readUInt32LE(color + 4)
      for (let pixel = 0; pixel < 16; pixel++) {
        const [x, y] = [left + (pixel % 4), top + (pixel >> 2)]
        if (x >= width || y >= height) continue
        const pick = Math.floor(picks / 4 ** pixel) & 3
        const to = (y * width + x) * 4
        rgba.set(colors[pick], to)
        rgba[to + 3] =
          alpha === 'none'
            ? three && pick === 3
              ? 0
              : 255
            : alpha === 'plain'
              ? ((data[at + (pixel >> 1)] >> ((pixel & 1) * 4)) & 15) * 17
              : steps(Math.floor(data.readUIntLE(at + 2, 6) / 8 ** pixel) & 7)
      }
    }
  }
  return rgba
}

/** The first picture of a texture, without the padding around it. Throws an error to show. */
export function readTex(tex: Buffer): TexPicture {
  let at = 0
  const tag = () => {
    const end = tex.indexOf(0, at)
    const text = tex.toString('latin1', at, end)
    at = end + 1
    return text
  }
  const u32 = () => {
    at += 4
    return tex.readUInt32LE(at - 4)
  }
  if (tag() !== 'TEXV0005' || !tag().startsWith('TEXI')) {
    throw new Error('The picture is not a Wallpaper Engine texture')
  }
  const [format, flags, , , width, height] = [u32(), u32(), u32(), u32(), u32(), u32()]
  const deep = (flags & FLAG_3D) !== 0
  if (deep) u32()
  u32()
  const version = Number(tag().slice(4))
  u32()
  const held = version >= 3 ? u32() | 0 : RAW_PIXELS
  for (let left = version >= 4 ? u32() : 0; left > 0; left--) {
    at += 12
    tag()
  }
  u32()
  const [storedWidth, storedHeight] = [u32(), u32()]
  if (deep) u32()
  const [packed, unpacked] = version >= 2 ? [u32(), u32()] : [0, 0]
  const size = u32()
  if (at + size > tex.length) throw new RangeError('The texture is cut short')
  const stored = tex.subarray(at, at + size)
  const data = packed & 1 ? unpackLz4(stored, unpacked) : stored
  if (held !== RAW_PIXELS) return { file: data }

  const count = storedWidth * storedHeight
  const spread = (channels: number, pixel: (at: number) => number[]) => {
    if (data.length < count * channels) throw new RangeError('The texture is cut short')
    const rgba = new Uint8Array(count * 4)
    for (let index = 0; index < count; index++) rgba.set(pixel(index * channels), index * 4)
    return rgba
  }
  const rgba =
    format === 0
      ? spread(4, (from) => [data[from], data[from + 1], data[from + 2], data[from + 3]])
      : format === 4
        ? unpackBlocks(data, storedWidth, storedHeight, 'steps')
        : format === 6
          ? unpackBlocks(data, storedWidth, storedHeight, 'plain')
          : format === 7
            ? unpackBlocks(data, storedWidth, storedHeight, 'none')
            : format === 8
              ? spread(2, (from) => [data[from], data[from], data[from], data[from + 1]])
              : format === 9
                ? spread(1, (from) => [data[from], data[from], data[from], 255])
                : null
  if (!rgba) throw new Error('Nothing here reads this kind of texture')
  if (storedWidth === width && storedHeight === height) return { width, height, rgba }
  const [w, h] = [Math.min(width, storedWidth), Math.min(height, storedHeight)]
  const cropped = new Uint8Array(w * h * 4)
  for (let row = 0; row < h; row++) {
    const from = row * storedWidth * 4
    cropped.set(rgba.subarray(from, from + w * 4), row * w * 4)
  }
  return { width: w, height: h, rgba: cropped }
}
