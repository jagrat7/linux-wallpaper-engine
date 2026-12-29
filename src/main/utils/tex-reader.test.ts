import { describe, expect, it } from 'vite-plus/test'
import { encodeTex } from './tex'
import { readTex } from './tex-reader'

/** A texture as `encodeTex` lays it out, with other pixels in it. */
function packed(format: number, width: number, height: number, data: Buffer, lz4 = 0): Buffer {
  const tex = encodeTex({ width, height, rgba: new Uint8Array(width * height * 4) })
  const head = Buffer.from(tex.subarray(0, tex.length - width * height * 4))
  head.writeUInt32LE(format, 18)
  head.writeUInt32LE(lz4 ? 1 : 0, head.length - 12)
  head.writeUInt32LE(lz4, head.length - 8)
  head.writeUInt32LE(data.length, head.length - 4)
  return Buffer.concat([head, data])
}

describe('readTex', () => {
  it('reads back what the writer wrote', () => {
    const rgba = Uint8Array.from({ length: 24 }, (_, index) => index * 10)
    expect(readTex(encodeTex({ width: 3, height: 2, rgba }))).toMatchObject({ width: 3, rgba })
    const gray = readTex(encodeTex({ width: 2, height: 1, gray: Uint8Array.of(7, 200) }))
    expect('rgba' in gray && [...gray.rgba]).toEqual([7, 7, 7, 255, 200, 200, 200, 255])
  })

  it('unpacks LZ4, with matches that run into themselves', () => {
    // Four bytes as they are, then twelve more from four back
    const data = Buffer.from([0x48, 1, 2, 3, 4, 4, 0])
    const picture = readTex(packed(0, 2, 2, data, 16))
    expect('rgba' in picture && [...picture.rgba]).toEqual([
      1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4,
    ])
  })

  it('unpacks DXT5: two colors, the steps between, and opacity of its own', () => {
    const block = Buffer.alloc(16)
    block[0] = 255
    block[1] = 0
    // The first pixel takes the second opacity, the rest the first
    block[2] = 1
    block.writeUInt16LE(0xf800, 8)
    block.writeUInt16LE(0x001f, 10)
    // Pixels 0 to 3: first color, second, and the two steps
    block[12] = 0b11100100
    const picture = readTex(packed(4, 4, 4, block))
    expect('rgba' in picture && [...picture.rgba.subarray(0, 16)]).toEqual([
      255, 0, 0, 0, 0, 0, 255, 255, 170, 0, 85, 255, 85, 0, 170, 255,
    ])
  })
})
