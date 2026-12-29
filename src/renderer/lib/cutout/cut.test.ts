import { afterEach, beforeEach, expect, it } from 'vite-plus/test'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { MAKER_DEFAULT_PLACE } from '@wallpaperx/contracts/maker-space'
import type { PictureLayer } from '@/lib/maker'
import { cutUp } from './cut'

// Node has no canvas, and only the sizes of the pieces matter here
class Canvas {
  getContext = () => ({ putImageData() {} })
  convertToBlob = async () => new Blob([])
}
const own = Object.getOwnPropertyDescriptors(globalThis)
const replaced = ['OffscreenCanvas', 'ImageData'] as const
beforeEach(() => {
  for (const name of replaced)
    Object.defineProperty(globalThis, name, { value: Canvas, configurable: true })
})
afterEach(() => {
  for (const name of replaced) {
    Reflect.deleteProperty(globalThis, name)
    if (own[name]) Object.defineProperty(globalThis, name, own[name])
  }
})

it('puts each piece where it was in a 3D scene, without maps made for the whole picture', async () => {
  const layer: PictureLayer = {
    kind: 'image',
    id: 1,
    name: 'Art',
    visible: true,
    origin: [0, 0],
    place: { ...MAKER_DEFAULT_PLACE, origin: [1, 2, 3], scale: [0.1, 0.1, 0.1] },
    texture: 'art',
    size: [100, 80],
    scale: [1, 1],
    material: { values: { LIGHTING: true, texture_1: 'art_normal', emissive_map: 'glow' } },
    effects: [],
  }
  const document: MakerDocument = {
    version: 1,
    title: 'Deep',
    width: 100,
    height: 80,
    layers: [layer],
    properties: [],
  }
  const box = (left: number) =>
    Uint8Array.from({ length: 8000 }, (_, at) => {
      const [x, y] = [at % 100, Math.floor(at / 100)]
      return x >= left && x < left + 20 && y >= 10 && y < 30 ? 255 : 0
    })
  const { edit } = await cutUp({
    layer,
    picture: { width: 100, height: 80, rgba: new Uint8Array(32000).fill(255) },
    as: 'layers',
    parts: [
      { id: 1, joint: [0, 0], name: 'Left', picked: box(0) },
      { id: 2, joint: [0, 0], name: 'Right', picked: box(80) },
    ],
    mask: { width: 100, height: 80 },
    fill: false,
    models: { fill: () => Promise.reject(new Error('unused')), signal: AbortSignal.any([]) },
    save: async (file) => file.name,
    savePuppet: () => Promise.reject(new Error('unused')),
  })
  const pieces = edit(document).layers.slice(1)
  const at = (name: string) => pieces.find((piece) => piece.name === name)
  expect(at('Left')?.place?.origin).toEqual([-3, 4, 3])
  expect(at('Right')?.place?.origin).toEqual([5, 4, 3])
  for (const piece of pieces)
    expect(piece).toHaveProperty('material', { values: { LIGHTING: true } })
})
