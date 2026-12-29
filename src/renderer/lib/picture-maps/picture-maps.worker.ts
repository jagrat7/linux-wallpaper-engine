import * as ort from 'onnxruntime-web/wasm'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { MapRequest, MapResponse } from './picture-maps'

// Runs one of Wallpaper Engine's models on one picture. The app's page is not isolated from other
// origins, which threads would need, so it runs on one.
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = { wasm: new URL(wasm, import.meta.url).href }

// Both models take colours the way ImageNet's are spread
const MEAN = [0.485, 0.456, 0.406]
const SPREAD = [0.229, 0.224, 0.225]

async function look({ data, pixels, width, height }: MapRequest): Promise<MapResponse> {
  const spots = width * height
  const input = new Float32Array(spots * 3)
  for (let spot = 0; spot < spots; spot++) {
    for (let channel = 0; channel < 3; channel++) {
      input[channel * spots + spot] =
        (pixels[spot * 4 + channel] / 255 - MEAN[channel]) / SPREAD[channel]
    }
  }
  const session = await ort.InferenceSession.create(new Uint8Array(data), {
    executionProviders: ['wasm'],
  })
  const { [session.outputNames[0]]: output } = await session.run({
    [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, height, width]),
  })
  if (!(output.data instanceof Float32Array)) throw new Error('The model gave no map')
  // Depth is one layer without a dimension of its own, and segmentation a layer per class
  const { dims } = output
  const layers = dims.length === 4 ? dims[1] : 1
  return { values: output.data, layers, height: dims.at(-2) ?? 0, width: dims.at(-1) ?? 0 }
}

self.addEventListener('message', ({ data }: MessageEvent<MapRequest>) => {
  void look(data)
    .catch((error: unknown): MapResponse => ({
      error: error instanceof Error ? error.message : 'The picture could not be looked at',
    }))
    .then((answer) => self.postMessage(answer))
})
