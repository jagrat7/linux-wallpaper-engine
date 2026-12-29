import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { ModelAnswer, ModelRequest } from './models'

// Runs the models that pick a part of a picture and fill in behind it. The app's page is not
// isolated from other origins, which threads would need, so they run on one.
ort.env.logLevel = 'error'
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, import.meta.url).href }

// The picking model takes colours the way ImageNet's are spread
const MEAN = [0.485, 0.456, 0.406]
const SPREAD = [0.229, 0.224, 0.225]

const load = (data: ArrayBuffer, graphOptimizationLevel: 'all' | 'disabled' = 'all') =>
  ort.InferenceSession.create(new Uint8Array(data), {
    executionProviders: ['wasm'],
    graphOptimizationLevel,
    logSeverityLevel: 3,
  })
const planes = (rgba: Uint8ClampedArray, change: (value: number, channel: number) => number) => {
  const spots = rgba.length / 4
  const input = new Float32Array(spots * 3)
  for (let spot = 0; spot < spots; spot++) {
    for (let channel = 0; channel < 3; channel++) {
      input[channel * spots + spot] = change(rgba[spot * 4 + channel] / 255, channel)
    }
  }
  return input
}
const numbers = ({ data }: ort.Tensor): Float32Array => {
  if (!(data instanceof Float32Array)) throw new Error('The model gave no answer')
  return data
}

let picker: { session: ort.InferenceSession; seen: ort.InferenceSession.OnnxValueMapType } | null =
  null

async function answer(request: ModelRequest): Promise<ModelAnswer> {
  if (request.kind === 'look') {
    const { pixels, side } = request
    // Optimising this one's graph fails on the shapes it says it has
    const looking = await load(request.look, 'disabled')
    const input = planes(pixels, (value, channel) => (value - MEAN[channel]) / SPREAD[channel])
    const seen = await looking.run({
      [looking.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, side, side]),
    })
    await looking.release()
    picker = { session: await load(request.pick), seen }
    return { kind: 'look' }
  }
  if (request.kind === 'pick') {
    if (!picker) throw new Error('No picture has been looked at')
    const { places, labels } = request
    const { session, seen } = picker
    const result = await session.run({
      image_embed: seen.image_embed,
      high_res_feats_0: seen.high_res_feats_0,
      high_res_feats_1: seen.high_res_feats_1,
      point_coords: new ort.Tensor('float32', Float32Array.from(places), [1, labels.length, 2]),
      point_labels: new ort.Tensor('float32', Float32Array.from(labels), [1, labels.length]),
      mask_input: new ort.Tensor('float32', new Float32Array(256 * 256), [1, 1, 256, 256]),
      has_mask_input: new ort.Tensor('float32', new Float32Array(1), [1]),
    })
    const sure = numbers(result.iou_predictions)
    const { dims } = result.masks
    const [height, width] = [dims.at(-2) ?? 0, dims.at(-1) ?? 0]
    const best = sure.indexOf(Math.max(...sure))
    const spots = width * height
    return {
      kind: 'pick',
      width,
      height,
      levels: numbers(result.masks).slice(best * spots, (best + 1) * spots),
    }
  }
  const filling = await load(request.fill)
  const { side, squares } = request
  const filled: Uint8ClampedArray<ArrayBuffer>[] = []
  for (const { pixels, hole } of squares) {
    const result = await filling.run({
      image: new ort.Tensor(
        'float32',
        planes(pixels, (value) => value),
        [1, 3, side, side],
      ),
      mask: new ort.Tensor(
        'float32',
        Float32Array.from(hole, (value) => (value > 0 ? 1 : 0)),
        [1, 1, side, side],
      ),
    })
    const values = numbers(result[filling.outputNames[0]])
    const spots = side * side
    // Colours from 0 to 255, or to 1 in other versions of the model
    const scale = values.some((value) => value > 2) ? 1 : 255
    filled.push(
      Uint8ClampedArray.from({ length: spots * 4 }, (_, at) =>
        at % 4 === 3 ? 255 : values[(at % 4) * spots + (at >> 2)] * scale,
      ),
    )
  }
  await filling.release()
  return { kind: 'fill', squares: filled }
}

self.addEventListener('message', ({ data }: MessageEvent<ModelRequest>) => {
  void answer(data)
    .catch((error: unknown): ModelAnswer => ({
      kind: 'error',
      error: error instanceof Error ? error.message : 'The picture could not be looked at',
    }))
    .then((reply) => self.postMessage(reply))
})
