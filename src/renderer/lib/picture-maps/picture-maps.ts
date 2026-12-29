import { makerPreviewUrl, type MakerModelName } from '@wallpaperx/contracts/maker'

// Maps of what a picture shows, worked out on this computer by the models that come with the
// user's own Wallpaper Engine: how near each part is, and where the water or the sky is.

/** What a map worker is asked: a model, and a picture made the size it takes. */
export interface MapRequest {
  model: MakerModelName
  /** The model file. */
  data: ArrayBuffer
  /** RGBA. */
  pixels: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
}

/** What it answers: the model's output, a layer per class or the one of depth. */
export type MapResponse =
  | { values: Float32Array; layers: number; width: number; height: number }
  | { error: string }

/** Classes of the ADE20K dataset, which the segmentation model tells apart. */
const CLASSES = {
  // What Wallpaper Engine's quick Water Ripple counts as water: water, sea, river, pool and lake
  water: [21, 26, 60, 109, 128],
  sky: [2],
}
export type PictureMap = 'depth' | keyof typeof CLASSES

/** The longest side of a map; what the models make out is coarser than this. */
const MAP_SIDE = 1024
const SEGMENTATION_SIDE = 512
// The depth model works in tiles of this size, and was made for about this many pixels
const DEPTH_TILE = 14
const DEPTH_PIXELS = 518 * 518

/** The size a picture is given to the depth model at: its own shape, in whole tiles. */
export function depthSize(width: number, height: number) {
  const scale = Math.sqrt(DEPTH_PIXELS / (width * height))
  const tiles = (side: number) => Math.max(1, Math.round((side * scale) / DEPTH_TILE)) * DEPTH_TILE
  return { width: tiles(width), height: tiles(height) }
}

/** The model's nearness as grey levels, from black for the farthest part to white for the nearest. */
export function depthLevels(values: Float32Array): Uint8ClampedArray<ArrayBuffer> {
  let far = Infinity
  let near = -Infinity
  for (const value of values) {
    far = Math.min(far, value)
    near = Math.max(near, value)
  }
  const range = near - far || 1
  return Uint8ClampedArray.from(values, (value) => ((value - far) / range) * 255)
}

/** Grows what is near by `radius` pixels, so moving it does not pull its own edge along behind. */
export function growNear(
  levels: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
  radius: number,
): Uint8ClampedArray<ArrayBuffer> {
  // Along the rows, then along the columns
  const pass = (
    source: Uint8ClampedArray<ArrayBuffer>,
    length: number,
    at: (along: number, line: number) => number,
    lines: number,
  ) => {
    const grown = new Uint8ClampedArray(source.length)
    for (let line = 0; line < lines; line++) {
      for (let along = 0; along < length; along++) {
        let most = 0
        const end = Math.min(length - 1, along + radius)
        for (let near = Math.max(0, along - radius); near <= end; near++) {
          most = Math.max(most, source[at(near, line)])
        }
        grown[at(along, line)] = most
      }
    }
    return grown
  }
  const rows = pass(levels, width, (x, y) => y * width + x, height)
  return pass(rows, height, (y, x) => y * width + x, width)
}

/** How sure the model is of any of some classes at each spot, as grey levels. */
export function classLevels(
  values: Float32Array,
  layers: number,
  classes: readonly number[],
): Uint8ClampedArray<ArrayBuffer> {
  const spots = values.length / layers
  const levels = new Uint8ClampedArray(spots)
  for (let spot = 0; spot < spots; spot++) {
    let most = -Infinity
    for (let layer = 0; layer < layers; layer++) {
      most = Math.max(most, values[layer * spots + spot])
    }
    let all = 0
    let wanted = 0
    for (let layer = 0; layer < layers; layer++) {
      const share = Math.exp(values[layer * spots + spot] - most)
      all += share
      if (classes.includes(layer)) wanted += share
    }
    levels[spot] = (wanted / all) * 255
  }
  return levels
}

const context = (width: number, height: number) => {
  const canvas = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!canvas) throw new Error('The picture could not be read')
  return canvas
}

function sized(picture: ImageBitmap, width: number, height: number) {
  const canvas = context(width, height)
  canvas.imageSmoothingQuality = 'high'
  canvas.drawImage(picture, 0, 0, width, height)
  return canvas.getImageData(0, 0, width, height).data
}

/** Runs a model on a picture, in a worker that goes once it has answered. */
async function run(
  model: MakerModelName,
  picture: ImageBitmap,
  size: Pick<MapRequest, 'width' | 'height'>,
) {
  const response = await fetch(`${makerPreviewUrl('model', 0)}&model=${model}`)
  if (!response.ok) {
    throw new Error('This needs the models that come with Wallpaper Engine 2.9 or later')
  }
  const data = await response.arrayBuffer()
  const pixels = sized(picture, size.width, size.height)
  const worker = new Worker(new URL('./picture-maps.worker.ts', import.meta.url), {
    type: 'module',
  })
  try {
    const answer = await new Promise<MapResponse>((resolve, reject) => {
      worker.addEventListener('message', ({ data: found }: MessageEvent<MapResponse>) =>
        resolve(found),
      )
      worker.addEventListener('error', (event) =>
        reject(new Error(event.message || 'The picture could not be looked at')),
      )
      const request: MapRequest = { model, data, pixels, ...size }
      worker.postMessage(request, [data, pixels.buffer])
    })
    if ('error' in answer) throw new Error(answer.error)
    return answer
  } finally {
    // The model takes a few hundred megabytes, which only ending the worker gives back
    worker.terminate()
  }
}

/** A map of a picture as a grey PNG in the picture's shape. */
export async function pictureMap(source: Blob, map: PictureMap): Promise<Blob> {
  const picture = await createImageBitmap(source)
  try {
    let levels: Uint8ClampedArray<ArrayBuffer>
    let size: { width: number; height: number }
    if (map === 'depth') {
      const answer = await run('depth', picture, depthSize(picture.width, picture.height))
      size = answer
      const radius = Math.round(Math.max(size.width, size.height) / 200)
      levels = growNear(depthLevels(answer.values), size.width, size.height, radius)
    } else {
      const side = SEGMENTATION_SIDE
      const answer = await run('segmentation', picture, { width: side, height: side })
      size = answer
      levels = classLevels(answer.values, answer.layers, CLASSES[map])
    }
    const small = context(size.width, size.height)
    const rgba = new Uint8ClampedArray(levels.length * 4)
    levels.forEach((level, spot) => rgba.set([level, level, level, 255], spot * 4))
    small.putImageData(new ImageData(rgba, size.width, size.height), 0, 0)
    const scale = Math.min(1, MAP_SIDE / Math.max(picture.width, picture.height))
    const [width, height] = [picture.width, picture.height].map((edge) =>
      Math.max(1, Math.round(edge * scale)),
    )
    const full = context(width, height)
    full.imageSmoothingQuality = 'high'
    full.drawImage(small.canvas, 0, 0, width, height)
    return await full.canvas.convertToBlob({ type: 'image/png' })
  } finally {
    picture.close()
  }
}
