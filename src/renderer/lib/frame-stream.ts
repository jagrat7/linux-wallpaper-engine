import { MAKER_FRAME_HEADER_BYTES } from '@wallpaperx/contracts/maker'

/** One frame of the renderer's frame stream. `pixels` is reused for the next frame. */
export interface StreamFrame {
  width: number
  height: number
  /** How many frames the renderer drew before this one. */
  number: number
  /** RGBA, top row first. */
  pixels: Uint8ClampedArray<ArrayBuffer>
}

const MAGIC = [0x4c, 0x57, 0x45, 0x46] // LWEF

/**
 * Splits the bytes of linux-wallpaperengine's `--frame-stream` into frames, however the chunks
 * fall: each frame is a 16-byte header (`LWEF`, then width, height and frame number as
 * little-endian uint32) and the RGBA pixels. Returns a function that takes the next chunk and
 * calls `onFrame` for every frame it completes; it throws on bytes that are not a frame stream.
 */
export function frameSplitter(onFrame: (frame: StreamFrame) => void) {
  const header = new Uint8Array(MAKER_FRAME_HEADER_BYTES)
  const view = new DataView(header.buffer)
  let headerFilled = 0
  let frame: StreamFrame | null = null
  let pixelsFilled = 0

  return (chunk: Uint8Array) => {
    let offset = 0
    while (offset < chunk.length) {
      if (!frame || pixelsFilled === frame.pixels.length) {
        const take = Math.min(MAKER_FRAME_HEADER_BYTES - headerFilled, chunk.length - offset)
        header.set(chunk.subarray(offset, offset + take), headerFilled)
        headerFilled += take
        offset += take
        if (headerFilled < MAKER_FRAME_HEADER_BYTES) return
        headerFilled = 0
        if (MAGIC.some((byte, index) => header[index] !== byte)) {
          throw new Error('The renderer sent something that is not a frame')
        }
        const width = view.getUint32(4, true)
        const height = view.getUint32(8, true)
        const size = width * height * 4
        // Frames keep their size, so one buffer serves them all
        const pixels =
          frame?.pixels.length === size
            ? frame.pixels
            : new Uint8ClampedArray(new ArrayBuffer(size))
        frame = { width, height, number: view.getUint32(12, true), pixels }
        pixelsFilled = 0
        if (size === 0) onFrame(frame)
        continue
      }
      const take = Math.min(frame.pixels.length - pixelsFilled, chunk.length - offset)
      frame.pixels.set(chunk.subarray(offset, offset + take), pixelsFilled)
      pixelsFilled += take
      offset += take
      if (pixelsFilled === frame.pixels.length) onFrame(frame)
    }
  }
}
