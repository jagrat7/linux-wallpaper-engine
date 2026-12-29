import { describe, expect, it } from 'vite-plus/test'
import { TEX_FLAGS, encodeTex, joinChannels } from './tex'

describe('encodeTex', () => {
  it('writes every animated frame at its atlas offset with the original timing', () => {
    const sheet = { width: 3, height: 2, durations: [0.125, 0.33, 0.2], pointFilter: false }
    const image = {
      width: 6,
      height: 4,
      rgba: new Uint8Array(6 * 4 * 4),
      sheet,
      flags: TEX_FLAGS.clampUvs,
    }
    const tex = encodeTex(image)
    expect(tex.readUInt32LE(22)).toBe(TEX_FLAGS.animated | TEX_FLAGS.clampUvs)
    const header = tex.indexOf('TEXS0003') + 9
    expect([0, 4, 8].map((i) => tex.readUInt32LE(header + i))).toEqual([3, 3, 2])
    const frame = (index: number) =>
      Array.from({ length: 8 }, (_, i) => tex.readFloatLE(header + 12 + 32 * index + i * 4))
    expect(frame(0)).toEqual([0, 0.125, 0, 0, 3, 0, 0, 2])
    expect(frame(1)).toEqual([0, Math.fround(0.33), 3, 0, 3, 0, 0, 2])
    expect(frame(2)).toEqual([0, Math.fround(0.2), 0, 2, 3, 0, 0, 2])
    expect(() => encodeTex({ ...image, sheet: { ...sheet, width: 4 } })).toThrow(/texture size/)
    expect(() => encodeTex({ ...image, sheet: { ...sheet, durations: [0.1, 0, 0.2] } })).toThrow(
      /timing/,
    )
  })

  it('writes a mask as R8, a byte per pixel, as Wallpaper Engine does', () => {
    const gray = Uint8Array.of(0, 128, 255, 64, 32, 16)
    const tex = encodeTex({ width: 3, height: 2, gray, flags: TEX_FLAGS.clampUvs })
    // Format, flags, texture size and image size follow the two 9-byte tags
    expect([0, 1, 2, 3, 4, 5].map((field) => tex.readUInt32LE(18 + field * 4))).toEqual([
      9, 2, 3, 2, 3, 2,
    ])
    expect(tex.subarray(-gray.length)).toEqual(Buffer.from(gray))
    expect(() => encodeTex({ width: 3, height: 3, gray })).toThrow(/Expected 9 bytes/)
  })

  it('writes a flow map as RG88, two bytes per pixel', () => {
    const flow = Uint8Array.of(127, 127, 0, 255)
    const tex = encodeTex({ width: 2, height: 1, flow })
    expect(tex.readUInt32LE(18)).toBe(8)
    expect(tex.subarray(-flow.length)).toEqual(Buffer.from(flow))
  })
})

describe('joinChannels', () => {
  const mask = (width: number, height: number, ...gray: number[]) =>
    encodeTex({ width, height, gray: Uint8Array.from(gray) })

  it('puts each mask in its own channel, at the size of the largest', () => {
    const tex = joinChannels([mask(1, 1, 9), null, mask(2, 2, 1, 2, 3, 4), null])
    expect([tex.readUInt32LE(18), tex.readUInt32LE(26), tex.readUInt32LE(30)]).toEqual([0, 2, 2])
    const used = TEX_FLAGS.component | (TEX_FLAGS.component << 2)
    expect(tex.readUInt32LE(22)).toBe(TEX_FLAGS.clampUvs | used)
    expect([...tex.subarray(-16)]).toEqual([9, 0, 1, 0, 9, 0, 2, 0, 9, 0, 3, 0, 9, 0, 4, 0])
  })

  it('reads the red of a picked picture', () => {
    const picture = encodeTex({ width: 1, height: 1, rgba: Uint8Array.of(7, 8, 9, 255) })
    expect([...joinChannels([null, picture, null, null]).subarray(-4)]).toEqual([0, 7, 0, 0])
  })
})
