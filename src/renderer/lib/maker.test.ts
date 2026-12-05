import { describe, expect, it } from 'vite-plus/test'
import { MAKER_EFFECTS } from '@wallpaperx/contracts/maker'
import {
  MAKER_EFFECT_GROUPS,
  MAKER_PARTICLE_OPTIONS,
  addParticleLayer,
  addTextLayer,
  reorderLayers,
} from './maker'

const picture = {
  version: 1,
  title: 'Dusk',
  width: 1920,
  height: 1080,
  layers: [
    {
      kind: 'image',
      id: 17,
      name: 'dusk',
      visible: true,
      origin: [960, 540],
      texture: 'dusk',
      size: [1920, 1080],
      scale: [1, 1],
      effects: [],
    },
  ],
  properties: [],
} as const satisfies Parameters<typeof addTextLayer>[0]

describe('reorderLayers', () => {
  it('takes the layer list order, top first, and stores it bottom first as scene.json draws', () => {
    const document = addParticleLayer(addTextLayer(structuredClone(picture)))
    const [image, text, particle] = document.layers.map((layer) => String(layer.id))
    // The list shows particle, text, image; the user drags the picture to the top
    const reordered = reorderLayers(document, [image, particle, text])
    expect(reordered.layers.map((layer) => String(layer.id))).toEqual([text, particle, image])
  })
})

describe('what the editor offers', () => {
  it('offers every effect the renderer draws, once, and none it draws blank', () => {
    const offered = MAKER_EFFECT_GROUPS.flatMap(({ effects }) => effects.map(({ id }) => id))
    expect(offered.toSorted()).toEqual(
      MAKER_EFFECTS.filter(({ support }) => support !== 'broken')
        .map(({ id }) => id)
        .toSorted(),
    )
    expect(MAKER_PARTICLE_OPTIONS.every(({ support }) => support !== 'broken')).toBe(true)
  })
})
