import { makerPreviewUrl, type MakerModelName } from '@wallpaperx/contracts/maker'
import type { Bitmap } from '@wallpaperx/puppet/sheet'
import {
  fillSmoothly,
  followEdges,
  holeBoxes,
  resize,
  withoutSpecks,
  type Selection,
} from './pixels'

// The models that come with the user's own Wallpaper Engine, run on this computer: one picks what
// is under a click or in a box, and one paints what could be behind it.

export type ModelRequest =
  /** Looks at a picture once, for any number of picks. RGBA, `side` pixels each way. */
  | {
      kind: 'look'
      look: ArrayBuffer
      pick: ArrayBuffer
      pixels: Uint8ClampedArray<ArrayBuffer>
      side: number
    }
  /** Two numbers per place. Labels: 1 in, 0 out, 2 and 3 the corners of a box. */
  | { kind: 'pick'; places: number[]; labels: number[] }
  | {
      kind: 'fill'
      fill: ArrayBuffer
      side: number
      squares: { pixels: Uint8ClampedArray<ArrayBuffer>; hole: Uint8Array }[]
    }
export type ModelAnswer =
  | { kind: 'look' }
  /** Above 0 where it is picked. */
  | { kind: 'pick'; levels: Float32Array; width: number; height: number }
  | { kind: 'fill'; squares: Uint8ClampedArray<ArrayBuffer>[] }
  | { kind: 'error'; error: string }

const LOOK_SIDE = 1024
const FILL_SIDE = 512

/** A click on the picture, as shares of its width and height, that adds to a pick or takes away. */
export interface PickPoint {
  at: readonly [number, number]
  label: 0 | 1 | 2 | 3
}

const contextOf = (width: number, height: number) => {
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('The picture could not be read')
  context.imageSmoothingQuality = 'high'
  return context
}

async function fetchModel(model: MakerModelName): Promise<ArrayBuffer> {
  const response = await fetch(`${makerPreviewUrl('model', 0)}&model=${model}`).catch(() => null)
  if (!response?.ok) {
    throw new Error('Picking by clicking takes Wallpaper Engine 2.9 or later')
  }
  return response.arrayBuffer()
}

/**
 * A picture the models work on. Everything loads when it is first used, and `close` gives back the
 * gigabyte or so it all takes.
 */
