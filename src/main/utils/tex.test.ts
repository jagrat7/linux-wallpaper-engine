import { describe, expect, it } from 'vite-plus/test'
import { TEX_FLAGS, encodeTex } from './tex'

describe('encodeTex', () => {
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
