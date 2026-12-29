import { describe, expect, it } from 'vite-plus/test'
import { addLightLayer } from './maker'
import {
  findMakerEffect,
  type MakerDocument,
  type MakerEffectDefinition,
  type MakerLayer,
  type MakerQuick,
} from '@wallpaperx/contracts/maker'
import { QUICK_PRESETS, missingForQuick, takesQuickEffects, withQuickEffects } from './maker-quick'

const own = (id: string): MakerEffectDefinition => ({
  id,
  name: id,
  description: '',
  group: 'animate',
  passes: [{}],
  files: [],
  properties: [],
  support: 'works',
})
const picture: MakerDocument = {
  version: 1,
  title: 'Lake',
  width: 1920,
  height: 1080,
  layers: [
    {
      kind: 'image',
      id: 17,
      name: 'lake',
      visible: true,
      origin: [960, 540],
      texture: 'lake',
      size: [1920, 1080],
      scale: [1, 1],
      effects: [],
    },
  ],
  properties: [],
  effects: [own('heathaze-2'), own('waterripple-own')],
}
const maps = { depth: 'masks/near', water: 'masks/lake', sky: 'masks/sky' }
const all: MakerQuick = { picks: Object.fromEntries(QUICK_PRESETS.map(({ id }) => [id, {}])), maps }

/** The effects its layers name that neither it nor the catalog has. */
const unknownEffects = (document: MakerDocument) =>
  document.layers
    .flatMap((layer) => (layer.kind === 'image' ? layer.effects : []))
    .filter(({ effect }) => !findMakerEffect(effect, document.effects))

describe('withQuickEffects', () => {
  it('puts every preset on the picture, and takes them off again without a trace', () => {
    const busy = withQuickEffects(picture, all)
    expect(unknownEffects(busy)).toEqual([])
    expect(busy.layers).toHaveLength(8)
    const [layer] = busy.layers
    expect(layer.kind === 'image' && layer.effects.map(({ effect }) => effect)).toEqual([
      'cloudmotion',
      'waterripple-own',
      'heathaze-2',
      'depthparallax',
    ])
    expect(busy.scene?.values.cameraparallax).toBe(true)
    const ids = busy.layers.flatMap((item) => [
      item.id,
      ...(item.kind === 'image' ? item.effects.map(({ id }) => id) : []),
    ])
    expect(new Set(ids).size).toBe(ids.length)

    const plain = withQuickEffects(busy, { picks: {}, maps })
    expect(plain).toEqual({ ...picture, quick: { picks: {}, maps } })
  })

  it('uses a changed value, and makes one setting of the wallpaper out of each control', () => {
    const picks = { underwater: { underwatereffectspeed: 1.5 } }
    const { layers, properties } = withQuickEffects(picture, { picks, maps: {} })
    const water = layers.at(-1)
    expect(water).toMatchObject({
      covers: 'screen',
      effects: [
        { values: { animationspeed: 1.5 }, bindings: { animationspeed: 'underwatereffectspeed' } },
        { bindings: { ui_editor_properties_speed: 'underwatereffectspeed' } },
      ],
    })
    expect(properties).toHaveLength(3)
    expect(properties[0]).toMatchObject({ value: '1.5', min: 0, max: 2, type: 'slider' })
  })

  it('leaves out what still needs a map or an effect, and says which', () => {
    const bare = { ...picture, effects: undefined }
    const quick = { ...all, maps: {} }
    expect(missingForQuick(bare, quick)).toEqual({
      maps: ['depth', 'water', 'sky'],
      effects: ['heathaze', 'waterripple'],
    })
    const [layer] = withQuickEffects(bare, quick).layers
    expect(layer).toMatchObject({ effects: [] })
    expect(missingForQuick(picture, all)).toEqual({ maps: [], effects: [] })
  })
})

it('is offered only where there is nothing it would take away', () => {
  const [layer] = picture.layers
  expect(takesQuickEffects(picture)).toBe(true)
  const busy = withQuickEffects(picture, all)
  // As it comes back from disk, with its keys in another order
  const saved: MakerDocument = JSON.parse(JSON.stringify({ quick: busy.quick, ...busy }))
  expect(takesQuickEffects(saved)).toBe(true)

  expect(takesQuickEffects({ ...picture, layers: [] })).toBe(false)
  expect(takesQuickEffects(addLightLayer(busy))).toBe(false)
  expect(takesQuickEffects({ ...picture, scene: { values: { bloom: true } } })).toBe(false)
  expect(takesQuickEffects({ ...busy, properties: busy.properties.slice(1) })).toBe(false)
  expect(
    takesQuickEffects({ ...picture, layers: [{ ...layer, parallaxDepth: [2, 2] } as MakerLayer] }),
  ).toBe(false)
})
