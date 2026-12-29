import {
  MAKER_MAX_FRAMES,
  MAKER_MAX_IMAGE_SIDE,
  type MakerImageInput,
} from '@wallpaperx/contracts/maker'

function surface(width: number, height: number) {
  if (width < 1 || height < 1 || width > MAKER_MAX_IMAGE_SIDE || height > MAKER_MAX_IMAGE_SIDE) {
    throw new Error(`Images can be at most ${MAKER_MAX_IMAGE_SIDE} pixels on a side`)
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not prepare the image')
  return context
}

/** Convert Targa's indexed, RLE or raw pixels to an ordinary, editable PNG. */
export async function targa(file: File) {
  const data = await file.arrayBuffer()
  if (data.byteLength < 18) throw new Error('The TGA header is incomplete')
  const header = new DataView(data)
  const context = surface(header.getUint16(12, true), header.getUint16(14, true))
  const { TGALoader } = await import('three/examples/jsm/loaders/TGALoader.js')
  const image: { width: number; height: number; data?: unknown } = new TGALoader().parse(data)
  if (!(image.data instanceof Uint8Array)) throw new Error('That TGA file could not be read')
  context.putImageData(
    new ImageData(new Uint8ClampedArray(image.data), image.width, image.height),
    0,
    0,
  )
  return context.canvas.toDataURL('image/png')
}

/** A compact rectangle of whole frames, within the texture reader's limit on either side. */
export function frameGrid(width: number, height: number, count: number) {
  if (count < 1 || count > MAKER_MAX_FRAMES)
    throw new Error(`A GIF can contain up to ${MAKER_MAX_FRAMES} frames`)
  const columns = Math.min(Math.floor(MAKER_MAX_IMAGE_SIDE / width), count)
  if (columns < 1 || Math.ceil(count / columns) * height > MAKER_MAX_IMAGE_SIDE) {
    throw new Error(
      'That GIF has too many pixels for one texture. Use fewer frames or a smaller resolution.',
    )
  }
  const rows = Math.ceil(count / columns)
  return { columns: Math.ceil(count / rows), rows }
}

/** WebCodecs composites partial frames and restores transparent areas according to the GIF disposal mode. */
export async function gifSheet(
  file: File,
  pointFilter: boolean,
): Promise<NonNullable<MakerImageInput['sheet']>> {
  if (typeof ImageDecoder === 'undefined')
    throw new Error('Open the desktop app to import an animated GIF')
  const decoder = new ImageDecoder({
    type: 'image/gif',
    data: await file.arrayBuffer(),
    preferAnimation: true,
  })
  try {
    await decoder.tracks.ready
    const count = decoder.tracks.selectedTrack?.frameCount
    if (!count) throw new Error('The GIF has no frames')
    const header = new DataView(await file.slice(0, 10).arrayBuffer())
    const width = header.getUint16(6, true)
    const height = header.getUint16(8, true)
    const { columns, rows } = frameGrid(width, height, count)
    const context = surface(columns * width, rows * height)
    const durations = []
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i })
      try {
        context.drawImage(
          image,
          (i % columns) * width,
          Math.floor(i / columns) * height,
          width,
          height,
        )
        durations.push((image.duration || 100000) / 1000000)
      } finally {
        image.close()
      }
    }
    const png = context.canvas.toDataURL('image/png').split(',')[1]
    if (!png) throw new Error('Could not assemble the animated texture')
    return { png, width, height, durations, pointFilter }
  } finally {
    decoder.close()
  }
}
