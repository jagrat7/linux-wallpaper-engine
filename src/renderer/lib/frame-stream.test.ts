import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { frameSplitter, type StreamFrame } from './frame-stream'

// A frame as linux-wallpaperengine's --frame-stream writes it
const frameBytes = (
  width: number,
  height: number,
  number: number,
  fill: (index: number) => number,
) => {
  const bytes = new Uint8Array(16 + width * height * 4)
  bytes.set([0x4c, 0x57, 0x45, 0x46])
  const view = new DataView(bytes.buffer)
  view.setUint32(4, width, true)
  view.setUint32(8, height, true)
  view.setUint32(12, number, true)
  for (let index = 16; index < bytes.length; index++) bytes[index] = fill(index)
  return bytes
}

const concat = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    all.set(part, offset)
    offset += part.length
  }
  return all
}

describe('frameSplitter', () => {
  it('gives every frame whole, however the stream is cut into chunks', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 4 }),
        fc.array(fc.integer({ min: 1, max: 97 }), { minLength: 1, maxLength: 20 }),
        (width, height, count, cuts) => {
          const frames = Array.from({ length: count }, (_, number) =>
            frameBytes(width, height, number, (index) => (index * 7 + number) % 256),
          )
          const stream = concat(frames)
          const seen: Array<Omit<StreamFrame, 'pixels'> & { pixels: number[] }> = []
          const push = frameSplitter((frame) => seen.push({ ...frame, pixels: [...frame.pixels] }))
          let offset = 0
          for (let cut = 0; offset < stream.length; cut++) {
            const size = cuts[cut % cuts.length]
            push(stream.subarray(offset, offset + size))
            offset += size
          }
          expect(seen).toEqual(
            frames.map((bytes, number) => ({
              width,
              height,
              number,
              pixels: [...bytes.subarray(16)],
            })),
          )
        },
      ),
    )
  })

  it('refuses bytes that are not a frame stream', () => {
    const push = frameSplitter(() => undefined)
    expect(() => push(new TextEncoder().encode('Running with: linux-wallpaperengine'))).toThrow(
      'not a frame',
    )
  })
})