export function openModels(image: CanvasImageSource) {
  let worker: Worker | null = null
  let looked: Promise<unknown> | null = null
  // One at a time, as the answers come back in order
  let last: Promise<unknown> = Promise.resolve()
  const closing = new AbortController()
  const { signal } = closing

  const ask = (request: ModelRequest, transfer: Transferable[] = []): Promise<ModelAnswer> => {
    const next = last.then(
      () =>
        new Promise<ModelAnswer>((resolve, reject) => {
          // Nothing would end a worker started after the window closed
          signal.throwIfAborted()
          signal.addEventListener('abort', () => reject(new Error('Closed')), { once: true })
          const own = (worker ??= new Worker(new URL('./models.worker.ts', import.meta.url), {
            type: 'module',
          }))
          own.onmessage = ({ data }: MessageEvent<ModelAnswer>) =>
            data.kind === 'error' ? reject(new Error(data.error)) : resolve(data)
          own.onerror = (event) =>
            reject(new Error(event.message || 'The picture could not be looked at'))
          own.postMessage(request, transfer)
        }),
    )
    last = next.catch(() => undefined)
    return next
  }

  const look = async () => {
    const [encoder, decoder] = await Promise.all([fetchModel('look'), fetchModel('pick')])
    const context = contextOf(LOOK_SIDE, LOOK_SIDE)
    context.drawImage(image, 0, 0, LOOK_SIDE, LOOK_SIDE)
    const { data } = context.getImageData(0, 0, LOOK_SIDE, LOOK_SIDE)
    await ask({ kind: 'look', look: encoder, pick: decoder, pixels: data, side: LOOK_SIDE }, [
      encoder,
      decoder,
    ])
  }

  return {
    /** What the points pick, `size` large. */
    async pick(points: readonly PickPoint[], size: Omit<Selection, 'pixels'>): Promise<Selection> {
      looked ??= look().catch((error: unknown) => {
        looked = null
        throw error
      })
      await looked
      const found = await ask({
        kind: 'pick',
        places: points.flatMap(({ at }) => at.map((share) => share * LOOK_SIDE)),
        labels: points.map(({ label }) => label),
      })
      if (found.kind !== 'pick') throw new Error('The picture could not be looked at')
      const { width, height } = size
      const levels = resize(found.levels, [found.width, found.height], [width, height])
      // Decided either way but for a thin edge, or parts it is less sure of would be see-through
      const rough = levels.map((level) => Math.min(1, Math.max(0, 0.5 + level)))
      const context = contextOf(width, height)
      context.drawImage(image, 0, 0, width, height)
      const { data } = context.getImageData(0, 0, width, height)
      const light = Float32Array.from(
        rough,
        (_, at) => (data[at * 4] * 0.3 + data[at * 4 + 1] * 0.59 + data[at * 4 + 2] * 0.11) / 255,
      )
      // As far as one of the model's own pixels reaches
      const radius = Math.max(2, Math.round(Math.max(width, height) / 160))
      const picked = followEdges(rough, light, width, height, radius)
      return { width, height, pixels: withoutSpecks(picked, width, height) }
    },

    /** Paints what could be in the hole. Its answers are rough, so large holes come out soft. */
    async fill(source: Bitmap, hole: Uint8Array): Promise<Uint8Array> {
      const { width, height } = source
      const model = await fetchModel('fill')
      const boxes = holeBoxes(hole, width, height)
      // Smooth colours first, for what is see-through and to blend with
      const filled = fillSmoothly(source, hole)
      const whole = contextOf(width, height)
      whole.putImageData(new ImageData(Uint8ClampedArray.from(filled), width, height), 0, 0)
      const squares = boxes.map((box) => {
        const small = contextOf(FILL_SIDE, FILL_SIDE)
        small.drawImage(
          whole.canvas,
          box.x,
          box.y,
          box.width,
          box.height,
          0,
          0,
          FILL_SIDE,
          FILL_SIDE,
        )
        const { data } = small.getImageData(0, 0, FILL_SIDE, FILL_SIDE)
        const part = Uint8Array.from({ length: FILL_SIDE * FILL_SIDE }, (_, at) => {
          const x = box.x + Math.floor((((at % FILL_SIDE) + 0.5) * box.width) / FILL_SIDE)
          const y =
            box.y + Math.floor(((Math.floor(at / FILL_SIDE) + 0.5) * box.height) / FILL_SIDE)
          return hole[y * width + x]
        })
        return { pixels: data, hole: part }
      })
      const answer = await ask({ kind: 'fill', fill: model, side: FILL_SIDE, squares }, [model])
      if (answer.kind !== 'fill') throw new Error('The background could not be filled in')
      boxes.forEach((box, index) => {
        const small = contextOf(FILL_SIDE, FILL_SIDE)
        small.putImageData(new ImageData(answer.squares[index], FILL_SIDE, FILL_SIDE), 0, 0)
        const large = contextOf(box.width, box.height)
        large.drawImage(small.canvas, 0, 0, box.width, box.height)
        const { data } = large.getImageData(0, 0, box.width, box.height)
        for (let y = 0; y < box.height; y++) {
          for (let x = 0; x < box.width; x++) {
            const at = (y + box.y) * width + x + box.x
            if (hole[at] === 0) continue
            for (let channel = 0; channel < 3; channel++) {
              filled[at * 4 + channel] = data[(y * box.width + x) * 4 + channel]
            }
          }
        }
      })
      return filled
    },

    /** Aborted once closed, for work that goes on between answers. */
    signal,

    close() {
      closing.abort()
      worker?.terminate()
      worker = null
      looked = null
    },
  }
}
export type Models = ReturnType<typeof openModels>
